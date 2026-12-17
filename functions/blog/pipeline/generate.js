/**
 * The article pipeline.
 *
 * One slot in, one published post or one recorded refusal out. The stages run
 * in a fixed order and any of them may stop the run:
 *
 *   1. gather current source items
 *   2. drop stale and duplicate items
 *   3. pick a candidate topic for the theme
 *   4. compare against the last 60 days
 *   5. build a fact package from the sources
 *   6. generate a structured draft through the shared AI router
 *   7. validate title, slug, description and structure
 *   8. verify SafeHaul claims against the approved capability package
 *   9. verify claims against the sources (a separate AI request)
 *  10. check originality against recent articles
 *  11. the editor: score the draft against the bar and check the house rules
 *      (headline pattern, key points, the fleet section); below the bar or
 *      breaking one, one revision, through steps 7 to 10 again, the rules
 *      again, and scored again
 *  12. choose the image: a SafeHaul article's drawn cover, or a licensed
 *      photo that fits, or the SafeHaul illustration
 *  13. sanitize
 *  14. save
 *
 * Refusing to publish is a valid, recorded outcome. There is no path in this
 * file that fills a slot with a fabricated topic, an unsupported claim, an
 * unlicensed image or an article below the editor's bar because a publication
 * day would otherwise have none.
 */

const { getTheme } = require('./themes');
const { gatherSourceItems, fetchDocumentText } = require('../research/fetchSources');
const { isPrimary } = require('../research/sources');
const dedupe = require('./dedupe');
const { isLicenceComplete } = require('../media/imageProviders');
const { IMAGE_REPEAT_WINDOW, keyFactsFor, pickArticleImage } = require('../media/pickImage');
const { productCoverFor } = require('../media/productCovers');
const knowledgePackage = require('../../ai/knowledge/safehaulCapabilities');
const { generateArticle } = require('../../ai/tasks/articleGeneration');
const { MAX_CANDIDATES, isRoadFreightRelevant, buildCandidates } = require('./candidates');
const { buildFactPackage, sourcingIsSufficient } = require('./evidence');
const { MIN_WORD_COUNT, validateDraft } = require('./validation');
const { PUBLIC_ORIGIN, buildSeo } = require('./seo');
const { OUTCOME } = require('./outcomes');
const { checkDraft, noteChecks, noteGeneration } = require('./checks');
const { loadEditorial, runEditor } = require('./editor');
const { chooseFormat } = require('./formats');
const { capabilityTopic, chooseFeature } = require('./featureChoice');
const { TITLE_PATTERN_WINDOW } = require('./standards');

/*
 * `runSlot` is the pipeline's control-flow spine and is deliberately kept whole:
 * fourteen stages in a fixed order, each with a return site that records why a
 * slot was refused, and `runLedger` documents itself against those return
 * sites. The helpers it decides with live in `candidates.js`, `evidence.js`,
 * `validation.js`, `seo.js` and, for the image, `../media/pickImage.js` and
 * `../media/productCovers.js`. Two runs of stages live in their own modules
 * because they are used twice or decide twice: steps 7 to 10 (`checks.js`),
 * which the editor's revision passes again, whole; and step 11 (`editor.js`),
 * the review and the one revision. Each hands back the outcome its stage
 * refused with, and `runSlot` still returns it through `finish`.
 */

/**
 * Runs the pipeline for one slot.
 *
 * @param {object} slot `{ themeId, publicationDate, key }`
 * @param {object} context
 * @param {object} context.store blog store
 * @param {Map} [context.mediaCredentials]
 * @param {Function} [context.fetchImpl]
 * @param {object} [context.aiDeps]
 * @param {Function} [context.clock] the wall clock, for the editor's time budget
 * @param {number} [context.startedAt] when the run started, by `clock`: the
 *   scheduler's start, so its own reads count; by default, now
 * @returns {Promise<{ outcome: string, slot: object, detail?: string, post?: object,
 *   closesDay?: boolean }>} `closesDay` when the editor refused the article
 *   after its revision: the scheduler closes the day
 */
async function runSlot(slot, context) {
    const {
        store, mediaCredentials = new Map(), fetchImpl, aiDeps = {}, now = Date.now(), clock = Date.now,
    } = context;
    const startedAt = Number.isFinite(context.startedAt) ? context.startedAt : clock();
    const theme = getTheme(slot.themeId);
    if (!theme) throw new Error(`Unknown theme "${slot.themeId}".`);

    /**
     * What the run ledger needs, accumulated as the pipeline goes.
     *
     * Held here rather than added at each of the fourteen `return` sites below:
     * a field that has to be remembered at every exit is a field the fifteenth
     * exit forgets, and the ledger's whole value is that it is always complete.
     * `runSlot` returns it once, at the end, through `finish`.
     */
    const trail = {
        // `generation` and `verification` are the draft that decided the run
        // (a revision's, once there is one); `firstDraft` the draft the editor
        // sent back, and `editor` each review.
        transactions: { generation: null, verification: null, editor: [], firstDraft: [] },
        verification: null,
        providerId: null,
        model: null,
        fallbackCount: null,
    };

    const finish = (result) => ({ ...trail, ...result });

    // Cheap guard before spending any AI or network budget. The document-id
    // create is still the authoritative check.
    if (await store.slotIsFilled(slot.publicationDate, slot.themeId)) {
        return finish({ outcome: OUTCOME.SKIPPED_SLOT_TAKEN, slot });
    }

    const recentPosts = await store.recentForDeduplication({ now });
    // The latest articles' headlines and formats, however old: the 60-day
    // window above is for duplicates, and a quiet stretch must neither empty
    // the headlines a new one may not echo nor lose a theme's previous format.
    const latest = await store.latestPosts();
    // The SafeHaul theme is written from the capability package and gets its
    // capability's drawn cover; the other themes, from the news, get a photo.
    const usesKnowledge = theme.id === 'safehaul-education';
    // The photos the latest articles use, read here, before any paid AI
    // request, so a failed read costs no written article. Only for a theme
    // that uses photos: an article about SafeHaul needs none, so it publishes
    // even when this read fails.
    const usedImages = usesKnowledge ? [] : await store.recentImages({ limit: IMAGE_REPEAT_WINDOW });
    const recentTitles = recentPosts.slice(0, 25).map((post) => post.title).filter(Boolean);
    // The latest headlines, whose pattern the author must not reuse and the
    // editor stage checks (`./standards.js`).
    const lastTitles = latest.slice(0, TITLE_PATTERN_WINDOW).map((post) => post.title).filter(Boolean);
    // The editor's bar, standing notes and examples, also read before any paid
    // AI request: no draft is judged without the bar, so none is written.
    let editorial;
    try {
        editorial = await loadEditorial(store);
    } catch (error) {
        console.error(`[blog/generate] the quality bar could not be read: ${error?.message || 'unknown'}`);
        return finish({ outcome: OUTCOME.SKIPPED_UNREVIEWED, slot, detail: 'The quality bar could not be read, so no article was written.' });
    }

    // --- 1 & 2. Gather and clean source items ---------------------------------
    let sources = [];
    let topic = null;
    // The capability a SafeHaul article explains; null for the other themes.
    let feature = null;
    // The article's format: the next after its theme's previous article's
    // that fits the story (`./formats.js`).
    let format = null;

    if (theme.requiresSources) {
        const { items } = await gatherSourceItems({
            sourceIds: undefined,
            // 21 days for every theme, including regulatory news.
            //
            // A 7-day window looks like editorial rigour and is actually a
            // guarantee of thin articles: FMCSA does not publish substantive
            // rules weekly, and a week's primary documents can be nothing but
            // one-to-three page exemption notices. 21 days reaches the longer
            // rules that are real regulatory substance to write about.
            //
            // Recency is not abandoned, it is ranked: `buildCandidates` sorts by
            // tier, then document length, then date, and the 60-day duplicate
            // window still prevents re-covering the same story. A considered piece
            // on a rule from two weeks ago is better trade journalism than a
            // padded paragraph about yesterday's exemption withdrawal.
            maxAgeDays: 21,
            fetchImpl,
            now,
        });
        const candidates = buildCandidates(items, theme);

        if (candidates.length === 0) {
            return finish({ outcome: OUTCOME.SKIPPED_NO_SOURCES, slot, detail: 'no current items matched this theme' });
        }

        // --- 3 & 4. Choose a topic that is not a repeat -----------------------
        const fresh = candidates.filter((candidate) => !dedupe.checkForDuplicate(
            { title: candidate.title, sourceUrls: [candidate.url] },
            recentPosts,
        ).duplicate);

        if (fresh.length === 0) {
            return finish({
                outcome: OUTCOME.SKIPPED_ALL_DUPLICATES,
                slot,
                detail: `all ${candidates.length} candidates repeat recent coverage`,
            });
        }

        // Only offer leads that can actually satisfy this theme's sourcing bar.
        //
        // Topic selection and the sourcing rule used to disagree: the model was
        // shown every fresh candidate, sensibly picked the most newsworthy one,
        // and the run was then thrown away because the resulting fact package
        // held no primary source — a rule the model was never told about. In
        // production that produced `skipped_no_sources (no primary or official
        // source)` on four consecutive runs while perfectly publishable
        // primary-sourced candidates sat in the same list.
        //
        // Refusing to publish when a well-sourced option is available is a bug,
        // not caution. The sourcing bar itself is unchanged and still absolute:
        // if no candidate can meet it, the slot is still refused.
        const viable = fresh.filter(
            (candidate) => sourcingIsSufficient(buildFactPackage(candidate, fresh, theme), theme).ok,
        );

        if (viable.length === 0) {
            // Report the bar the whole set failed, not one arbitrary candidate's.
            const reason = sourcingIsSufficient(buildFactPackage(fresh[0], fresh, theme), theme).reason;
            return finish({
                outcome: OUTCOME.SKIPPED_NO_SOURCES,
                slot,
                detail: `${reason} (none of ${fresh.length} candidates)`,
            });
        }

        // Topic selection is no longer an AI call.
        //
        // It was always documented as "a convenience" — on failure the code fell
        // back to the freshest candidate and carried on. Two things have since made
        // it redundant and one has made it costly.
        //
        // Redundant: candidates are now ranked before the model ever sees them —
        // primary sources first, then document length, then recency — and filtered
        // to those that can satisfy the theme's sourcing bar. `viable[0]` is
        // therefore already the best-evidenced, most substantive story available,
        // which is the judgement the model was being asked to make.
        //
        // Costly: Groq's tier allows 8,000 tokens per minute and charges the full
        // requested output. Three sequential calls per run — selection, generation,
        // verification — overran that budget and generation was rejected outright
        // *after* selection had succeeded, which is the worst possible order. Two
        // calls fit; three did not.
        //
        // Claim verification is NOT dropped. That one is a safety control, not a
        // convenience: it is the check that an article asserts nothing its sources
        // do not support.
        const lead = viable[0];
        topic = { title: lead.title, angle: theme.editorialAngle };
        ({ format } = chooseFormat({ themeId: theme.id, recentPosts: latest, lead }));

        // --- 5. Fact package -------------------------------------------------
        //
        // Fetch the lead document's full text before building the package. An
        // article written from a one-paragraph abstract is a one-paragraph
        // article: drafts came in at 251 words against a 450-word floor because
        // the abstract was everything the model had. One extra request, for the
        // chosen lead only, and a failure falls back to the abstract.
        if (lead.rawTextUrl) {
            const fullText = await fetchDocumentText(lead.rawTextUrl, { fetchImpl });
            if (fullText) lead.fullText = fullText;
        }

        sources = buildFactPackage(lead, fresh, theme);
        // Belt and braces: `viable` was computed with this exact call, so this
        // cannot fire. It stays because publishing an under-sourced article is
        // the one failure this pipeline must never have.
        const sufficiency = sourcingIsSufficient(sources, theme);
        if (!sufficiency.ok) {
            return finish({ outcome: OUTCOME.SKIPPED_NO_SOURCES, slot, detail: sufficiency.reason });
        }
    } else {
        // The SafeHaul theme is written from the approved capability package,
        // about the capability covered least recently, never one covered in
        // the last 30 days (`./featureChoice.js`). With none left, the theme
        // has nothing to write and the day passes on, as with no sources.
        let coverage;
        try {
            coverage = await store.featureCoverage();
        } catch (error) {
            // Never a guess at what was covered: the day passes on, and the
            // row says why rather than "unhandled error".
            console.error(`[blog/generate] the capability history could not be read: ${error?.message || 'unknown'}`);
            return finish({
                outcome: OUTCOME.SKIPPED_NO_SOURCES,
                slot,
                detail: 'The capability history could not be read, so no capability was chosen.',
            });
        }
        const choice = chooseFeature({
            features: knowledgePackage.availableFeatures(),
            coverage,
            publicationDate: slot.publicationDate,
        });
        if (!choice.feature) return finish({ outcome: OUTCOME.SKIPPED_ALL_DUPLICATES, slot, detail: choice.reason });
        ({ feature } = choice);
        // The capability and an angle on it, never a headline to fill in.
        topic = capabilityTopic(feature, choice.timesCovered);
        ({ format } = chooseFormat({ themeId: theme.id, recentPosts: latest }));
    }

    // --- 6. Generate -----------------------------------------------------------
    const knowledge = knowledgePackage.buildKnowledgeBriefing();
    // What the author is told; the editor's revision tells it again.
    const brief = {
        theme,
        topic,
        format,
        sources,
        knowledge: usesKnowledge ? knowledge : null,
        recentTitles,
        lastTitles,
        standingNotes: editorial.notes,
        examples: editorial.examples,
        // For the editor: the package's own entry for the capability an
        // article about SafeHaul explains, never the whole package.
        capability: feature ? knowledge.features.find((entry) => entry.name === feature.name) || null : null,
    };

    let generated;
    try {
        generated = await generateArticle(brief, aiDeps);
    } catch (error) {
        return finish({
            outcome: OUTCOME.FAILED_GENERATION,
            slot,
            // `detail` carries the router's per-provider trail when there is one
            // — "groq=rate_limited, gemini=schema_validation_failed" — because
            // the bare category `all_providers_failed` is unactionable and cost
            // a full day of diagnosis. It is provider ids and categories only:
            // no credential, no prompt, no provider response body.
            detail: error?.detail || error?.category || 'generation failed',
        });
    }

    noteGeneration(trail, generated);

    // --- 7 to 10. Validation, SafeHaul claims, fact-check, originality -------
    const checks = { sources, usesKnowledge, knowledge, recentPosts, aiDeps };
    const firstCheck = await checkDraft(generated.article, checks);
    noteChecks(trail, firstCheck);
    if (!firstCheck.ok) return finish({ outcome: firstCheck.outcome, slot, detail: firstCheck.detail });

    // --- 11. The editor ---------------------------------------------------------
    // Scores the checked draft against the bar. Below it, one revision, checked
    // again in full and scored again; still below, the day closes.
    const edited = await runEditor({
        checked: firstCheck, generated, brief, checks, editorial, trail, store, aiDeps, startedAt, clock,
    });
    if (!edited.ok) return finish({ ...edited.refusal, slot });
    ({ generated } = edited);
    const { validated, verification, originality } = edited.checked;

    // --- 12. The image --------------------------------------------------------
    // An article about SafeHaul gets the drawing of the screen its capability
    // lives on (`../media/productCovers.js`): SafeHaul's own picture, so there
    // is no photo search and no photo check. Any other article: several results
    // for the draft's own photo searches, none a recent article's, each looked
    // at by the AI photo check; nothing unseen is used. When no photo fits, the
    // article gets the SafeHaul illustration and its ledger row says why, under
    // the image stage.
    const cover = feature ? productCoverFor(feature.id) : null;
    const picked = cover ? null : await pickArticleImage({
        article: {
            title: validated.title,
            excerpt: validated.excerpt,
            theme: theme.name,
            keyFacts: keyFactsFor({ blocks: validated.blocks, sources }),
            queries: generated.article.imageQueries,
            query: generated.article.imageQuery,
        },
        usedImages,
        credentials: mediaCredentials,
        fetchImpl,
        aiDeps,
        now,
    });
    const image = cover || picked.image;
    const imageNote = cover || picked.chosen
        ? {}
        : { stage: 'image', detail: `Photo: ${picked.reason}. The SafeHaul illustration was used.` };

    if (!isLicenceComplete(image)) {
        // Should be unreachable: the fallback is always complete. If it ever
        // happens, publishing an image with unknown provenance is not the
        // answer.
        return finish({ outcome: OUTCOME.SKIPPED_VALIDATION, slot, detail: 'no image with complete licence metadata', stage: 'image' });
    }

    // --- 13 & 14. Assemble and save ------------------------------------------
    const post = {
        title: validated.title,
        slug: validated.slug,
        excerpt: validated.excerpt,
        // The three short sentences the page shows as "Key points".
        keyPoints: validated.keyPoints,
        contentBlocks: validated.blocks,
        theme: theme.id,
        // The format it was written in, which the next of its theme differs from.
        format: format.id,
        // The capability a SafeHaul article explains, which chose its cover.
        ...(feature && { featureId: feature.id }),
        publicationDate: slot.publicationDate,
        sources,
        image,
        seo: buildSeo({
            title: validated.title,
            slug: validated.slug,
            metaDescription: validated.metaDescription,
            image,
            publicationDate: slot.publicationDate,
        }),
        // Enough to explain later why this article was published, with no
        // hidden model reasoning: sources, checks and validation results only.
        generation: {
            providerId: generated.providerId,
            model: generated.model,
            fallbackCount: generated.fallbackCount,
            wordCount: validated.words,
            verification: {
                supported: verification.supported,
                unsupportedClaimCount: verification.unsupportedClaims.length,
            },
            claimCheckPassed: true,
            originalitySimilarity: originality.similarity,
            sourceCount: sources.length,
            hasPrimarySource: sources.some((source) => isPrimary(source.sourceId)),
            // The AI transactions behind this article, so a published post and the
            // Logs tab can be joined in both directions. The run ledger already
            // carries them for every outcome; a published article outlives its
            // ledger row's 30-day retention, so it keeps its own copy.
            // `publicApi.js` serves no generation metadata, so these stay internal.
            generationTransactionId: trail.transactions.generation || null,
            verificationTransactionId: trail.transactions.verification || null,
        },
        // The editor's scores, the bar they were judged against, whether the
        // article was revised, and the remarks. Internal, like `generation`:
        // `publicApi.js` serves neither, on a page, a card or the feed.
        editorReview: edited.record,
        knowledgeVersion: knowledge.version,
        normalizedTitle: dedupe.normalizeTitle(validated.title),
        topicTokens: dedupe.topicTokens(validated.title),
        sourceFingerprint: dedupe.sourceFingerprint({
            title: validated.title,
            sourceUrls: sources.map((source) => source.url),
        }),
    };

    const saved = await store.createPost(post);
    if (!saved.created) {
        // Another run won the race, or the editor closed the day while this
        // article was being written. Correct outcomes, not errors.
        return finish({
            outcome: OUTCOME.SKIPPED_SLOT_TAKEN,
            slot,
            ...(saved.dayClosed && { detail: 'The editor closed this day while the article was being written.' }),
        });
    }

    return finish({ outcome: OUTCOME.PUBLISHED, slot, post: { ...post, id: saved.id }, ...imageNote });
}

module.exports = {
    OUTCOME,
    MIN_WORD_COUNT,
    MAX_CANDIDATES,
    PUBLIC_ORIGIN,
    runSlot,
    buildCandidates,
    isRoadFreightRelevant,
    buildFactPackage,
    sourcingIsSufficient,
    validateDraft,
    buildSeo,
};
