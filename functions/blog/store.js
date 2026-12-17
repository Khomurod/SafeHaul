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
const { BAR_WINDOW, mergeLessons, scoreOf } = require('./pipeline/quality');

const COLLECTION = 'blog_posts';

/**
 * Server-only, as `blog_posts` is: no rule names them, so every client is
 * refused and only the Admin SDK reads and writes them.
 *
 * `blog_settings/editorLessons` holds the editor's standing notes, and
 * `blog_days/{publicationDate}` a day the editor closed (`closeDay`).
 */
const SETTINGS_COLLECTION = 'blog_settings';
const EDITOR_LESSONS_DOC = 'editorLessons';
const DAYS_COLLECTION = 'blog_days';

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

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
 * earlier one's article here and stands down. The same holds for a day the
 * editor closed while this article was being written (`closeDay`).
 *
 * @returns {Promise<{ created: boolean, id: string, dayClosed?: boolean }>}
 *   `created: false` when the slot or its day was already filled, or the
 *   editor closed the day (`dayClosed`): a normal outcome and not an error.
 */
async function createPost(post) {
    const id = slotKey(post.publicationDate, post.theme);
    const ref = collection().doc(id);
    const day = THEME_IDS.map((themeId) => collection().doc(slotKey(post.publicationDate, themeId)));
    const closure = db.collection(DAYS_COLLECTION).doc(post.publicationDate);

    return db.runTransaction(async (transaction) => {
        const [closed, ...slots] = await transaction.getAll(closure, ...day);
        if (slots.some((snapshot) => snapshot.exists)) return { created: false, id };
        if (closed.exists && (closed.data() || {}).closed === true) return { created: false, id, dayClosed: true };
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
            // The editor's score, the bar it was judged against and whether it
            // was revised; older articles have none.
            score: scoreOf(data),
            scoreBar: typeof data.editorReview?.bar === 'number' ? data.editorReview.bar : null,
            revised: data.editorReview?.revised === true,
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
            // The article's format, so the next of its theme takes another
            // (`pipeline/formats.js`); none on an article from before formats.
            format: typeof data.format === 'string' ? data.format : null,
        };
    });
}

/**
 * The capabilities the latest articles about SafeHaul explained, newest
 * first: `{ featureId, publicationDate }` for each with a stored `featureId`,
 * deleted ones included, since the capability was still covered. What picks
 * the next one (`pipeline/featureChoice.js`). Counted in articles of every
 * theme, `scan` of them, with no date cutoff, and only these three fields are
 * read.
 */
async function featureCoverage({ scan = 200 } = {}) {
    const snapshot = await collection()
        .orderBy('publicationDate', 'desc')
        .select('theme', 'featureId', 'publicationDate')
        .limit(Math.max(1, Math.min(Number(scan) || 200, 400)))
        .get();

    return snapshot.docs
        .map((doc) => doc.data() || {})
        .filter((data) => data.theme === 'safehaul-education' && typeof data.featureId === 'string')
        .map((data) => ({ featureId: data.featureId, publicationDate: data.publicationDate }));
}

/**
 * The headline, theme and format of the latest posts, newest first: the
 * headlines a new one must not echo (`pipeline/standards.js`) and the format
 * each theme's next article moves on from (`pipeline/formats.js`). Counted in
 * posts, `limit` of them, with no date cutoff, so a quiet stretch cannot hide
 * them as the 60-day duplicate window would; tombstoned posts are included, as
 * a deleted article was still read under that headline and format.
 */
async function latestPosts({ limit = 200 } = {}) {
    const snapshot = await collection()
        .orderBy('publicationDate', 'desc')
        .select('title', 'theme', 'format', 'publicationDate')
        .limit(Math.max(1, Math.min(Number(limit) || 200, 400)))
        .get();

    return snapshot.docs.map((doc) => {
        const data = doc.data() || {};
        return {
            title: data.title || '',
            theme: data.theme,
            format: typeof data.format === 'string' ? data.format : null,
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

/**
 * The published articles the editor scored, newest first: what sets the bar,
 * the screen's average and the author's examples (`./pipeline/quality.js`).
 * Older articles have no score and are passed over; `scan` bounds how far back
 * that goes. Deleted ones never count. The index `listPublished` uses.
 */
async function recentScoredPosts({ count = BAR_WINDOW, scan = 60 } = {}) {
    const snapshot = await collection()
        .where('status', '==', STATUS.PUBLISHED)
        .orderBy('publicationDate', 'desc')
        .limit(Math.max(1, Math.min(Number(scan) || 60, 200)))
        .get();

    return snapshot.docs
        .map((doc) => {
            const data = doc.data() || {};
            return {
                id: doc.id,
                title: data.title || '',
                publicationDate: data.publicationDate,
                contentBlocks: data.contentBlocks || [],
                editorReview: { overall: scoreOf(data) },
            };
        })
        .filter((post) => post.editorReview.overall !== null)
        .slice(0, count);
}

function editorLessonsRef() {
    return db.collection(SETTINGS_COLLECTION).doc(EDITOR_LESSONS_DOC);
}

/** The editor's standing notes, newest first: `{ text, addedAt, lastSeenAt, times }`. */
async function readEditorLessons() {
    const snapshot = await editorLessonsRef().get();
    const lessons = snapshot.exists ? (snapshot.data() || {}).lessons : null;
    return Array.isArray(lessons) ? lessons.filter((lesson) => typeof lesson?.text === 'string' && lesson.text.trim()) : [];
}

/**
 * Merges one review's lessons into the standing notes (`mergeLessons`), in a
 * transaction, so two runs at once each keep the other's.
 *
 * @returns {Promise<object[]>} the notes as stored
 */
async function mergeEditorLessons(lessons, { at = new Date().toISOString() } = {}) {
    const ref = editorLessonsRef();
    return db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(ref);
        const merged = mergeLessons(snapshot.exists ? (snapshot.data() || {}).lessons : [], lessons, at);
        transaction.set(ref, { lessons: merged, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
        return merged;
    });
}

/**
 * Closes a day: its article stayed below the editor's bar after one revision,
 * so no later run offers the day to another theme, and `createPost` refuses
 * one already being written.
 *
 * @param {string} publicationDate `YYYY-MM-DD`
 * @param {object} record `{ slotKey, themeId, detail }`, what closed it
 */
async function closeDay(publicationDate, record = {}) {
    if (!DATE_PATTERN.test(String(publicationDate))) throw new Error(`Invalid publication date "${publicationDate}".`);
    await db.collection(DAYS_COLLECTION).doc(publicationDate).set({
        publicationDate,
        closed: true,
        reason: 'quality',
        slotKey: typeof record.slotKey === 'string' ? record.slotKey : null,
        themeId: typeof record.themeId === 'string' ? record.themeId : null,
        detail: typeof record.detail === 'string' ? record.detail.slice(0, 300) : null,
        closedAt: admin.firestore.FieldValue.serverTimestamp(),
    });
}

/** Whether the editor closed a day. */
async function dayIsClosed(publicationDate) {
    if (!DATE_PATTERN.test(String(publicationDate))) return false;
    const snapshot = await db.collection(DAYS_COLLECTION).doc(publicationDate).get();
    return snapshot.exists && (snapshot.data() || {}).closed === true;
}

/** More days closed in a row than this bring the bar no lower (`pipeline/quality.js`). */
const CLOSED_DAYS_READ = 60;

/**
 * How many days the editor closed for quality since the newest published
 * article, by publication date: what brings the bar down
 * (`pipeline/quality.js` `loweredBar`). Every closed day after it counts,
 * whatever the days between held. A deleted article is not the newest
 * published one, as it does not count towards the average either; with none
 * published, every closed day counts. Both reads need no composite index.
 *
 * @returns {Promise<number>}
 */
async function closedDaysSinceLastArticle() {
    const newest = await collection()
        .where('status', '==', STATUS.PUBLISHED)
        .orderBy('publicationDate', 'desc')
        .select('publicationDate')
        .limit(1)
        .get();
    const since = newest.empty ? '' : String((newest.docs[0].data() || {}).publicationDate || '');

    const closed = await db.collection(DAYS_COLLECTION)
        .where('publicationDate', '>', since)
        .orderBy('publicationDate', 'desc')
        .limit(CLOSED_DAYS_READ)
        .get();

    return closed.docs.filter((doc) => {
        const data = doc.data() || {};
        return data.closed === true && data.reason === 'quality';
    }).length;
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
    SETTINGS_COLLECTION,
    EDITOR_LESSONS_DOC,
    DAYS_COLLECTION,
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
    featureCoverage,
    latestPosts,
    recentImages,
    recentScoredPosts,
    readEditorLessons,
    mergeEditorLessons,
    closeDay,
    dayIsClosed,
    closedDaysSinceLastArticle,
    listPublishedSlugs,
    toPublicPost,
};
