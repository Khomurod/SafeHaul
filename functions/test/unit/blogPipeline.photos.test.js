/**
 * Blog pipeline: step 11, the article's photo.
 *
 * What a run stores and records when the photo check chose a photo, when none
 * fitted, and when the check could not run; which searches it makes; and that a
 * recent article's photo, a deleted one's included, is not offered again.
 *
 * The mocks and fixtures live in `./blogPipeline.support`; the `jest.mock`
 * calls stay here because Jest hoists them per file and they cannot register
 * from a helper. The photo check is mocked at its task boundary, as the writing
 * tasks are, and the photo library is a stand-in fetch: no test here contacts a
 * feed, an AI provider or an image provider. No `*Once` value is queued, so the
 * support module's `clearAllMocks` reset holds.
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

const { publishDueSlots } = require('../../blog/scheduler');
const { isLicenceComplete } = require('../../blog/media/imageProviders');
const store = require('../../blog/store');
const {
    NEWS_ITEM, draftArticle, mockGenerateArticle, mockLedger, mockPosts, researchFetch, resetBlogState,
} = require('./blogPipeline.support');

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const PEXELS_KEY = new Map([['pexels', { apiKey: 'pexels-key' }]]);
// 07:30 in Chicago on Monday 2026-08-03: the day's first run, for industry news.
const RUN_AT = Date.parse('2026-08-03T12:30:00Z');
const SLOT = '2026-08-03_industry-news';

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

/** The research feeds, plus a Pexels that answers every search with `ids`. */
function feedsAndPhotos(ids = [11, 12]) {
    const research = researchFetch();
    const pexelsSearches = [];
    const fetchImpl = async (url, init) => {
        const parsed = new URL(url);
        if (parsed.hostname === 'api.pexels.com') {
            pexelsSearches.push(parsed.searchParams.get('query'));
            return new Response(JSON.stringify({ photos: ids.map(pexelsPhoto) }), { headers: { 'content-type': 'application/json' } });
        }
        if (parsed.hostname === 'images.pexels.com') return new Response(JPEG, { headers: { 'content-type': 'image/jpeg' } });
        return research(url, init);
    };
    return { fetchImpl, pexelsSearches };
}

/** A photo check that takes the first photo it is shown, at `score`. */
function checkScoring(score, extra = {}) {
    return async ({ photos }) => ({
        choice: {
            photoId: score >= 7 ? photos[0].id : null,
            score,
            reason: `${photos[0].caption} scores ${score}.`,
            altText: score >= 7 ? 'A semi truck parked at a roadside inspection site.' : '',
            fits: score >= 7,
        },
        transactionId: 'txn-photo-1',
        providerId: 'gemini',
        model: 'vision-model',
        ...extra,
    });
}

beforeEach(() => {
    resetBlogState();
    mockChooseArticlePhoto.mockReset();
    mockChooseArticlePhoto.mockImplementation(checkScoring(8));
    mockGenerateArticle.mockResolvedValue({
        article: draftArticle({ imageQueries: ['US semi truck roadside inspection', 'American truck driver logbook'] }),
        providerId: 'groq',
        transactionId: 'txn-generate-1',
        model: 'text-model',
        fallbackCount: 0,
    });
});

const run = (fetchImpl, mediaCredentials = PEXELS_KEY) => publishDueSlots({ now: RUN_AT, fetchImpl, mediaCredentials });
const publishedRow = () => mockLedger.find((row) => row.outcome === 'published');

describe('the photo a run publishes', () => {
    it('is the one the check chose, with its credit, score and alt text, and the run is filed under publication', async () => {
        const { fetchImpl } = feedsAndPhotos();

        await run(fetchImpl);

        const { image } = mockPosts.get(SLOT);
        expect(image).toMatchObject({
            provider: 'pexels',
            photoId: '11',
            sourceUrl: 'https://www.pexels.com/photo/truck-11/',
            imageUrl: 'https://images.pexels.com/photos/11/pexels-photo-11.jpeg?h=650&w=940',
            creator: 'Dana Driver',
            creatorUrl: 'https://www.pexels.com/@dana',
            providerName: 'Pexels',
            providerUrl: 'https://www.pexels.com',
            altText: 'A semi truck parked at a roadside inspection site.',
            selection: { chosen: true, score: 8, reason: 'pexels 11 scores 8.', transactionIds: ['txn-photo-1'] },
        });
        expect(isLicenceComplete(image)).toBe(true);
        expect(publishedRow()).toMatchObject({ stage: 'publication', detail: null });
    });

    it("is searched for with the draft's own searches, and the check is told what the article is", async () => {
        const { fetchImpl, pexelsSearches } = feedsAndPhotos();

        await run(fetchImpl);

        expect(pexelsSearches).toEqual(['US semi truck roadside inspection', 'American truck driver logbook', 'semi truck highway']);
        const [{ article, photos }] = mockChooseArticlePhoto.mock.calls[0];
        const post = mockPosts.get(SLOT);
        expect(article).toEqual({
            title: post.title,
            excerpt: post.excerpt,
            theme: 'Industry news and regulation',
            // The lead sentence, then the sources the article was written from.
            keyFacts: [
                expect.stringMatching(/^Carriers need to understand the practical effect of this change[^.]*\.$/),
                ...post.sources.map((source) => source.title),
            ],
        });
        expect(article.keyFacts).toContain(NEWS_ITEM.title);
        expect(photos.map((photo) => photo.caption)).toEqual(['pexels 11', 'pexels 12']);
        expect(photos[0].dataUrl).toBe(`data:image/jpeg;base64,${JPEG.toString('base64')}`);
    });

    it("falls back to an older draft's single search", async () => {
        mockGenerateArticle.mockResolvedValue({
            article: draftArticle(), providerId: 'groq', transactionId: 'txn-generate-1', model: 'm', fallbackCount: 0,
        });
        const { fetchImpl, pexelsSearches } = feedsAndPhotos();

        await run(fetchImpl);

        expect(pexelsSearches).toEqual(['semi truck highway']);
        expect(mockPosts.get(SLOT).image.photoId).toBe('11');
    });

    it("is never a photo a recent article uses, a deleted article's included", async () => {
        mockPosts.set('2026-08-01_recruitment', {
            title: 'Driver Referral Bonuses Return as Carriers Compete for Experienced Drivers',
            normalizedTitle: 'driver referral bonuses return as carriers compete for experienced drivers',
            theme: 'recruitment',
            status: 'deleted',
            publicationDate: '2026-08-01',
            sources: [],
            topicTokens: ['referral', 'bonuses', 'carriers'],
            image: { provider: 'pexels', photoId: '11', sourceUrl: 'https://www.pexels.com/photo/truck-11/' },
        });
        const { fetchImpl } = feedsAndPhotos();

        await run(fetchImpl);

        const [{ photos }] = mockChooseArticlePhoto.mock.calls[0];
        expect(photos.map((photo) => photo.caption)).toEqual(['pexels 12']);
        expect(mockPosts.get(SLOT).image.photoId).toBe('12');
    });
});

describe('the last 30 articles', () => {
    it('are read before any paid AI request, so a failed read costs no written article', async () => {
        const read = jest.spyOn(store, 'recentImages').mockImplementation(async () => {
            throw new Error('Firestore unavailable');
        });
        try {
            const { fetchImpl } = feedsAndPhotos();
            // Not caught here: `publishDueSlots` records a slot that failed
            // itself, so a rejection would be a fault of its own.
            await run(fetchImpl);
            expect(read).toHaveBeenCalled();
            expect(mockGenerateArticle).not.toHaveBeenCalled();
            expect(mockChooseArticlePhoto).not.toHaveBeenCalled();
            expect(mockLedger.map((row) => row.outcome)).toEqual(['failed_generation']);
        } finally {
            read.mockRestore();
        }
    });

    it('are counted in articles, not days, so an older one inside them still keeps its photo', async () => {
        // Three months before the run: outside the 60-day window the text
        // checks read, still among the last 30 articles.
        mockPosts.set('2026-05-01_recruitment', {
            title: 'Regional Fleets Raise Driver Pay to Hold On to Experienced Drivers',
            normalizedTitle: 'regional fleets raise driver pay to hold on to experienced drivers',
            theme: 'recruitment',
            status: 'published',
            publicationDate: '2026-05-01',
            sources: [],
            topicTokens: ['regional', 'pay', 'drivers'],
            image: { provider: 'pexels', photoId: '11', sourceUrl: 'https://www.pexels.com/photo/truck-11/' },
        });
        const { fetchImpl } = feedsAndPhotos();

        await run(fetchImpl);

        const [{ photos }] = mockChooseArticlePhoto.mock.calls[0];
        expect(photos.map((photo) => photo.caption)).toEqual(['pexels 12']);
    });

    it('are read newest first, at most as many as asked, deleted ones included', async () => {
        const post = (date, status, photoId) => [`${date}_recruitment`, {
            status, publicationDate: date, image: { provider: 'pexels', photoId },
        }];
        for (const [id, data] of [post('2026-07-01', 'published', 'a'), post('2026-07-03', 'deleted', 'b'), post('2026-07-02', 'published', 'c')]) {
            mockPosts.set(id, data);
        }

        const images = await store.recentImages({ limit: 2 });

        expect(images.map((image) => image.photoId)).toEqual(['b', 'c']);
    });
});

describe('when no photo fits', () => {
    it('publishes the article with the illustration, and the run says why under the image stage', async () => {
        mockChooseArticlePhoto.mockImplementation(checkScoring(5));
        const { fetchImpl } = feedsAndPhotos();

        await run(fetchImpl);

        const { image } = mockPosts.get(SLOT);
        expect(image).toMatchObject({
            provider: 'safehaul-local',
            imageUrl: '/assets/images/news-fallback.svg',
            altText: 'SafeHaul News and Insights',
            selection: { chosen: false, score: 5 },
        });
        expect(isLicenceComplete(image)).toBe(true);
        expect(publishedRow()).toMatchObject({
            outcome: 'published',
            stage: 'image',
            detail: 'Photo: no photo scored 7 or more (best 5/10: pexels 11 scores 5.). The SafeHaul illustration was used.',
        });
    });

    it('does the same when the check cannot run, rather than use a photo nobody looked at', async () => {
        mockChooseArticlePhoto.mockImplementation(async () => {
            throw Object.assign(new Error('Every provider failed.'), { category: 'all_providers_failed' });
        });
        const { fetchImpl } = feedsAndPhotos();

        await run(fetchImpl);

        expect(mockPosts.get(SLOT).image.provider).toBe('safehaul-local');
        expect(publishedRow()).toMatchObject({
            stage: 'image',
            detail: 'Photo: the photo check could not run (all_providers_failed). The SafeHaul illustration was used.',
        });
    });
});
