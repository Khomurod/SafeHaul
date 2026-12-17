/**
 * Super Admin → Blog Posts → Pictures of older articles: `replaceArticleImages`.
 *
 * `{ mode: 'check' }` counts the articles whose picture was chosen the old way
 * and says which photo libraries have a key; it writes nothing.
 * `{ mode: 'run' }` replaces the pictures of a round of them, newest first
 * (`./backfill/replaceImages.js`). It needs a recent sign-in, as every
 * privileged console action does, and leaves a value-free audit record
 * (`environment_audit_log`). Each round selects by the articles' current state,
 * so a repeat is safe: one that reaches its share or its time answers
 * `done: false`, and the screen starts the next, after `waitSeconds` when the
 * photo libraries or the AI need a pause.
 */

const { onCall, HttpsError } = require('firebase-functions/v2/https');

const { admin, db } = require('../firebaseAdmin');
const { assertRecentAuth, assertSuperAdmin, assertWithinRateLimit } = require('../environmentVault/guards');
const { ACTIONS, RESULTS, recordAuditEvent } = require('../environmentVault/audit');
const mediaCredentials = require('./media/credentials');
const { checkOldPictures, replaceOldPictures } = require('./backfill/replaceImages');

const MODES = Object.freeze(['check', 'run']);

/** What the audit trail calls this, beside the blog's other records. */
const AUDIT = Object.freeze({ integration: 'Blog images', setting: 'replace-old-pictures' });

const total = (counts) => Object.values(counts || {}).reduce((sum, value) => sum + value, 0);

exports.replaceArticleImages = onCall({
    cors: true,
    timeoutSeconds: 540,
    memory: '512MiB',
    // One round at a time, from one tab or two: rounds that overlapped could
    // each give the same new photo to a different article.
    maxInstances: 1,
    concurrency: 1,
}, async (request) => {
    const mode = request.data?.mode;
    await assertSuperAdmin(request, mode === 'run' ? ACTIONS.UPDATE : ACTIONS.LIST, AUDIT);
    if (!MODES.includes(mode)) throw new HttpsError('invalid-argument', 'Choose check or run.');
    if (mode === 'run') await assertRecentAuth(request, ACTIONS.UPDATE, AUDIT);
    else await assertWithinRateLimit(request, 'list', ACTIONS.LIST, AUDIT);

    try {
        const credentials = await mediaCredentials.readAllMediaCredentials();
        if (mode === 'check') return await checkOldPictures({ db, credentials });

        const result = await replaceOldPictures({ db, FieldValue: admin.firestore.FieldValue, credentials });
        await recordAuditEvent({
            auth: request.auth,
            action: ACTIONS.UPDATE,
            result: RESULTS.SUCCESS,
            // Counts and the reason the round stopped; no article, picture or key.
            metadata: {
                ...AUDIT,
                mode,
                count: total(result.replaced),
                done: result.done,
                ...(result.stopped ? { reason: result.stopped } : {}),
            },
        });
        console.log(`[blog/replaceArticleImages] replaced=${total(result.replaced)} remaining=${result.remaining} stopped=${result.stopped || 'none'}`);
        return result;
    } catch (error) {
        console.error(`[blog/replaceArticleImages] ${mode} failed: ${error?.message || 'unknown error'}`);
        if (mode === 'run') {
            await recordAuditEvent({
                auth: request.auth, action: ACTIONS.UPDATE, result: RESULTS.FAILED, metadata: { ...AUDIT, mode },
            });
        }
        throw new HttpsError('internal', 'The pictures could not be checked or replaced. Press Check to see what is left.');
    }
});
