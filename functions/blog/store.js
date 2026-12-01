/**
 * Blog post storage.
 *
 * Collection: `blog_posts`, keyed by `${publicationDate}_${themeId}`.
 *
 * The document id *is* the idempotency mechanism. A create runs in a transaction
 * that first reads the day's three slots, so a scheduler retry, a duplicated
 * Pub/Sub delivery and a catch-up run all lose the race rather than producing a
 * second article for the same date, whatever its theme. There is no
 * check-then-write window to lose.
 *
 * Deletion is a tombstone: `status` becomes `deleted` and `deletedAt` is
 * stamped, but the row survives. Public reads filter on `status === 'published'`
 * so the post disappears from the site immediately, while duplicate prevention
 * can still see that the topic was already covered — otherwise deleting a post
 * would invite the generator to rewrite the same story the same day.
 */

const { admin, db } = require('../firebaseAdmin');
const { slotKey, THEME_IDS } = require('./pipeline/themes');

const COLLECTION = 'blog_posts';

const STATUS = Object.freeze({
    PUBLISHED: 'published',
    DELETED: 'deleted',
});

/** How far back duplicate prevention looks. */
const DUPLICATE_WINDOW_DAYS = 60;

function collection() {
    return db.collection(COLLECTION);
}

/**
 * Creates a post, refusing to overwrite an existing slot or to give a day a
 * second article.
 *
 * The day's three slots are read in the same transaction as the create. The
 * scheduler checks the day before minutes of generation, so two manual runs
 * either side of an hour, offering the day to different themes, could both pass
 * that check; a transaction locks what it reads, so the later one sees the
 * earlier one's article here and stands down.
 *
 * @returns {Promise<{ created: boolean, id: string }>} `created: false` when the
 *   slot or its day was already filled, a normal retry outcome and not an error.
 */
async function createPost(post) {
    const id = slotKey(post.publicationDate, post.theme);
    const ref = collection().doc(id);
    const day = THEME_IDS.map((themeId) => collection().doc(slotKey(post.publicationDate, themeId)));

    return db.runTransaction(async (transaction) => {
        const taken = (await transaction.getAll(...day)).some((snapshot) => snapshot.exists);
        if (taken) return { created: false, id };
        transaction.create(ref, {
            ...post,
            id,
            status: STATUS.PUBLISHED,
            publishedAt: admin.firestore.FieldValue.serverTimestamp(),
            modifiedAt: admin.firestore.FieldValue.serverTimestamp(),
            deletedAt: null,
        });
        return { created: true, id };
    });
}

/** Whether a slot already holds a post, deleted or not. */
async function slotIsFilled(publicationDate, themeId) {
    const snapshot = await collection().doc(slotKey(publicationDate, themeId)).get();
    return snapshot.exists;
}

/** Which of a date's three slots still need an article. */
async function unfilledSlots(dueSlotList) {
    const results = [];
    for (const slot of dueSlotList) {
        if (!(await slotIsFilled(slot.publicationDate, slot.themeId))) results.push(slot);
    }
    return results;
}

/**
 * What a public page may read of a post. `featureId` chooses the "In SafeHaul"
 * box's copy and `keyPoints` fills the "Key points" box; neither reaches the
 * JSON cards, which pick their own fields (`publicApi/rendering.js` `toCard`).
 */
function toPublicPost(doc) {
    const data = doc.data() || {};
    return {
        id: doc.id,
        title: data.title,
        slug: data.slug,
        excerpt: data.excerpt,
        theme: data.theme,
        featureId: typeof data.featureId === 'string' ? data.featureId : null,
        keyPoints: Array.isArray(data.keyPoints) ? data.keyPoints : [],
        contentBlocks: data.contentBlocks || [],
        image: data.image || null,
        sources: data.sources || [],
        seo: data.seo || {},
        publicationDate: data.publicationDate,
        publishedAt: data.publishedAt?.toDate?.()?.toISOString() || null,
        modifiedAt: data.modifiedAt?.toDate?.()?.toISOString() || null,
    };
}

/**
 * Published posts, newest first. Every public read path goes through this, so
 * the `status` filter cannot be forgotten in one place and applied in another.
 */
async function listPublished({ limit = 20, offset = 0 } = {}) {
    const capped = Math.max(1, Math.min(Number(limit) || 20, 100));
    const snapshot = await collection()
        .where('status', '==', STATUS.PUBLISHED)
        .orderBy('publicationDate', 'desc')
        .limit(capped + Math.max(0, offset))
        .get();

    return snapshot.docs.slice(offset).map(toPublicPost);
}

/**
 * One published post by slug.
 *
 * @returns {Promise<object|null>} null for an unknown, unpublished or deleted
 *   slug — a deleted post must be indistinguishable from one that never existed.
 */
async function findPublishedBySlug(slug) {
    const snapshot = await collection()
        .where('slug', '==', slug)
        .where('status', '==', STATUS.PUBLISHED)
        .limit(1)
        .get();

    return snapshot.empty ? null : toPublicPost(snapshot.docs[0]);
}

/** Every post including tombstones, for the Super Admin list. */
async function listForAdmin({ limit = 100 } = {}) {
    const capped = Math.max(1, Math.min(Number(limit) || 100, 200));
    const snapshot = await collection()
        .orderBy('publicationDate', 'desc')
        .limit(capped)
        .get();

    return snapshot.docs.map((doc) => {
        const data = doc.data() || {};
        return {
            id: doc.id,
            title: data.title,
            slug: data.slug,
            theme: data.theme,
            status: data.status,
            publicationDate: data.publicationDate,
            publishedAt: data.publishedAt?.toDate?.()?.toISOString() || null,
        };
    });
}

/**
 * Tombstones a post.
 *
 * @returns {Promise<{ deleted: boolean, title: string|null }>}
 */
async function softDeletePost(id) {
    const ref = collection().doc(String(id));
    const snapshot = await ref.get();
    if (!snapshot.exists) return { deleted: false, title: null };

    const data = snapshot.data() || {};
    if (data.status === STATUS.DELETED) return { deleted: false, title: data.title || null };

    await ref.update({
        status: STATUS.DELETED,
        deletedAt: admin.firestore.FieldValue.serverTimestamp(),
        modifiedAt: admin.firestore.FieldValue.serverTimestamp(),
    });

    return { deleted: true, title: data.title || null };
}

/**
 * Recent posts for duplicate prevention, newest first.
 *
 * Includes tombstoned posts on purpose: a deleted post still means "we covered
 * this", so the generator does not immediately rewrite it.
 */
async function recentForDeduplication({ days = DUPLICATE_WINDOW_DAYS, now = Date.now() } = {}) {
    const cutoff = new Date(now - (days * 24 * 60 * 60 * 1000));
    const cutoffDate = cutoff.toISOString().slice(0, 10);

    const snapshot = await collection()
        .where('publicationDate', '>=', cutoffDate)
        .orderBy('publicationDate', 'desc')
        .limit(400)
        .get();

    return snapshot.docs.map((doc) => {
        const data = doc.data() || {};
        return {
            id: doc.id,
            title: data.title || '',
            normalizedTitle: data.normalizedTitle || '',
            theme: data.theme,
            sourceFingerprint: data.sourceFingerprint || '',
            sourceUrls: (data.sources || []).map((source) => source.url).filter(Boolean),
            topicTokens: data.topicTokens || [],
            publicationDate: data.publicationDate,
        };
    });
}

/**
 * What identifies the photos of the latest posts, newest first, so a new
 * article does not repeat one (`media/pickImage.js`). Counted in posts, with
 * no date cutoff, so a quiet stretch cannot shorten the window; tombstoned
 * posts are included, as a deleted article's photo was still shown.
 */
async function recentImages({ limit = 30 } = {}) {
    const snapshot = await collection()
        .orderBy('publicationDate', 'desc')
        .limit(limit)
        .get();

    return snapshot.docs.map((doc) => {
        const image = (doc.data() || {}).image;
        return image
            ? {
                provider: image.provider || null,
                photoId: image.photoId || null,
                sourceUrl: image.sourceUrl || null,
                imageUrl: image.imageUrl || null,
            }
            : null;
    });
}

/** Slugs of published posts, for the sitemap and feed. */
async function listPublishedSlugs({ limit = 500 } = {}) {
    const snapshot = await collection()
        .where('status', '==', STATUS.PUBLISHED)
        .orderBy('publicationDate', 'desc')
        .limit(Math.min(Number(limit) || 500, 1000))
        .get();

    return snapshot.docs.map((doc) => {
        const data = doc.data() || {};
        return {
            slug: data.slug,
            publicationDate: data.publicationDate,
            modifiedAt: data.modifiedAt?.toDate?.()?.toISOString() || null,
        };
    });
}

module.exports = {
    COLLECTION,
    STATUS,
    DUPLICATE_WINDOW_DAYS,
    THEME_IDS,
    createPost,
    slotIsFilled,
    unfilledSlots,
    listPublished,
    findPublishedBySlug,
    listForAdmin,
    softDeletePost,
    recentForDeduplication,
    recentImages,
    listPublishedSlugs,
    toPublicPost,
};
