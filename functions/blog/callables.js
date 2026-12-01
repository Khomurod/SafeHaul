/**
 * Super Admin → Blog Posts callables.
 *
 * Deliberately minimal. The blog publishes automatically, so there is no
 * approval queue, no editor and no draft state to manage: the only thing an
 * operator needs is to see what was published and remove anything that should
 * not have been. Two callables, and one of them is a list.
 *
 * Reuses the environment vault's guards and audit trail, so deletion requires
 * the exact super-admin role and recent authentication, is rate limited, and is
 * recorded without the article body.
 */

const { onCall, HttpsError } = require('firebase-functions/v2/https');

const { guardPrivileged, assertSuperAdmin, assertWithinRateLimit } = require('../environmentVault/guards');
const { ACTIONS, RESULTS, recordAuditEvent } = require('../environmentVault/audit');
const store = require('./store');
const runLedger = require('./runLedger');
const mediaCredentials = require('./media/credentials');
const { PROVIDERS: MEDIA_PROVIDERS, PROVIDERS_BY_ID } = require('./media/imageProviders');
const { publishDueSlots } = require('./scheduler');
const { BAR_WINDOW, MAX_LESSONS, qualityFigures } = require('./pipeline/quality');

function safeFailure(error, label) {
    if (error instanceof HttpsError) throw error;
    console.error(`[blog/${label}] ${error?.message || 'unknown error'}`);
    throw new HttpsError('internal', 'The request could not be completed.');
}

/**
 * The editor's figures for the screen: the bar the next article must reach,
 * how far the days without an article brought it down, the average it comes
 * from and how the latest article moved it (`pipeline/quality.js`, as the
 * pipeline works them out), and the standing notes, newest first. `null` when
 * they cannot be read: the article list still loads.
 */
async function readQuality() {
    try {
        const [scored, closedDays, lessons] = await Promise.all([
            store.recentScoredPosts({ count: BAR_WINDOW + 1 }),
            // As the pipeline does: unread, the bar is shown not lowered,
            // rather than every figure lost.
            store.closedDaysSinceLastArticle().catch((error) => {
                console.warn(`[blog/listBlogPosts] closed days unavailable: ${error?.message || 'unknown'}`);
                return 0;
            }),
            store.readEditorLessons(),
        ]);
        return {
            ...qualityFigures(scored, { closedDays }),
            lessons: lessons.map((lesson) => lesson.text),
            maxLessons: MAX_LESSONS,
        };
    } catch (error) {
        console.error(`[blog/listBlogPosts] the editor's figures could not be read: ${error?.message || 'unknown'}`);
        return null;
    }
}

exports.listBlogPosts = onCall({ cors: true }, async (request) => {
    await assertSuperAdmin(request, ACTIONS.LIST, { integration: 'Blog posts' });
    await assertWithinRateLimit(request, 'list', ACTIONS.LIST, { integration: 'Blog posts' });

    try {
        const [posts, quality] = await Promise.all([store.listForAdmin({ limit: 150 }), readQuality()]);
        return {
            // Title and delete action are the whole screen. A publication date
            // is included because two articles can share a title theme and the
            // date is what tells them apart.
            posts: posts.map((post) => ({
                id: post.id,
                title: post.title,
                // The View action links by slug, and this response never carried
                // one — so every View opened `/news/undefined`. The contract test
                // fixture included `slug`, which is exactly why no test caught it:
                // a fixture richer than the server is a test of the fixture.
                slug: post.slug || null,
                publicationDate: post.publicationDate,
                status: post.status,
                // Added for the editor. Production's older screen ignores
                // them: the editor's score (null for an article from before
                // it), the bar it was judged against and whether it was revised.
                score: post.score,
                scoreBar: post.scoreBar,
                revised: post.revised,
            })),
            quality,
            generatedAt: new Date().toISOString(),
        };
    } catch (error) {
        return safeFailure(error, 'listBlogPosts');
    }
});

/**
 * The publication run ledger: what every recent run did with every due slot.
 *
 * The screen this feeds answers the question `blog_posts` cannot, because that
 * collection holds only the runs that succeeded. A refusal existed nowhere but a
 * Cloud Logging line, so publication failure was rendered as absence — and the
 * two AI transactions a refused run made were recorded as *successes*, since a
 * telemetry success means "a provider answered in a valid shape".
 *
 * A read, so it takes the `list` guard rather than the mutate budget.
 */
exports.listBlogRuns = onCall({ cors: true }, async (request) => {
    await assertSuperAdmin(request, ACTIONS.LIST, { integration: 'Blog runs' });
    await assertWithinRateLimit(request, 'list', ACTIONS.LIST, { integration: 'Blog runs' });

    try {
        const limit = Number(request.data?.limit);
        const { entries, truncated, unavailable } = await runLedger.readRecentSlotRuns(
            Number.isFinite(limit) ? limit : undefined,
        );

        return {
            runs: entries,
            truncated: Boolean(truncated),
            // Distinguished from "no runs yet", which is what an empty list would
            // otherwise be read as.
            unavailable: Boolean(unavailable),
            retentionDays: runLedger.RETENTION_DAYS,
            generatedAt: new Date().toISOString(),
        };
    } catch (error) {
        return safeFailure(error, 'listBlogRuns');
    }
});

exports.deleteBlogPost = onCall({ cors: true }, async (request) => {
    const postId = String(request.data?.postId || '');

    await guardPrivileged(request, 'mutate', ACTIONS.DELETE, { entryId: postId, integration: 'Blog posts' });

    try {
        // Ids are `YYYY-MM-DD_theme`. Validating the shape keeps an arbitrary
        // path out of a document reference.
        if (!/^\d{4}-\d{2}-\d{2}_[a-z-]{3,40}$/.test(postId)) {
            throw new HttpsError('invalid-argument', 'That is not a valid post id.');
        }

        const result = await store.softDeletePost(postId);
        if (!result.deleted && !result.title) {
            throw new HttpsError('not-found', 'That post no longer exists.');
        }

        await recordAuditEvent({
            auth: request.auth,
            action: ACTIONS.DELETE,
            result: RESULTS.SUCCESS,
            metadata: {
                entryId: postId,
                integration: 'Blog posts',
                // The title identifies which article was removed. The body,
                // sources and generation record are not recorded here.
                key: result.title ? result.title.slice(0, 200) : postId,
            },
        });

        // Recorded in the ledger, because deleting an article has a consequence
        // an operator would not otherwise discover: the tombstone keeps holding
        // that date-and-theme slot, so no replacement can ever be generated for
        // it. `slotIsFilled` tests only that the document exists, deliberately —
        // it is what makes `create()` the single authoritative anti-double-publish
        // check — and the 60-day duplicate window relies on the tombstone still
        // being there. Saying so beats an operator waiting for a replacement that
        // cannot come.
        // Split once: the id is `{date}_{themeId}` and a theme id is hyphenated
        // today, but a future one containing an underscore would silently record
        // half a theme under a filter an operator selects by.
        const separator = postId.indexOf('_');
        const publicationDate = separator > 0 ? postId.slice(0, separator) : postId;
        const themeId = separator > 0 ? postId.slice(separator + 1) : '';
        await runLedger.recordSlotRun({
            outcome: 'skipped_slot_taken',
            slot: { key: postId, themeId, publicationDate },
            detail: 'article removed by an operator; this slot stays filled and will not regenerate',
            trigger: 'manual',
        });

        return { postId, deleted: true };
    } catch (error) {
        return safeFailure(error, 'deleteBlogPost');
    }
});

// ---------------------------------------------------------------------------
// Research & Media credentials, shown inside AI Integrations
// ---------------------------------------------------------------------------

exports.listMediaProviders = onCall({ cors: true }, async (request) => {
    await assertSuperAdmin(request, ACTIONS.LIST, { integration: 'Blog media' });
    await assertWithinRateLimit(request, 'list', ACTIONS.LIST, { integration: 'Blog media' });

    try {
        const configured = await mediaCredentials.readAllMediaCredentials();
        return {
            providers: MEDIA_PROVIDERS.map((provider) => ({
                id: provider.id,
                displayName: provider.displayName,
                priority: provider.priority,
                licenceName: provider.licenceName,
                licenceUrl: provider.licenceUrl,
                allowsHosting: provider.allowsHosting,
                attributionRequired: provider.attributionRequired,
                // Openverse serves anonymous requests, so it is usable with no
                // credential at all. Saying so avoids an operator hunting for a
                // key that does not exist.
                requiresCredential: provider.id !== 'openverse',
                credentialFields: provider.secretFields.map((field) => ({
                    name: field.name,
                    label: field.label,
                    description: field.description,
                    configured: Boolean(configured.get(provider.id)?.[field.name]),
                    maskedValue: '********',
                })),
                configured: configured.has(provider.id) || provider.id === 'openverse',
            })),
        };
    } catch (error) {
        return safeFailure(error, 'listMediaProviders');
    }
});

exports.saveMediaCredential = onCall({ cors: true }, async (request) => {
    const providerId = String(request.data?.providerId || '');
    const fieldName = String(request.data?.field || '');
    const value = request.data?.value;

    await guardPrivileged(request, 'mutate', ACTIONS.UPDATE, { providerId, field: fieldName });

    try {
        const provider = PROVIDERS_BY_ID.get(providerId);
        if (!provider) throw new HttpsError('not-found', 'Unknown media provider.');
        if (!provider.secretFields.some((field) => field.name === fieldName)) {
            throw new HttpsError('not-found', 'Unknown credential field.');
        }
        if (typeof value !== 'string' || !value.trim()) {
            throw new HttpsError('invalid-argument', 'A credential value is required.');
        }
        if (value.length > 4096) {
            throw new HttpsError('invalid-argument', 'That value is too long to be a credential.');
        }

        const saved = await mediaCredentials.writeMediaSecret(provider.id, fieldName, value.trim());

        await recordAuditEvent({
            auth: request.auth,
            action: ACTIONS.UPDATE,
            result: RESULTS.SUCCESS,
            metadata: {
                providerId: provider.id,
                field: fieldName,
                key: saved.secretId,
                integration: `${provider.displayName} (media)`,
                sensitivity: 'sensitive',
                valueLength: saved.valueLength,
            },
        });

        return { providerId: provider.id, field: fieldName, saved: true };
    } catch (error) {
        return safeFailure(error, 'saveMediaCredential');
    }
});

exports.deleteMediaCredential = onCall({ cors: true }, async (request) => {
    const providerId = String(request.data?.providerId || '');
    const fieldName = String(request.data?.field || '');

    await guardPrivileged(request, 'mutate', ACTIONS.DELETE, { providerId, field: fieldName });

    try {
        const provider = PROVIDERS_BY_ID.get(providerId);
        if (!provider) throw new HttpsError('not-found', 'Unknown media provider.');
        if (!provider.secretFields.some((field) => field.name === fieldName)) {
            throw new HttpsError('not-found', 'Unknown credential field.');
        }

        const result = await mediaCredentials.destroyMediaSecret(provider.id, fieldName);

        await recordAuditEvent({
            auth: request.auth,
            action: ACTIONS.DELETE,
            result: RESULTS.SUCCESS,
            metadata: {
                providerId: provider.id,
                field: fieldName,
                key: result.secretId,
                integration: `${provider.displayName} (media)`,
                entryCount: result.destroyed,
            },
        });

        return { providerId: provider.id, field: fieldName, deleted: true };
    } catch (error) {
        return safeFailure(error, 'deleteMediaCredential');
    }
});

/**
 * Runs the publication pass on demand.
 *
 * The same idempotent code path the schedule uses, so this cannot double-publish
 * a slot. Useful when an operator wants to fill a slot missed during a provider
 * outage without waiting for the next hour. On a day with no article due it
 * does nothing and says so.
 */
exports.runBlogPublicationNow = onCall({
    cors: true,
    timeoutSeconds: 540,
    memory: '512MiB',
}, async (request) => {
    // The function's 540 s start with the request, so the run's time budget
    // does too: the guard's reads count, as the scheduler's own reads do.
    const startedAt = Date.now();
    await guardPrivileged(request, 'mutate', ACTIONS.UPDATE, { integration: 'Blog publication' });

    try {
        // `trigger: 'manual'` so the ledger distinguishes an operator's
        // catch-up check from the hourly schedule. Everything else about the run
        // is identical — it shares `publishDueSlots`, so it cannot double-publish
        // and cannot bypass a single safeguard.
        const summary = await publishDueSlots({ trigger: 'manual', startedAt });

        await recordAuditEvent({
            auth: request.auth,
            action: ACTIONS.UPDATE,
            result: RESULTS.SUCCESS,
            metadata: {
                integration: 'Blog publication',
                setting: 'manual-run',
                entryCount: summary.published,
            },
        });

        return {
            dueCount: summary.dueCount,
            attempted: summary.attempted,
            published: summary.published,
            // Added: nothing was attempted because the editor closed the day.
            daySkipped: summary.daySkipped === true,
            // Added: today has no article at all (articles publish on Monday,
            // Wednesday and Friday), and the next publication day.
            notPublicationDay: summary.notPublicationDay === true,
            nextPublicationDate: summary.nextPublicationDate || null,
            // Outcomes and slot keys only — no article content.
            results: summary.results.map((entry) => ({
                slot: entry.slot.key,
                theme: entry.slot.themeId,
                outcome: entry.outcome,
                detail: entry.detail || null,
            })),
        };
    } catch (error) {
        return safeFailure(error, 'runBlogPublicationNow');
    }
});
