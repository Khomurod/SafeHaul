/**
 * Which articles still have a picture chosen the old way, and what every
 * article has shown.
 *
 * Articles published before the photo check got the first result of an unseen
 * stock-photo search. Every picture the current code chooses says so: a photo
 * or the illustration from `pickArticleImage` carries the check's verdict
 * (`image.selection`), and a SafeHaul article's drawn cover is one of
 * `PRODUCT_COVERS`. So an article needs a new picture when its image has
 * neither, and this job has not already replaced it (`imageBackfill`, written
 * with the new picture). Selection is by the data's state alone: a round that
 * stops part-way leaves nothing another round cannot find again, and a repeat
 * finds nothing it already did.
 *
 * Deleted articles are included, as in every other blog count: they were shown,
 * and their old photo must not be chosen again.
 */

const { PRODUCT_COVERS } = require('../media/productCovers');

const COLLECTION = 'blog_posts';

/** The SafeHaul theme, whose articles get their capability's drawn cover. */
const SAFEHAUL_THEME = 'safehaul-education';

/** Why a picture changed, as `previousImages` and `imageBackfill` record it. */
const REPLACE_REASON = 'old-picture-replaced';

const COVER_ADDRESSES = new Set(Object.values(PRODUCT_COVERS).map((cover) => cover.imageUrl));

/** A drawn cover: SafeHaul's own picture at one of the covers' addresses. */
function isProductCover(image) {
    return Boolean(image) && image.provider === 'safehaul-local' && COVER_ADDRESSES.has(image.imageUrl);
}

/**
 * Whether a stored article still has a picture chosen the old way.
 *
 * @param {object|null} data the article's stored fields
 */
function needsNewPicture(data) {
    if (!data || typeof data !== 'object') return false;
    if (data.imageBackfill) return false;
    const image = data.image && typeof data.image === 'object' ? data.image : null;
    if (image?.selection) return false;
    return !isProductCover(image);
}

/**
 * The fields a scan reads: enough to choose, to count, to know every picture
 * shown, and what the job asked of the photo libraries.
 */
const SCAN_FIELDS = Object.freeze([
    'publicationDate', 'theme', 'image', 'previousImages', 'imageBackfill', 'imageBackfillAttempts',
]);

/**
 * Every picture an article shows or showed: its image and the ones it replaced.
 * The illustration and the covers are among them; `imageKeys` never counts
 * those as repeats.
 */
function picturesOf(data) {
    const pictures = [];
    if (data.image && typeof data.image === 'object') pictures.push(data.image);
    for (const entry of Array.isArray(data.previousImages) ? data.previousImages : []) {
        if (entry?.image && typeof entry.image === 'object') pictures.push(entry.image);
    }
    return pictures;
}

/**
 * What the job asked of the photo libraries for an article, and which refused
 * (429): when it replaced the picture (`imageBackfill`), and each time it
 * searched and saved nothing (`imageBackfillAttempts`), so the hourly budget
 * counts every request, kept or not.
 */
function libraryRecordsOf(data) {
    const records = [];
    const replaced = data.imageBackfill && typeof data.imageBackfill === 'object' ? data.imageBackfill : null;
    if (replaced) records.push({ at: replaced.replacedAt, requests: replaced.libraryRequests, refused: replaced.refused });
    for (const attempt of Array.isArray(data.imageBackfillAttempts) ? data.imageBackfillAttempts : []) {
        if (attempt && typeof attempt === 'object') {
            records.push({ at: attempt.at, requests: attempt.libraryRequests, refused: attempt.refused });
        }
    }
    return records;
}

/**
 * Reads every article once, deleted ones included.
 *
 * @param {object} db Firestore
 * @returns {Promise<{ total: number, pending: Array<{ id: string, theme: string|null,
 *   publicationDate: string }>, usedImages: object[], usage: Array<{ at: number,
 *   requests: object }>, refusals: Array<{ at: number, library: string }> }>}
 *   `pending`, newest first, are the articles to replace; `usedImages` every
 *   picture any article shows or showed; `usage` what the job asked of each
 *   photo library, and when; `refusals` when a library refused it
 */
async function scanPosts(db) {
    const snapshot = await db.collection(COLLECTION).select(...SCAN_FIELDS).get();
    const pending = [];
    const usedImages = [];
    const usage = [];
    const refusals = [];

    for (const doc of snapshot.docs) {
        const data = doc.data() || {};
        usedImages.push(...picturesOf(data));
        for (const record of libraryRecordsOf(data)) {
            const at = Date.parse(record.at);
            if (!Number.isFinite(at)) continue;
            usage.push({ at, requests: record.requests && typeof record.requests === 'object' ? record.requests : {} });
            for (const library of Array.isArray(record.refused) ? record.refused : []) refusals.push({ at, library });
        }
        if (needsNewPicture(data)) {
            pending.push({
                id: doc.id,
                theme: typeof data.theme === 'string' ? data.theme : null,
                publicationDate: String(data.publicationDate || ''),
            });
        }
    }

    pending.sort((a, b) => b.publicationDate.localeCompare(a.publicationDate) || b.id.localeCompare(a.id));
    return {
        total: snapshot.docs.length, pending, usedImages, usage, refusals,
    };
}

module.exports = {
    COLLECTION,
    SAFEHAUL_THEME,
    REPLACE_REASON,
    SCAN_FIELDS,
    isProductCover,
    needsNewPicture,
    picturesOf,
    scanPosts,
};
