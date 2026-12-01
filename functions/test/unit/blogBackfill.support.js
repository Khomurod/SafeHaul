/**
 * Shared doubles for the suites of the job that replaces older articles'
 * pictures (`blog/backfill/`, `blog/imageBackfill.js`).
 *
 * - Firestore is the in-memory one the data-cleanup suites use
 *   (`./dataCleanup.support.js`): `select`, transactions, `update` with dotted
 *   paths, and the audit trail kept apart from the articles. Each suite
 *   registers `jest.mock('../../firebaseAdmin', …)` itself, because
 *   `jest.mock` is hoisted per file.
 * - The photo libraries are `photoWeb`, answering each search by its query and
 *   every small copy with the same few JPEG bytes, with a status per library
 *   when a suite wants one to refuse.
 * - The AI router is `aiStandIn`: it writes each article's searches from a
 *   table, picks a capability from a table, and scores each photo by its
 *   caption ("pexels 11"), as the photo-check suites do.
 *
 * No double contacts a library, an AI provider or Firebase. Every article,
 * photo and name below is made up.
 */

const { FALLBACK_IMAGE } = require('../../blog/media/imageProviders');
const { MIN_FIT_SCORE } = require('../../ai/tasks/articleImageSelection');

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
const NOW = Date.parse('2026-12-01T13:00:00Z');
const KEYS = new Map([['pexels', { apiKey: 'pexels-key' }], ['unsplash', { accessKey: 'unsplash-key' }]]);

/** An old article's photo: the first Flickr result, unseen. */
function flickrImage(id, title = 'Fire truck') {
    return {
        provider: 'openverse',
        photoId: null,
        hosted: false,
        sourceUrl: `https://www.flickr.com/photos/someone/${id}`,
        imageUrl: `https://live.staticflickr.com/65535/${id}.jpg`,
        creator: 'someone',
        licenceName: 'CC BY 2.0',
        licenceUrl: 'https://creativecommons.org/licenses/by/2.0/',
        attributionText: `"${title}" by someone, licensed CC BY 2.0`,
        altText: title,
        retrievedAt: '2026-08-02T12:00:00.000Z',
    };
}

/** A Pexels photo record as a library search returns it, already stored by an article. */
function pexelsImage(id) {
    return {
        provider: 'pexels',
        photoId: String(id),
        hosted: false,
        sourceUrl: `https://www.pexels.com/photo/truck-${id}/`,
        imageUrl: `https://images.pexels.com/photos/${id}/pexels-photo-${id}.jpeg?h=650&w=940`,
        creator: 'Dana Driver',
        licenceName: 'Pexels License',
        licenceUrl: 'https://www.pexels.com/license/',
        attributionText: 'Photo by Dana Driver on Pexels',
        altText: 'A truck',
    };
}

/**
 * A stored article. `image` defaults to an old Flickr photo; pass `image` to
 * change it, `extra` for any other field.
 */
function article(id, { title, excerpt, theme, image, extra = {} } = {}) {
    const [publicationDate, themeId] = id.split('_');
    const shown = image === undefined ? flickrImage(id) : image;
    return {
        id,
        title: title || `Article of ${publicationDate}`,
        slug: `article-${publicationDate}`,
        excerpt: excerpt || 'What changed for carriers this week, and what to do about it.',
        theme: theme || themeId,
        publicationDate,
        status: 'published',
        contentBlocks: [
            { type: 'paragraph', text: `The opening sentence of ${id}. A second sentence.` },
            { type: 'heading', level: 2, text: 'What changed' },
            { type: 'paragraph', text: 'More text.' },
        ],
        sources: themeId === 'safehaul-education' ? [] : [{ title: `Source for ${id}`, url: `https://example.test/${id}` }],
        image: shown,
        seo: {
            canonicalUrl: `https://safehaul.io/news/article-${publicationDate}`,
            metaDescription: 'A description.',
            openGraph: { title: 'T', description: 'D', image: shown?.imageUrl || null, url: 'u', type: 'article' },
            twitter: { card: 'summary_large_image', title: 'T', description: 'D', image: shown?.imageUrl || null },
        },
        ...extra,
    };
}

/** The illustration as the photo picker stores it: with its verdict. */
function pickedIllustration() {
    return { ...FALLBACK_IMAGE, retrievedAt: '2026-11-20T12:00:00.000Z', selection: { chosen: false, score: 4, reason: 'none fit', transactionIds: [] } };
}

/** Seeds the in-memory Firestore with articles, keyed by their id. */
function seed(world, posts) {
    world.reset({ firestore: Object.fromEntries(posts.map((post) => [`blog_posts/${post.id}`, post])) });
}

const json = (body, status = 200) => new Response(JSON.stringify(body), {
    status, headers: { 'content-type': 'application/json' },
});

const pexelsPhoto = (id) => ({
    id,
    url: `https://www.pexels.com/photo/truck-${id}/`,
    photographer: 'Dana Driver',
    photographer_url: 'https://www.pexels.com/@dana',
    alt: `pexels ${id}`,
    src: {
        medium: `https://images.pexels.com/photos/${id}/pexels-photo-${id}.jpeg?h=350`,
        large: `https://images.pexels.com/photos/${id}/pexels-photo-${id}.jpeg?h=650&w=940`,
    },
});

const unsplashPhoto = (id) => ({
    id,
    alt_description: `unsplash ${id}`,
    user: { name: 'Sam Lens', links: { html: 'https://unsplash.com/@samlens' } },
    urls: {
        regular: `https://images.unsplash.com/photo-${id}?fm=jpg&w=1080`,
        small: `https://images.unsplash.com/photo-${id}?fm=jpg&w=400`,
    },
    links: {
        html: `https://unsplash.com/photos/${id}`,
        download_location: `https://api.unsplash.com/photos/${id}/download?ixid=x`,
    },
});

const openverseItem = (id) => ({
    id,
    title: `openverse ${id}`,
    url: `https://live.staticflickr.com/65535/${id}.jpg`,
    foreign_landing_url: `https://www.flickr.com/photos/someone/${id}`,
    thumbnail: `https://api.openverse.org/v1/images/${id}/thumb/`,
    creator: 'someone',
    license: 'by',
    license_url: 'https://creativecommons.org/licenses/by/2.0/',
    license_version: '2.0',
});

/**
 * The photo libraries: `{ pexels: { query: [ids] }, unsplash: …, openverse: … }`,
 * a query not listed answering with `fallback` (no results by default).
 * `status: { unsplash: 429 }` makes a library answer that status to every
 * request.
 */
function photoWeb({ pexels = {}, unsplash = {}, openverse = {}, fallback = {}, status = {} } = {}) {
    const calls = [];
    const listFor = (table, library, query) => table[query] || fallback[library] || [];
    const fetchImpl = async (url) => {
        const parsed = new URL(url);
        const host = parsed.hostname;
        calls.push({ url: String(url), host, path: parsed.pathname });
        const library = { 'api.pexels.com': 'pexels', 'api.unsplash.com': 'unsplash', 'api.openverse.org': 'openverse' }[host];
        if (library && status[library]) return json({ error: 'refused' }, status[library]);
        const query = parsed.searchParams.get('query') || parsed.searchParams.get('q');
        if (host === 'api.pexels.com') return json({ photos: listFor(pexels, 'pexels', query).map(pexelsPhoto) });
        if (host === 'api.unsplash.com' && parsed.pathname === '/search/photos') {
            return json({ results: listFor(unsplash, 'unsplash', query).map(unsplashPhoto) });
        }
        if (host === 'api.unsplash.com' && parsed.pathname.endsWith('/download')) return json({ url: 'x' });
        if (host === 'api.openverse.org' && parsed.pathname === '/v1/images/') {
            return json({ results: listFor(openverse, 'openverse', query).map(openverseItem) });
        }
        if (['images.pexels.com', 'images.unsplash.com', 'api.openverse.org'].includes(host)) {
            return new Response(JPEG, { headers: { 'content-type': 'image/jpeg' } });
        }
        return new Response('', { status: 404 });
    };
    const searches = (searchHost) => calls.filter((call) => call.host === searchHost
        && ['/v1/search', '/search/photos', '/v1/images/'].includes(call.path));
    return { fetchImpl, calls, searches };
}

/** The photos one photo-check request showed, by id and caption, in order. */
function photosIn(task) {
    return [...task.inputText.matchAll(/- (p\d): the \w+ image\. Caption from the photo library: "([^"]+)"/g)]
        .map(([, id, caption]) => ({ id, caption }));
}

/** The article title a text task was asked about. */
const titleIn = (task) => /Title: (.*)/.exec(task.inputText)?.[1] || '';

/** A failure as the AI router throws it. */
function routerFailure(category = 'all_providers_failed') {
    const error = new Error('No AI service could answer.');
    error.name = 'AiError';
    error.category = category;
    return error;
}

/**
 * The AI router: `searches` by article title (default: the title's first
 * words), `covers` by article title (default: overview), `scores` by photo
 * caption (default 5), and `failing`, the task types that fail.
 */
function aiStandIn({ searches = {}, covers = {}, scores = {}, failing = [] } = {}) {
    let calls = 0;
    return async (task) => {
        calls += 1;
        if (failing.includes(task.taskType)) throw routerFailure();
        const base = { transactionId: `txn-${task.taskType}-${calls}`, providerId: 'gemini', model: 'test-model' };
        if (task.taskType === 'article_image_queries') {
            return { ...base, output: { imageQueries: searches[titleIn(task)] || ['US semi truck on a highway'] } };
        }
        if (task.taskType === 'article_cover_choice') {
            return { ...base, output: { featureId: covers[titleIn(task)] || 'overview' } };
        }
        if (task.taskType === 'article_image_selection') {
            let best = null;
            for (const photo of photosIn(task)) {
                const score = scores[photo.caption] ?? 5;
                if (!best || score > best.score) best = { ...photo, score };
            }
            const fits = best.score >= MIN_FIT_SCORE;
            return {
                ...base,
                output: {
                    candidateId: fits ? best.id : 'none',
                    score: best.score,
                    reason: `${best.caption} scores ${best.score}.`,
                    altText: fits ? `Alt text for ${best.caption} in this article.` : '',
                },
            };
        }
        throw new Error(`Unexpected AI task ${task.taskType}`);
    };
}

module.exports = {
    JPEG,
    NOW,
    KEYS,
    flickrImage,
    pexelsImage,
    article,
    pickedIllustration,
    seed,
    photoWeb,
    photosIn,
    titleIn,
    routerFailure,
    aiStandIn,
};
