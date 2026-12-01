/**
 * The article photo picker: from an article to a photo that fits it, or to the
 * approved SafeHaul illustration and the reason none did.
 *
 * In order:
 *  1. Search Pexels and Unsplash, each only with its key, once per photo search
 *     of the article (up to three), for several landscape results each.
 *  2. Merge the results rank by rank, drop duplicates and every photo one of
 *     the recent articles already uses, and keep a small set.
 *  3. Download a small copy of each from the libraries' own image hosts
 *     (`./thumbnails.js`); a photo whose copy cannot be read is dropped.
 *  4. Only when that leaves nothing, the same from Openverse.
 *  5. Show the photos to the AI photo check (`ai/tasks/articleImageSelection.js`),
 *     up to three at a time, with the article's title, theme, summary and key
 *     facts, all within `PHOTO_CHECK_BUDGET_MS`. The first photo it scores
 *     `MIN_FIT_SCORE` or more is the article's.
 *  6. Tell Unsplash when its photo was chosen (its download event).
 *
 * Nothing unseen is ever returned: no candidates, a check that fails or cannot
 * run, and answers under the bar all give the illustration with a plain reason.
 * A failed request ends the check: what failed it (no service that sees, the
 * services' limits, the deadline) would fail the next one too.
 * It assumes no slot, schedule or date, so the same call can choose a photo for
 * an article published long ago.
 */

const { cleanText, safeUrl } = require('../pipeline/sanitize');
const {
    PROVIDERS, PROVIDERS_BY_ID, FALLBACK_IMAGE, searchPhotos, trackUnsplashDownload,
} = require('./imageProviders');
const { fetchThumbnail } = require('./thumbnails');
const {
    MIN_FIT_SCORE, MAX_PHOTOS_PER_REQUEST, chooseArticlePhoto,
} = require('../../ai/tasks/articleImageSelection');

/** How many recent articles' photos a new article may not repeat. */
const IMAGE_REPEAT_WINDOW = 30;

const MAX_QUERIES = 3;

/** Photos shown to the check at most: two requests of three. */
const MAX_CANDIDATES = 6;

/** Photos whose copies are downloaded, a few more than are shown, for those that fail. */
const CANDIDATE_POOL = 9;

/** The search when an article brings none of its own. */
const DEFAULT_QUERY = 'American semi truck on highway';

/**
 * The time every request of the photo check shares, and the least worth
 * starting one with. The check runs after the article is written and
 * fact-checked, inside the run's 540 seconds, so it is bounded as a whole, not
 * request by request: searches and copies take at most about 40 seconds more.
 */
const PHOTO_CHECK_BUDGET_MS = 60000;
const MIN_REQUEST_MS = 10000;

const MAX_KEY_FACTS = 4;

/**
 * The article's photo searches: its own, cleaned and de-duplicated, at most
 * three. `query` is the older single search, kept as a last one.
 */
function searchQueries(article) {
    const listed = Array.isArray(article?.queries) ? article.queries : [];
    const queries = [];
    for (const value of [...listed, article?.query]) {
        const query = cleanText(value, 100);
        if (query.length >= 3 && !queries.some((known) => known.toLowerCase() === query.toLowerCase())) {
            queries.push(query);
        }
    }
    return queries.length ? queries.slice(0, MAX_QUERIES) : [DEFAULT_QUERY];
}

function firstSentence(value) {
    const textValue = cleanText(value, 1000);
    const [sentence] = textValue.split(/(?<=[.!?])\s+/);
    return cleanText(sentence, 240);
}

/**
 * Short facts the photo check can judge a photo against, from what every
 * article stores: the first sentence of its first paragraph and its sources'
 * titles.
 */
function keyFactsFor({ blocks = [], sources = [] } = {}) {
    const facts = [];
    const lead = (Array.isArray(blocks) ? blocks : []).find((block) => block?.type === 'paragraph' && block.text);
    if (lead) facts.push(firstSentence(lead.text));
    for (const source of Array.isArray(sources) ? sources : []) facts.push(cleanText(source?.title, 240));
    return [...new Set(facts.filter(Boolean))].slice(0, MAX_KEY_FACTS);
}

/** Image hosts whose queries only choose a size or format of one photo. */
const SIZING_QUERY_HOSTS = new Set(['images.pexels.com', 'images.unsplash.com']);

/**
 * An address reduced to what names it: host, path and the query without
 * tracking parameters. A query can be the identity: Wikimedia's photo pages
 * (`?curid=…`) and some museums' image files (`deliveryService?id=…`) differ
 * only there. On Pexels' and Unsplash's image hosts it only picks a size, so it
 * is dropped there and two sizes of one photo match.
 */
function urlKey(value) {
    const safe = safeUrl(value);
    if (!safe) return null;
    const url = new URL(safe);
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    const path = url.pathname.replace(/\/+$/, '');
    const query = SIZING_QUERY_HOSTS.has(host)
        ? ''
        : [...url.searchParams.entries()]
            .filter(([name]) => !/^utm_/i.test(name))
            .map(([name, val]) => `${name}=${val}`)
            .sort()
            .join('&');
    return `url:${host}${path}${query ? `?${query}` : ''}`;
}

/**
 * Every key a stored photo can be recognised by: its library and photo id, and
 * its page and image addresses. Records stored before photo ids existed match
 * by address. The illustration is never a repeat.
 */
function imageKeys(image) {
    if (!image || typeof image !== 'object' || image.provider === FALLBACK_IMAGE.provider) return [];
    const keys = [];
    if (image.provider && image.photoId) keys.push(`id:${image.provider}:${image.photoId}`);
    for (const key of [urlKey(image.sourceUrl), urlKey(image.imageUrl)]) {
        if (key) keys.push(key);
    }
    return keys;
}

/** Lists merged rank by rank: every search's best result before any second best. */
function interleave(lists) {
    const merged = [];
    const longest = Math.max(0, ...lists.map((list) => list.length));
    for (let rank = 0; rank < longest; rank += 1) {
        for (const list of lists) if (list[rank]) merged.push(list[rank]);
    }
    return merged;
}

/**
 * Duplicates and recent articles' photos out, at most `CANDIDATE_POOL` kept.
 * `repeats` counts each recent article's photo once, however many searches
 * found it.
 */
function freshCandidates(merged, usedKeys) {
    const seen = new Set();
    const repeated = new Set();
    const kept = [];
    for (const candidate of merged) {
        const keys = imageKeys(candidate.record);
        if (keys.some((key) => usedKeys.has(key))) {
            repeated.add(candidate.key);
            continue;
        }
        if (keys.length === 0 || keys.some((key) => seen.has(key))) continue;
        keys.forEach((key) => seen.add(key));
        kept.push(candidate);
        if (kept.length >= CANDIDATE_POOL) break;
    }
    return { kept, repeats: repeated.size };
}

function hasKey(values) {
    return Boolean(values && Object.keys(values).length > 0);
}

/** The searched libraries' candidates that are new and whose copies could be read. */
async function gather(providers, queries, usedKeys, { credentials, fetchImpl }) {
    const searches = queries.flatMap((query) => providers.map((provider) => ({ provider, query })));
    const lists = await Promise.all(searches.map(({ provider, query }) => searchPhotos(provider, query, {
        credentials: credentials.get(provider.id),
        fetchImpl,
    })));
    const { kept, repeats } = freshCandidates(interleave(lists), usedKeys);
    const copies = await Promise.all(kept.map((candidate) => fetchThumbnail(candidate.thumbnailUrl, { fetchImpl })));
    const photos = kept
        .map((candidate, index) => (copies[index].ok ? { ...candidate, dataUrl: copies[index].dataUrl } : null))
        .filter(Boolean)
        .slice(0, MAX_CANDIDATES);
    return { photos, repeats };
}

function namesOf(providers) {
    const names = providers.map((provider) => provider.displayName);
    return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names.join('');
}

/**
 * Shows the photos to the check, three at a time, until one fits, a request
 * fails, or the shared time runs out.
 *
 * @returns {Promise<{ chosen: object|null, best: object|null, failure: string|null,
 *   outOfTime: boolean, transactionIds: string[] }>}
 */
async function checkPhotos(photos, brief, aiDeps) {
    const startedAt = Date.now();
    let best = null;
    const transactionIds = [];
    for (let start = 0; start < photos.length; start += MAX_PHOTOS_PER_REQUEST) {
        const remaining = PHOTO_CHECK_BUDGET_MS - (Date.now() - startedAt);
        if (remaining < MIN_REQUEST_MS) return { chosen: null, best, failure: null, outOfTime: true, transactionIds };

        const batch = photos.slice(start, start + MAX_PHOTOS_PER_REQUEST);
        const sent = batch.map((candidate, index) => ({
            id: `p${index + 1}`, dataUrl: candidate.dataUrl, caption: candidate.caption,
        }));
        let answer;
        try {
            answer = await chooseArticlePhoto({ article: brief, photos: sent, deadlineMs: remaining }, aiDeps);
        } catch (error) {
            if (error?.transactionId) transactionIds.push(String(error.transactionId));
            const failure = cleanText(error?.category, 40) || 'failed';
            return { chosen: null, best, failure, outOfTime: false, transactionIds };
        }
        if (answer.transactionId) transactionIds.push(String(answer.transactionId));
        const { choice } = answer;
        const candidate = choice.photoId ? batch[sent.findIndex((photo) => photo.id === choice.photoId)] : null;
        if (choice.fits && candidate) {
            return { chosen: { candidate, choice }, best: choice, failure: null, outOfTime: false, transactionIds };
        }
        if (!best || choice.score > best.score) best = choice;
    }
    return { chosen: null, best, failure: null, outOfTime: false, transactionIds };
}

/**
 * Chooses an article's photo.
 *
 * @param {object} params
 * @param {object} params.article `{ title, excerpt, theme, keyFacts, queries, query }`:
 *   `theme` is the theme's name, `queries` up to three photo searches and
 *   `query` the older single one
 * @param {object[]} [params.usedImages] the image records of the articles whose
 *   photos must not repeat (`IMAGE_REPEAT_WINDOW` recent ones, in the pipeline)
 * @param {Map<string, object>} [params.credentials] library id → key values
 * @param {Function} [params.fetchImpl]
 * @param {object} [params.aiDeps] the AI router's injection seam
 * @param {number} [params.now]
 * @returns {Promise<{ image: object, chosen: boolean, reason: string|null,
 *   candidateCount: number, transactionIds: string[], failure: string|null }>}
 *   `image` is the record to store; `reason` says why the illustration was
 *   used, null when a photo was; `failure` is the category of a photo-check
 *   request that failed, null when every request answered
 */
async function pickArticleImage({
    article, usedImages = [], credentials = new Map(), fetchImpl, aiDeps = {}, now = Date.now(),
} = {}) {
    const retrievedAt = new Date(now).toISOString();
    const usedKeys = new Set((Array.isArray(usedImages) ? usedImages : []).flatMap(imageKeys));
    const queries = searchQueries(article);
    const options = { credentials, fetchImpl };

    const keyed = PROVIDERS.filter((provider) => provider.id !== 'openverse' && hasKey(credentials.get(provider.id)));
    const searched = [...keyed];
    let { photos, repeats } = keyed.length
        ? await gather(keyed, queries, usedKeys, options)
        : { photos: [], repeats: 0 };
    if (photos.length === 0) {
        // Openverse only when Pexels and Unsplash left nothing to look at.
        const openverse = PROVIDERS_BY_ID.get('openverse');
        searched.push(openverse);
        const fromOpenverse = await gather([openverse], queries, usedKeys, options);
        photos = fromOpenverse.photos;
        repeats += fromOpenverse.repeats;
    }

    const fallback = (reason, details = {}) => ({
        image: {
            ...FALLBACK_IMAGE,
            retrievedAt,
            selection: {
                chosen: false,
                score: Number.isInteger(details.score) ? details.score : null,
                reason,
                transactionIds: details.transactionIds || [],
            },
        },
        chosen: false,
        reason,
        candidateCount: photos.length,
        transactionIds: details.transactionIds || [],
        failure: details.failure || null,
    });

    if (photos.length === 0) {
        const keyNote = keyed.length ? '' : ' (no Pexels or Unsplash key)';
        const repeatNote = repeats ? `; ${repeats} already used by recent articles` : '';
        return fallback(`no usable photo from ${namesOf(searched)}${keyNote}${repeatNote}`);
    }

    const brief = {
        title: article?.title,
        excerpt: article?.excerpt,
        theme: article?.theme,
        keyFacts: Array.isArray(article?.keyFacts) ? article.keyFacts : [],
    };
    const {
        chosen, best, failure, outOfTime, transactionIds,
    } = await checkPhotos(photos, brief, aiDeps);

    if (!chosen) {
        if (!best) return fallback(`the photo check could not run (${failure})`, { transactionIds, failure });
        const rest = failure
            ? `; then a check failed (${failure})`
            : (outOfTime ? '; the rest were not checked in time' : '');
        return fallback(
            `no photo scored ${MIN_FIT_SCORE} or more (best ${best.score}/10: ${best.reason || 'no reason given'})${rest}`,
            { score: best.score, transactionIds, failure },
        );
    }

    const { candidate, choice } = chosen;
    if (candidate.record.provider === 'unsplash') {
        const tracked = await trackUnsplashDownload(candidate.downloadLocation, credentials.get('unsplash'), { fetchImpl });
        if (!tracked) console.warn('[blog/media] Unsplash did not acknowledge the download event; the photo is used anyway.');
    }

    return {
        image: {
            ...candidate.record,
            // The check's own words for this photo in this article, over the
            // library's caption, which describes the photo out of context.
            altText: (choice.altText.length >= 10 ? choice.altText : null)
                || candidate.record.altText
                || 'Photo for this article',
            retrievedAt,
            selection: {
                chosen: true,
                score: choice.score,
                reason: choice.reason,
                transactionIds,
            },
        },
        chosen: true,
        reason: null,
        candidateCount: photos.length,
        transactionIds,
        failure: null,
    };
}

module.exports = {
    IMAGE_REPEAT_WINDOW,
    MAX_QUERIES,
    MAX_CANDIDATES,
    CANDIDATE_POOL,
    DEFAULT_QUERY,
    PHOTO_CHECK_BUDGET_MS,
    MIN_REQUEST_MS,
    pickArticleImage,
    searchQueries,
    keyFactsFor,
    imageKeys,
    interleave,
};
