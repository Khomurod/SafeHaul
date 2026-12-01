/**
 * Replaces the pictures of articles published before the photo check, a round
 * at a time (`replaceArticleImages` in `../imageBackfill.js`).
 *
 * Each article, newest first (`./selection.js`), gets the picture a new article
 * would:
 *  - an article about SafeHaul, its capability's drawn cover
 *    (`../media/productCovers.js`), the capability found by `./featureMatch.js`
 *    and stored as `featureId`;
 *  - any other, a photo from `pickArticleImage` under the same rules, check and
 *    bar as a new article, searched with one or two searches an AI writes from
 *    the article (`ai/tasks/articleImageQueries.js`), or the SafeHaul
 *    illustration when nothing fits.
 *
 * No photo is used twice: every picture any article shows or showed, and each
 * one this round gives, is out. Before an article's image changes, the old
 * record is added to `previousImages`; nothing is deleted. `imageBackfill` says
 * when and why, which picture it became, and what it asked of each library.
 *
 * Only an answer is ever saved. An article whose photo check failed, or that
 * got no photo while a library refused or failed its searches, is left as it is
 * for a later round: the illustration means nothing fitted, never that a
 * service was down. The photo libraries are spent within an hourly budget
 * (`./libraries.js`); a library that refuses is not asked again this round.
 *
 * A round stops after `MAX_POSTS_PER_RUN` articles or before `TIME_BUDGET_MS`
 * (inside the function's 540 s), and answers what it did, what is left, and
 * how long to wait before the next one.
 */

const { getTheme } = require('../pipeline/themes');
const { isLicenceComplete } = require('../media/imageProviders');
const { keyFactsFor, pickArticleImage } = require('../media/pickImage');
const { productCoverFor } = require('../media/productCovers');
const { writePhotoSearches } = require('../../ai/tasks/articleImageQueries');
const { inferFeature } = require('./featureMatch');
const {
    COLLECTION, REPLACE_REASON, SAFEHAUL_THEME, needsNewPicture, scanPosts,
} = require('./selection');
const libraries = require('./libraries');

/** Articles one round may take: its library use stays well inside each hourly limit. */
const MAX_POSTS_PER_RUN = 10;

/** A round stops here, well inside the function's 540 s, so its answer always arrives. */
const TIME_BUDGET_MS = 480 * 1000;

/**
 * The longest one article can take, so none is started without time to finish:
 * its searches written (30 s), the libraries searched twice over (20 s), small
 * copies read (16 s), the photo check (60 s), the download event and the save.
 */
const POST_RESERVE_MS = 140 * 1000;

/** How long to wait after the AI did not answer. */
const AI_WAIT_SECONDS = 5 * 60;

const hasKey = (values) => Boolean(values && Object.keys(values).length > 0);

/** Which keyed libraries have a key. */
function keysOf(credentials) {
    return Object.fromEntries(libraries.KEYED.map((library) => [library, hasKey(credentials.get(library))]));
}

/**
 * The libraries an article may be searched in now: the keyed ones not closed
 * this round and with room in their hourly budget. With a key set but none of
 * them open, null: the article waits rather than being searched in Openverse
 * alone. With no key at all, Openverse, unless it refused this round.
 */
function openLibraries({ keyed, closed, usage, now }) {
    if (keyed.length === 0) return closed.has('openverse') ? null : [];
    const open = keyed.filter((library) => !closed.has(library) && libraries.hasRoom(usage, library, now));
    return open.length ? open : null;
}

/** The credentials an article's search may use: the open keyed libraries', and Openverse's token. */
function credentialsFor(open, credentials) {
    const subset = new Map();
    for (const library of [...open, 'openverse']) {
        if (hasKey(credentials.get(library))) subset.set(library, credentials.get(library));
    }
    return subset;
}

/** An article about SafeHaul: its capability's cover. */
async function coverChange(post, aiDeps) {
    const { featureId, match, transactionId } = await inferFeature(post, aiDeps);
    return {
        kind: 'cover',
        image: productCoverFor(featureId),
        featureId,
        coverMatch: match,
        requests: libraries.noRequests(),
        transactionIds: transactionId ? [transactionId] : [],
    };
}

/**
 * Any other article: a photo, the illustration, or `left` (not now) or
 * `ai-trouble`. AI search-writing failures throw.
 */
async function photoChange(post, round) {
    const theme = getTheme(post.theme)?.name || '';
    const keyFacts = keyFactsFor({ blocks: post.contentBlocks, sources: post.sources });
    const written = await writePhotoSearches({
        article: { title: post.title, excerpt: post.excerpt, theme, keyFacts },
    }, round.aiDeps);

    const meter = libraries.meteredFetch({ fetchImpl: round.fetchImpl, closed: round.closed });
    const picked = await pickArticleImage({
        article: {
            title: post.title,
            excerpt: post.excerpt,
            theme,
            keyFacts,
            queries: written.queries.slice(0, libraries.SEARCHES_PER_POST),
        },
        usedImages: round.usedImages,
        credentials: credentialsFor(round.open, round.credentials),
        fetchImpl: meter.fetch,
        aiDeps: round.aiDeps,
        now: round.clock(),
    });

    const requests = { ...meter.requests };
    round.usage.push({ at: round.clock(), requests });
    for (const [library, kind] of meter.trouble) {
        round.closed.add(library);
        if (round.refused.get(library) !== 'limited') round.refused.set(library, kind);
    }

    const transactionIds = written.transactionId ? [written.transactionId] : [];
    if (picked.chosen) return { kind: 'photo', image: picked.image, requests, transactionIds };
    if (picked.failure) return { kind: 'ai-trouble' };
    if (meter.trouble.size > 0) return { kind: 'left' };
    return {
        kind: 'illustration',
        image: picked.image,
        // No photo to look at, or none of those looked at fitted.
        reason: picked.candidateCount > 0 ? 'noFit' : 'noPhotos',
        requests,
        transactionIds,
    };
}

/**
 * The new picture, written only while the article still needs one: a round
 * running beside another cannot replace an article twice.
 *
 * @returns {Promise<boolean>} whether it was written
 */
async function save({ db, FieldValue }, ref, change, at) {
    return db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(ref);
        const data = snapshot.exists ? (snapshot.data() || {}) : null;
        if (!needsNewPicture(data)) return false;

        const previous = Array.isArray(data.previousImages) ? data.previousImages : [];
        const update = {
            image: change.image,
            previousImages: [...previous, { image: data.image || null, replacedAt: at, reason: REPLACE_REASON }],
            imageBackfill: {
                replacedAt: at,
                reason: REPLACE_REASON,
                outcome: change.kind,
                libraryRequests: change.requests,
                transactionIds: change.transactionIds,
                ...(change.coverMatch ? { coverMatch: change.coverMatch } : {}),
            },
            modifiedAt: FieldValue.serverTimestamp(),
        };
        if (change.featureId) update.featureId = change.featureId;
        // The stored social-card fields follow the picture, as when an article is created.
        if (data.seo && typeof data.seo === 'object') {
            update['seo.openGraph.image'] = change.image.imageUrl;
            update['seo.twitter.image'] = change.image.imageUrl;
            update['seo.twitter.card'] = 'summary_large_image';
        }
        transaction.update(ref, update);
        return true;
    });
}

/**
 * How many articles still need a new picture, and which libraries have a key.
 * Writes nothing.
 *
 * @param {{ db: object, credentials: Map<string, object> }} context
 */
async function checkOldPictures({ db, credentials }) {
    const scan = await scanPosts(db);
    const covers = scan.pending.filter((post) => post.theme === SAFEHAUL_THEME).length;
    return {
        mode: 'check',
        done: scan.pending.length === 0,
        remaining: scan.pending.length,
        covers,
        photos: scan.pending.length - covers,
        total: scan.total,
        libraries: keysOf(credentials),
    };
}

/** How long the round asks the screen to wait, and why, when only photo articles were left and no library could take them. */
function waitForLibraries({ keyed, closed, usage, now }) {
    if (keyed.length === 0) return { stopped: 'libraries', waitSeconds: libraries.REFUSAL_WAIT_SECONDS };
    const waits = keyed.map((library) => (closed.has(library)
        ? { stopped: 'libraries', waitSeconds: libraries.REFUSAL_WAIT_SECONDS }
        : { stopped: 'hourly-limit', waitSeconds: libraries.secondsUntilRoom(usage, library, now) }));
    return waits.reduce((soonest, wait) => (wait.waitSeconds < soonest.waitSeconds ? wait : soonest));
}

/**
 * One round.
 *
 * @param {object} context
 * @param {object} context.db Firestore
 * @param {object} context.FieldValue Firestore's `FieldValue`
 * @param {Map<string, object>} context.credentials library id → key values
 * @param {Function} [context.fetchImpl]
 * @param {object} [context.aiDeps] the AI router's injection seam
 * @param {() => number} [context.clock]
 */
async function replaceOldPictures({
    db, FieldValue, credentials, fetchImpl, aiDeps = {}, clock = Date.now,
}) {
    const startedAt = clock();
    const scan = await scanPosts(db);
    const keys = keysOf(credentials);
    const keyed = libraries.KEYED.filter((library) => keys[library]);
    const round = {
        aiDeps,
        clock,
        credentials,
        fetchImpl,
        usedImages: [...scan.usedImages],
        usage: [...scan.usage],
        closed: new Set(),
        refused: new Map(),
        open: [],
    };
    const replaced = { photos: 0, covers: 0, illustrations: 0 };
    const illustrationReasons = { noPhotos: 0, noFit: 0 };
    let remaining = scan.pending.length;
    let attempted = 0;
    let stopped = null;
    let waitSeconds = 0;
    // Photo articles no library could take now, and articles left for a later
    // round (a library refused or failed their searches).
    let waitingForLibraries = false;
    let leftForLater = false;

    for (const candidate of scan.pending) {
        if (attempted >= MAX_POSTS_PER_RUN) { stopped = 'batch'; break; }
        if (clock() - startedAt + POST_RESERVE_MS > TIME_BUDGET_MS) { stopped = 'time'; break; }

        const isCover = candidate.theme === SAFEHAUL_THEME;
        if (!isCover) {
            const open = openLibraries({ keyed, closed: round.closed, usage: round.usage, now: clock() });
            // A photo article with no library to search waits; covers need none.
            if (!open) { waitingForLibraries = true; continue; }
            round.open = open;
        }

        const ref = db.collection(COLLECTION).doc(candidate.id);
        const snapshot = await ref.get();
        const post = snapshot.exists ? snapshot.data() : null;
        if (!needsNewPicture(post)) {
            // Replaced, or gone, since the scan.
            remaining -= 1;
            continue;
        }
        attempted += 1;

        let change;
        try {
            change = isCover ? await coverChange(post, aiDeps) : await photoChange(post, round);
        } catch (error) {
            // The router's failures carry a category; anything else is a fault
            // here, and fails the round.
            if (!error?.category) throw error;
            console.warn(`[blog/backfill] ${candidate.id}: the AI did not answer (${error.category})`);
            change = { kind: 'ai-trouble' };
        }
        if (change.kind === 'ai-trouble') {
            stopped = 'ai';
            waitSeconds = AI_WAIT_SECONDS;
            break;
        }
        // A picture without its full licence record is never stored (the covers
        // and the illustration always have one); the article waits instead.
        if (change.kind !== 'left' && !isLicenceComplete(change.image)) change = { kind: 'left' };
        if (change.kind === 'left') {
            leftForLater = true;
            continue;
        }

        if (await save({ db, FieldValue }, ref, change, new Date(clock()).toISOString())) {
            replaced[`${change.kind}s`] += 1;
            if (change.kind === 'illustration') illustrationReasons[change.reason] += 1;
            round.usedImages.push(change.image);
        }
        // Written now, or by a round beside this one: either way, done.
        remaining -= 1;
    }

    // The round went through every article and what is left waits for the
    // libraries: say how long, so the screen does not ask again at once for
    // the same refusal.
    const replacedNow = replaced.photos + replaced.covers + replaced.illustrations;
    if (!stopped && waitingForLibraries) {
        ({ stopped, waitSeconds } = waitForLibraries({
            keyed, closed: round.closed, usage: round.usage, now: clock(),
        }));
    } else if (!stopped && leftForLater && replacedNow === 0) {
        stopped = 'libraries';
        waitSeconds = libraries.REFUSAL_WAIT_SECONDS;
    }

    const refused = (kind) => [...round.refused].filter(([, value]) => value === kind).map(([library]) => library);
    return {
        mode: 'run',
        done: remaining === 0,
        remaining,
        replaced,
        illustrationReasons,
        libraries: keys,
        limited: refused('limited'),
        failed: refused('failed'),
        stopped,
        waitSeconds,
    };
}

module.exports = {
    MAX_POSTS_PER_RUN,
    TIME_BUDGET_MS,
    POST_RESERVE_MS,
    AI_WAIT_SECONDS,
    checkOldPictures,
    replaceOldPictures,
};
