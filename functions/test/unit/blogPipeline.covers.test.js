/**
 * Blog: the drawn covers of articles about SafeHaul, served and used.
 *
 * The blog function serves each cover at `/news/covers/<id>.png` and nothing
 * else under that path; an article about SafeHaul gets its capability's cover
 * with no photo search and no photo check, while the other themes keep theirs;
 * and the page, the social cards and JSON-LD each name the image the way their
 * reader needs it. `blogProductCovers.test.js` holds the descriptor and files.
 *
 * The mocks and fixtures live in `./blogPipeline.support`; the `jest.mock`
 * calls stay here because Jest hoists them per file and they cannot register
 * from a helper. The photo check is mocked at its task boundary and the photo
 * library is a stand-in fetch: no test here contacts a feed, an AI provider or
 * an image provider. No `*Once` value is queued, so the support module's
 * `clearAllMocks` reset holds.
 */

jest.mock('firebase-functions/v2/https', () => require('./blogPipeline.support').httpsMock());
jest.mock('firebase-functions/v2/scheduler', () => require('./blogPipeline.support').schedulerMock());
jest.mock('../../firebaseAdmin', () => require('./blogPipeline.support').firebaseAdminMock());
jest.mock('../../shared/rateLimiter', () => require('./blogPipeline.support').rateLimiterMock());
jest.mock('../../ai/tasks/articleGeneration', () => require('./blogPipeline.support').articleGenerationMock());
jest.mock('../../ai/tasks/articleEditorReview', () => require('./blogPipeline.support').articleEditorReviewMock());
jest.mock('../../blog/media/credentials', () => require('./blogPipeline.support').mediaCredentialsMock());

const mockChooseArticlePhoto = jest.fn();
jest.mock('../../ai/tasks/articleImageSelection', () => ({
    ...jest.requireActual('../../ai/tasks/articleImageSelection'),
    chooseArticlePhoto: (...args) => mockChooseArticlePhoto(...args),
}));

const fs = require('fs');
const path = require('path');
const publicApi = require('../../blog/publicApi');
const { publishDueSlots } = require('../../blog/scheduler');
const generate = require('../../blog/pipeline/generate');
const themes = require('../../blog/pipeline/themes');
const store = require('../../blog/store');
const knowledge = require('../../ai/knowledge/safehaulCapabilities');
const { FALLBACK_IMAGE } = require('../../blog/media/imageProviders');
const { PRODUCT_COVERS } = require('../../blog/media/productCovers');
const {
    draftArticle, mockGenerateArticle, mockLedger, mockPosts, researchFetch, resetBlogState,
} = require('./blogPipeline.support');

const COVER_DIR = path.join(__dirname, '../../blog/media/covers');
const COVER_IDS = Object.keys(PRODUCT_COVERS);
const writable = knowledge.availableFeatures().map((feature) => feature.id);
const notWritable = knowledge.FEATURES
    .filter((feature) => feature.status === knowledge.STATUS.PLANNED || feature.status === knowledge.STATUS.RETIRED)
    .map((feature) => feature.id);

// Keys for both keyed libraries, so a photo search, had one run, would have
// somewhere to go; Openverse needs none.
const LIBRARY_KEYS = new Map([['pexels', { apiKey: 'pexels-key' }], ['unsplash', { apiKey: 'unsplash-key' }]]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);

/** The research feeds and a Pexels that has two photos, with every host asked noted. */
function feedsAndLibraries() {
    const research = researchFetch();
    const hosts = [];
    const fetchImpl = async (url, init) => {
        const { hostname } = new URL(url);
        hosts.push(hostname);
        if (hostname === 'api.pexels.com') {
            const photos = [11, 12].map((id) => ({
                id,
                url: `https://www.pexels.com/photo/truck-${id}/`,
                photographer: 'Dana Driver',
                photographer_url: 'https://www.pexels.com/@dana',
                alt: `pexels ${id}`,
                src: {
                    medium: `https://images.pexels.com/photos/${id}/pexels-photo-${id}.jpeg?h=350`,
                    large: `https://images.pexels.com/photos/${id}/pexels-photo-${id}.jpeg?h=650&w=940`,
                },
            }));
            return new Response(JSON.stringify({ photos }), { headers: { 'content-type': 'application/json' } });
        }
        if (hostname === 'images.pexels.com') return new Response(JPEG, { headers: { 'content-type': 'image/jpeg' } });
        if (hostname.endsWith('unsplash.com') || hostname.endsWith('openverse.org')) return new Response('', { status: 503 });
        return research(url, init);
    };
    return { fetchImpl, hosts };
}

beforeEach(() => {
    resetBlogState();
    mockChooseArticlePhoto.mockReset();
    // A check that takes the first photo it is shown.
    mockChooseArticlePhoto.mockImplementation(async ({ photos }) => ({
        choice: { photoId: photos[0].id, score: 8, reason: 'Fits.', altText: 'A semi truck at an inspection site.', fits: true },
        transactionId: 'txn-photo-1',
        providerId: 'gemini',
        model: 'vision-model',
    }));
});

function fakeRes() {
    return {
        headers: {},
        statusCode: null,
        body: null,
        set(key, value) { this.headers[key] = value; return this; },
        status(code) { this.statusCode = code; return this; },
        send(body) { this.body = body; return this; },
        json(body) { this.body = body; return this; },
    };
}

const request = async (urlPath, method = 'GET') => {
    const res = fakeRes();
    await publicApi.__test.handlePublicBlogRequest({ method, path: urlPath, query: {} }, res);
    return res;
};

describe('the cover route', () => {
    it.each(COVER_IDS)('serves %s.png: the bundled PNG, kept a day in browsers and a week at the CDN, never sniffed', async (id) => {
        const res = await request(`/news/covers/${id}.png`);

        expect(res.statusCode).toBe(200);
        expect(res.headers).toMatchObject({
            'Content-Type': 'image/png',
            'Cache-Control': 'public, max-age=86400, s-maxage=604800',
            'X-Content-Type-Options': 'nosniff',
        });
        expect(Buffer.isBuffer(res.body)).toBe(true);
        expect(res.body.equals(fs.readFileSync(path.join(COVER_DIR, `${id}.png`)))).toBe(true);
    });

    it('answers HEAD as it answers GET; Express leaves the body off a HEAD response', async () => {
        const get = await request('/news/covers/overview.png');
        const head = await request('/news/covers/overview.png', 'HEAD');

        expect(head.statusCode).toBe(200);
        expect(head.headers).toEqual(get.headers);
    });

    it('refuses any other method, as every public path does', async () => {
        const res = await request('/news/covers/overview.png', 'POST');

        expect(res.statusCode).toBe(405);
        expect(res.headers.Allow).toBe('GET, HEAD');
    });

    // Each of these was a 404 before the route existed, and still is: only an
    // id the descriptor names, exactly, reaches a file.
    const REFUSED = [
        '/news/covers/no-such-feature.png',
        ...notWritable.map((id) => `/news/covers/${id}.png`),
        '/news/covers/Overview.png',
        '/news/covers/overview.PNG',
        '/news/covers/overview.svg',
        '/news/covers/overview',
        '/news/covers/overview.png.png',
        '/news/covers/overview.png/',
        '/news/covers/',
        '/news/covers//overview.png',
        '/news//covers/overview.png',
        '/covers/overview.png',
        '/news/covers/constructor.png',
        '/news/covers/__proto__.png',
        '/news/covers/hasOwnProperty.png',
        '/news/covers/../media/productCovers.js',
        '/news/covers/../covers/overview.png',
        '/news/covers/..%2F..%2Fpackage.json',
        '/news/covers/..%2Fcovers%2Foverview.png',
        '/news/covers/%2e%2e%2foverview.png',
        '/news/covers%2Foverview.png',
        '/news/covers/overview%2Epng',
        '/news/covers/%6Fverview.png',
        '/news/covers/overview.png%00',
        '/news/covers/overview%00.png',
    ];

    it.each(REFUSED)('answers %s with the same 404 as a page that does not exist', async (urlPath) => {
        const unknown = await request('/news/no-such/page');
        const res = await request(urlPath);

        expect(unknown.statusCode).toBe(404);
        expect(res.statusCode).toBe(404);
        expect(res.headers).toEqual(unknown.headers);
        expect(res.headers['Content-Type']).toBe('text/html; charset=utf-8');
        expect(res.body).toBe(unknown.body);
    });
});

/**
 * The author as a stand-in that heads each article after the capability it
 * was given, so successive articles about SafeHaul are not one repeated title
 * nor one repeated pattern (`blog/pipeline/standards.js`).
 */
function headlinesByCapability() {
    mockGenerateArticle.mockImplementation(async ({ topic }) => {
        const name = (/"([^"]+)"/.exec(topic.title) || [])[1] || 'SafeHaul';
        return {
            article: draftArticle({ title: `How ${name} Works` }),
            providerId: 'groq', model: 'm', fallbackCount: 0, transactionId: 'txn-generate-1',
        };
    });
}

describe('the image of an article about SafeHaul', () => {
    // 09:30 in Chicago on Monday 2026-08-03, when the day passes to the SafeHaul theme.
    const EDUCATION_RUN = Date.parse('2026-08-03T14:30:00Z');
    const EDUCATION_SLOT = '2026-08-03_safehaul-education';

    it('is the drawing of its capability, with no photo search, no photo check and nothing to note', async () => {
        const { fetchImpl, hosts } = feedsAndLibraries();

        const summary = await publishDueSlots({ now: EDUCATION_RUN, fetchImpl, mediaCredentials: LIBRARY_KEYS });

        expect(summary.results.map((entry) => [entry.slot.themeId, entry.outcome])).toEqual([['safehaul-education', 'published']]);
        const post = mockPosts.get(EDUCATION_SLOT);
        const topic = mockGenerateArticle.mock.calls[0][0].topic.title;
        const feature = knowledge.availableFeatures().find((each) => topic === `The SafeHaul capability "${each.name}"`);
        expect(feature).toBeDefined();
        expect(post.featureId).toBe(feature.id);
        expect(post.image).toEqual(PRODUCT_COVERS[feature.id]);
        expect(post.image.imageUrl).toBe(`/news/covers/${feature.id}.png`);
        // The theme needs no source, so the run asks no host anything.
        expect(hosts).toEqual([]);
        expect(mockChooseArticlePhoto).not.toHaveBeenCalled();
        expect(mockLedger.find((row) => row.outcome === 'published')).toMatchObject({
            themeId: 'safehaul-education',
            stage: 'publication',
            detail: null,
        });
    });

    it('publishes even when the photo history cannot be read, which it does not need', async () => {
        const read = jest.spyOn(store, 'recentImages').mockImplementation(async () => {
            throw new Error('Firestore unavailable');
        });
        try {
            const { fetchImpl } = feedsAndLibraries();

            const summary = await publishDueSlots({ now: EDUCATION_RUN, fetchImpl, mediaCredentials: LIBRARY_KEYS });

            expect(summary.results.map((entry) => [entry.slot.themeId, entry.outcome])).toEqual([['safehaul-education', 'published']]);
            expect(read).not.toHaveBeenCalled();
            expect(mockPosts.get(EDUCATION_SLOT).image.imageUrl).toMatch(/^\/news\/covers\/[a-z-]+\.png$/);
        } finally {
            read.mockRestore();
        }
    });

    it('is each capability\'s own, one each time the theme comes round', async () => {
        const { fetchImpl, hosts } = feedsAndLibraries();
        headlinesByCapability();
        const ownDays = [];
        for (let ms = Date.parse('2026-08-01T00:00:00Z'); ownDays.length < writable.length; ms += 86400000) {
            const date = new Date(ms).toISOString().slice(0, 10);
            if (themes.themesInOrderFor(date)[0]?.id === 'safehaul-education') ownDays.push(date);
        }

        const covered = [];
        for (const date of ownDays) {
            // The blog keeps every earlier article: each is what tells the
            // next turn which capabilities are covered.
            const key = themes.slotKey(date, 'safehaul-education');
            const result = await generate.runSlot(
                { themeId: 'safehaul-education', publicationDate: date, key, slotIndex: 2 },
                { store, fetchImpl, mediaCredentials: LIBRARY_KEYS, now: Date.parse(`${date}T13:00:00Z`) },
            );
            expect(result.outcome).toBe(generate.OUTCOME.PUBLISHED);
            const { featureId, image } = mockPosts.get(key);
            covered.push(featureId);
            expect(image).toEqual(PRODUCT_COVERS[featureId]);
        }

        expect(covered.sort()).toEqual([...writable].sort());
        expect(hosts).toEqual([]);
        expect(mockChooseArticlePhoto).not.toHaveBeenCalled();
    });

    it('leaves the other themes to the photo search and the photo check, as before', async () => {
        const { fetchImpl, hosts } = feedsAndLibraries();

        await publishDueSlots({ now: Date.parse('2026-08-03T12:30:00Z'), fetchImpl, mediaCredentials: LIBRARY_KEYS });

        const post = mockPosts.get('2026-08-03_industry-news');
        expect(post.image).toMatchObject({ provider: 'pexels', photoId: '11' });
        expect(post).not.toHaveProperty('featureId');
        expect(hosts).toContain('api.pexels.com');
        expect(mockChooseArticlePhoto).toHaveBeenCalledTimes(1);
    });
});

describe('how a page names its image', () => {
    const COVER = PRODUCT_COVERS['document-management'];
    const POST = {
        title: 'Document management: what it does and where it stops',
        slug: 'document-management-what-it-does-and-where-it-stops',
        excerpt: 'How SafeHaul keeps a driver qualification file, and what it leaves to you.',
        theme: 'safehaul-education',
        featureId: 'document-management',
        status: 'published',
        publicationDate: '2026-08-03',
        contentBlocks: [{ type: 'paragraph', text: 'SafeHaul stores and organises documents.' }],
        image: COVER,
        sources: [],
        seo: { metaDescription: 'How SafeHaul keeps a driver qualification file.' },
    };
    const PHOTO = {
        provider: 'pexels',
        imageUrl: 'https://images.pexels.com/photos/1/truck.jpg?h=650&w=940',
        sourceUrl: 'https://www.pexels.com/photo/1/',
        creator: 'Jane Photographer',
        licenceName: 'Pexels License',
        licenceUrl: 'https://www.pexels.com/license/',
        attributionText: 'Photo by Jane Photographer on Pexels',
        altText: 'A semi truck on a highway',
    };

    const show = async (image) => {
        mockPosts.set('2026-08-03_safehaul-education', { ...POST, image });
        const res = await request(`/news/${POST.slug}`);
        expect(res.statusCode).toBe(200);
        const jsonLd = JSON.parse(res.body.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)[1]);
        return { body: res.body, jsonLd };
    };

    it('shows a cover at its own size, and gives crawlers its whole address', async () => {
        const { body, jsonLd } = await show(COVER);

        // The article's first picture, so it loads at once rather than lazily.
        expect(body).toContain('<img src="/news/covers/document-management.png" alt="'
            + `${COVER.altText.replace(/'/g, '&#39;')}" width="1600" height="1000" loading="eager" fetchpriority="high" decoding="async">`);
        expect(body).toContain('<meta property="og:image" content="https://safehaul.io/news/covers/document-management.png">');
        expect(body).toContain('<meta name="twitter:image" content="https://safehaul.io/news/covers/document-management.png">');
        expect(body).toContain('<meta name="twitter:card" content="summary_large_image">');
        expect(jsonLd.image).toEqual(['https://safehaul.io/news/covers/document-management.png']);
    });

    it('gives the illustration its whole address too, at the usual 1200 x 630', async () => {
        const { body, jsonLd } = await show(FALLBACK_IMAGE);

        expect(body).toContain('<img src="/assets/images/news-fallback.svg" alt="SafeHaul News and Insights" width="1200" height="630" loading="eager"');
        expect(body).toContain('<meta property="og:image" content="https://safehaul.io/assets/images/news-fallback.svg">');
        expect(jsonLd.image).toEqual(['https://safehaul.io/assets/images/news-fallback.svg']);
    });

    it('keeps a photo\'s own address, at the usual 1200 x 630', async () => {
        const { body, jsonLd } = await show(PHOTO);

        expect(body).toContain('width="1200" height="630"');
        expect(body).toContain('<meta property="og:image" content="https://images.pexels.com/photos/1/truck.jpg?h=650&amp;w=940">');
        expect(jsonLd.image).toEqual(['https://images.pexels.com/photos/1/truck.jpg?h=650&w=940']);
    });

    it.each([
        ['a script address', 'javascript:alert(1)'],
        ['another site, written as a path', '//evil.example/cover.png'],
        ['a path with markup in it', '/news/covers/x.png"><script>'],
    ])('names no image at all for %s', async (_label, imageUrl) => {
        const { body, jsonLd } = await show({ ...COVER, imageUrl });

        expect(body).not.toContain('og:image');
        expect(body).not.toContain('twitter:image');
        expect(body).not.toContain('<figure');
        expect(body).toContain('<meta name="twitter:card" content="summary">');
        expect(jsonLd.image).toBeUndefined();
    });

    it.each([
        ['text', '1600'],
        ['zero', 0],
        ['a fraction', 1600.5],
        ['too large', 100000],
    ])('takes no size from a record whose width is %s', async (_label, width) => {
        const { body } = await show({ ...COVER, width });

        expect(body).toContain('<img src="/news/covers/document-management.png"');
        expect(body).toContain('width="1200" height="630"');
        expect(body).not.toContain('height="1000"');
    });

    it('gives a cover its own size on the index too, and a photo the usual one', async () => {
        // The cover's article is the newer, so it leads the index and its
        // picture loads at once; the card's waits. A card's picture is its
        // title's illustration, so it carries no alt text of its own.
        mockPosts.set('2026-08-03_safehaul-education', POST);
        mockPosts.set('2026-08-02_industry-news', {
            title: 'FMCSA Updates Hours-of-Service Documentation Requirements',
            slug: 'fmcsa-updates-hours-of-service-documentation',
            excerpt: 'What changed and what fleets should do next.',
            theme: 'industry-news',
            status: 'published',
            publicationDate: '2026-08-02',
            image: PHOTO,
        });

        const res = await request('/news');

        expect(res.statusCode).toBe(200);
        expect(res.body).toMatch(/<img src="\/news\/covers\/document-management\.png" alt="" width="1600" height="1000" loading="eager"/);
        expect(res.body).toContain('<img src="https://images.pexels.com/photos/1/truck.jpg?h=650&amp;w=940" alt="" width="1200" height="630" loading="lazy"');
    });

    it('leaves the landing page\'s cards the path as stored', async () => {
        mockPosts.set('2026-08-03_safehaul-education', POST);

        const res = await request('/api/news/latest');

        expect(res.body.posts[0].image.url).toBe('/news/covers/document-management.png');
        expect(JSON.stringify(res.body)).not.toContain('featureId');
    });
});
