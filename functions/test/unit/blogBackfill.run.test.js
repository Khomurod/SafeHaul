/**
 * One round of the picture replacement (`blog/backfill/replaceImages.js`), and
 * the check that counts what is left.
 *
 * What is pinned: older articles only, newest first, deleted ones included; a
 * SafeHaul article's cover and `featureId`; any other article's photo through
 * the same picker, check and bar as a new article, searched with two of the
 * searches an AI wrote for it; no photo any article shows or showed, nor one
 * this round already gave; the old record kept in `previousImages`; the
 * libraries' refusals and hourly budget; the AI's failures; and a round that
 * stops at its share or its time, answering what is left.
 *
 * Firestore is the data-cleanup suites' in-memory double, the libraries a
 * stand-in fetch and the AI router a stand-in: nothing leaves the test.
 */
jest.mock('../../firebaseAdmin', () => require('./dataCleanup.support').world.firebaseAdmin);
const mockRunAiTask = jest.fn();
jest.mock('../../ai/router/router', () => ({ runAiTask: (...args) => mockRunAiTask(...args) }));

const { world, SERVER_TIME } = require('./dataCleanup.support');
const {
    NOW, KEYS, article, flickrImage, pexelsImage, seed, photoWeb, aiStandIn, titleIn,
} = require('./blogBackfill.support');
const {
    MAX_POSTS_PER_RUN, TIME_BUDGET_MS, POST_RESERVE_MS, AI_WAIT_SECONDS, checkOldPictures, replaceOldPictures,
} = require('../../blog/backfill/replaceImages');
const { REPLACE_REASON, scanPosts } = require('../../blog/backfill/selection');
const { REFUSAL_WAIT_SECONDS } = require('../../blog/backfill/libraries');
const { PRODUCT_COVERS } = require('../../blog/media/productCovers');
const { FALLBACK_IMAGE } = require('../../blog/media/imageProviders');

const { db } = world.firebaseAdmin;
const { FieldValue } = world.firebaseAdmin.admin.firestore;
const AT = new Date(NOW).toISOString();
const post = (id) => world.doc(`blog_posts/${id}`);

let web;

/** One round against the stand-ins; `over` replaces any of its inputs. */
function round(over = {}) {
    return replaceOldPictures({
        db, FieldValue, credentials: KEYS, fetchImpl: web.fetchImpl, clock: () => NOW, ...over,
    });
}

/** The articles the search writer was asked about, in order. */
const searchedTitles = () => mockRunAiTask.mock.calls
    .filter(([task]) => task.taskType === 'article_image_queries')
    .map(([task]) => titleIn(task));

const queriesOf = (host) => web.searches(host).map((call) => new URL(call.url).searchParams.get('query') || new URL(call.url).searchParams.get('q'));

beforeEach(() => {
    mockRunAiTask.mockReset();
    mockRunAiTask.mockImplementation(aiStandIn());
    web = photoWeb();
    world.reset();
});

describe('an article of the news and recruiting themes', () => {
    const WEIGH = 'Weigh Station Bypass Rules Change for Interstate Carriers';

    beforeEach(() => {
        seed(world, [article('2026-08-02_industry-news', { title: WEIGH, image: flickrImage('f1', 'Fire truck') })]);
        mockRunAiTask.mockImplementation(aiStandIn({
            searches: { [WEIGH]: ['US truck weigh station', 'American semi truck on a scale', 'third search'] },
            scores: { 'pexels 12': 8 },
        }));
        web = photoWeb({
            pexels: { 'US truck weigh station': [11, 12], 'American semi truck on a scale': [21] },
            unsplash: { 'US truck weigh station': ['u1'] },
        });
    });

    it('gets the photo the check approves, searched with two of the searches the AI wrote from it', async () => {
        const result = await round();

        expect(result).toMatchObject({
            mode: 'run', done: true, remaining: 0,
            replaced: { photos: 1, covers: 0, illustrations: 0 },
            stopped: null, waitSeconds: 0, limited: [], failed: [],
        });
        expect(post('2026-08-02_industry-news').image).toMatchObject({
            provider: 'pexels',
            photoId: '12',
            altText: 'Alt text for pexels 12 in this article.',
            selection: { chosen: true, score: 8, reason: 'pexels 12 scores 8.' },
        });
        // Two searches in each library: the third the AI wrote is not used.
        expect(queriesOf('api.pexels.com')).toEqual(['US truck weigh station', 'American semi truck on a scale']);
        expect(queriesOf('api.unsplash.com')).toEqual(['US truck weigh station', 'American semi truck on a scale']);
    });

    it("asks for its searches from its title, theme, summary and key facts, as a new article's draft writes them", async () => {
        await round();

        const [task] = mockRunAiTask.mock.calls[0];
        expect(task.taskType).toBe('article_image_queries');
        expect(task.inputText).toContain(`Title: ${WEIGH}`);
        expect(task.inputText).toContain('Theme: Industry news and regulation');
        expect(task.inputText).toContain('Summary: What changed for carriers this week');
        expect(task.inputText).toContain('- The opening sentence of 2026-08-02_industry-news.');
        expect(task.inputText).toContain('- Source for 2026-08-02_industry-news');
    });

    it('keeps the old picture on the record, says when and why it changed, and keeps the rest of the article', async () => {
        const before = post('2026-08-02_industry-news');

        await round();

        const after = post('2026-08-02_industry-news');
        expect(after.previousImages).toEqual([{ image: flickrImage('f1', 'Fire truck'), replacedAt: AT, reason: REPLACE_REASON }]);
        expect(after.imageBackfill).toEqual({
            replacedAt: AT,
            reason: REPLACE_REASON,
            outcome: 'photo',
            libraryRequests: { pexels: 2, unsplash: 2, openverse: 0 },
            // Its searches, then the photo check's two requests.
            transactionIds: ['txn-article_image_queries-1', 'txn-article_image_selection-2', 'txn-article_image_selection-3'],
        });
        expect(after.modifiedAt).toBe(SERVER_TIME);
        // The stored social card follows the picture.
        expect(after.seo.openGraph.image).toBe(after.image.imageUrl);
        expect(after.seo.twitter).toMatchObject({ image: after.image.imageUrl, card: 'summary_large_image' });
        for (const field of ['title', 'slug', 'excerpt', 'contentBlocks', 'sources', 'status', 'publicationDate', 'theme']) {
            expect(after[field]).toEqual(before[field]);
        }
        expect(after).not.toHaveProperty('featureId');
    });

    it('counts Unsplash’s download event when its photo is chosen', async () => {
        mockRunAiTask.mockImplementation(aiStandIn({
            searches: { [WEIGH]: ['US truck weigh station'] },
            scores: { 'unsplash u1': 9 },
        }));

        await round();

        expect(post('2026-08-02_industry-news').image).toMatchObject({ provider: 'unsplash', photoId: 'u1' });
        expect(web.calls.filter((call) => call.path.endsWith('/download'))).toHaveLength(1);
        expect(post('2026-08-02_industry-news').imageBackfill.libraryRequests).toEqual({ pexels: 1, unsplash: 2, openverse: 0 });
    });

    it('gets the SafeHaul illustration when nothing fits, and says why', async () => {
        mockRunAiTask.mockImplementation(aiStandIn({ searches: { [WEIGH]: ['US truck weigh station'] } }));

        const result = await round();

        expect(result.replaced).toEqual({ photos: 0, covers: 0, illustrations: 1 });
        expect(result.illustrationReasons).toEqual({ noPhotos: 0, noFit: 1 });
        const stored = post('2026-08-02_industry-news');
        expect(stored.image).toMatchObject({ ...FALLBACK_IMAGE, selection: { chosen: false, score: 5 } });
        expect(stored.imageBackfill.outcome).toBe('illustration');
        expect(stored.previousImages).toHaveLength(1);
    });

    it('gets the illustration when no library has a photo, Openverse included', async () => {
        web = photoWeb();

        const result = await round();

        expect(result.illustrationReasons).toEqual({ noPhotos: 1, noFit: 0 });
        expect(web.searches('api.openverse.org')).toHaveLength(2);
    });
});

describe('an article about SafeHaul', () => {
    it("gets its capability's drawn cover and keeps the capability, with no photo search", async () => {
        seed(world, [article('2026-08-03_safehaul-education', {
            title: 'Electronic Documents and Signatures: What It Does and Where It Stops',
        })]);

        const result = await round();

        expect(result.replaced).toEqual({ photos: 0, covers: 1, illustrations: 0 });
        const stored = post('2026-08-03_safehaul-education');
        expect(stored.image).toEqual(PRODUCT_COVERS['edoc-signing']);
        expect(stored.featureId).toBe('edoc-signing');
        expect(stored.imageBackfill).toMatchObject({
            outcome: 'cover', coverMatch: 'title', libraryRequests: { pexels: 0, unsplash: 0, openverse: 0 }, transactionIds: [],
        });
        expect(stored.previousImages[0].image).toEqual(flickrImage('2026-08-03_safehaul-education'));
        expect(web.calls).toEqual([]);
        expect(mockRunAiTask).not.toHaveBeenCalled();
    });

    it('asks the AI when no capability is named, and takes overview when it places none', async () => {
        seed(world, [
            article('2026-08-06_safehaul-education', { title: 'Getting a Signed Offer Back the Same Day' }),
            article('2026-08-03_safehaul-education', { title: 'Why We Built SafeHaul' }),
        ]);
        mockRunAiTask.mockImplementation(aiStandIn({ covers: { 'Getting a Signed Offer Back the Same Day': 'edoc-signing' } }));

        await round();

        expect(post('2026-08-06_safehaul-education')).toMatchObject({
            featureId: 'edoc-signing', image: PRODUCT_COVERS['edoc-signing'], imageBackfill: { coverMatch: 'ai' },
        });
        expect(post('2026-08-03_safehaul-education')).toMatchObject({
            featureId: 'overview', image: PRODUCT_COVERS.overview,
        });
    });
});

describe('which articles a round takes', () => {
    it('only those with a picture chosen the old way, deleted ones included, newest first', async () => {
        const checked = { ...pexelsImage(70), selection: { chosen: true, score: 8, reason: 'fits', transactionIds: [] } };
        seed(world, [
            article('2026-08-01_industry-news', { title: 'Oldest' }),
            article('2026-08-05_recruitment', { title: 'Deleted', extra: { status: 'deleted' } }),
            article('2026-08-03_industry-news', { title: 'Middle' }),
            article('2026-11-20_industry-news', { title: 'Checked', image: checked }),
            article('2026-11-21_safehaul-education', { title: 'Covered', image: PRODUCT_COVERS.analytics, extra: { featureId: 'analytics' } }),
        ]);

        const result = await round();

        expect(searchedTitles()).toEqual(['Deleted', 'Middle', 'Oldest']);
        expect(result).toMatchObject({ done: true, remaining: 0 });
        expect(post('2026-11-20_industry-news').image).toEqual(checked);
        expect(post('2026-11-21_safehaul-education')).not.toHaveProperty('previousImages');
        expect(post('2026-08-05_recruitment')).toMatchObject({ status: 'deleted', imageBackfill: { outcome: 'illustration' } });
    });

    it('finds nothing to do when run again, and writes nothing', async () => {
        seed(world, [article('2026-08-01_industry-news'), article('2026-08-02_safehaul-education', { title: 'Recruiting Analytics' })]);
        await round();
        const writes = world.writes;
        mockRunAiTask.mockClear();

        const again = await round();

        expect(again).toMatchObject({ done: true, remaining: 0, replaced: { photos: 0, covers: 0, illustrations: 0 } });
        expect(world.writes).toBe(writes);
        expect(mockRunAiTask).not.toHaveBeenCalled();
    });

    it(`takes ${MAX_POSTS_PER_RUN} at most, says how many are left, and the next round goes on`, async () => {
        const posts = Array.from({ length: MAX_POSTS_PER_RUN + 2 }, (_, index) => article(
            `2026-09-${String(index + 1).padStart(2, '0')}_safehaul-education`, { title: 'Recruiting Analytics' },
        ));
        seed(world, posts);

        const first = await round();
        expect(first).toMatchObject({ done: false, remaining: 2, stopped: 'batch', waitSeconds: 0 });
        expect(first.replaced.covers).toBe(MAX_POSTS_PER_RUN);
        // The newest first: the two left are the oldest.
        expect(post('2026-09-01_safehaul-education')).not.toHaveProperty('imageBackfill');
        expect(post('2026-09-12_safehaul-education').imageBackfill.outcome).toBe('cover');

        const second = await round();
        expect(second).toMatchObject({ done: true, remaining: 0, stopped: null });
        expect(second.replaced.covers).toBe(2);
    });

    it('stops before an article it may not finish in time, and the next round goes on', async () => {
        seed(world, ['01', '02', '03', '04', '05'].map((day) => article(`2026-08-${day}_industry-news`, { title: `Day ${day}` })));
        web = photoWeb({ fallback: { pexels: [11, 12, 13, 14, 15, 16, 17, 18, 19, 20] } });
        // Each article takes 150 s of the round's time.
        let now = NOW;
        const standIn = aiStandIn({ scores: Object.fromEntries([11, 12, 13, 14, 15].map((id) => [`pexels ${id}`, 8])) });
        mockRunAiTask.mockImplementation(async (task) => {
            if (task.taskType === 'article_image_queries') now += 150 * 1000;
            return standIn(task);
        });

        const first = await round({ clock: () => now });

        // Started at 0, 150 and 300 s; at 450 s, 450 + 140 passes 480.
        expect(POST_RESERVE_MS).toBe(140 * 1000);
        expect(TIME_BUDGET_MS).toBe(480 * 1000);
        expect(first).toMatchObject({ done: false, remaining: 2, stopped: 'time', replaced: { photos: 3 } });

        const second = await round({ clock: () => now });
        expect(second).toMatchObject({ done: true, remaining: 0, replaced: { photos: 2 } });
    });

    it('never replaces an article twice: one replaced since the scan is left as the other round left it', async () => {
        seed(world, [article('2026-08-02_industry-news', { title: 'Race' })]);
        const elsewhere = { ...pexelsImage(99), selection: { chosen: true, score: 9, reason: 'other round', transactionIds: [] } };
        const standIn = aiStandIn({ scores: { 'pexels 11': 8 } });
        web = photoWeb({ fallback: { pexels: [11] } });
        mockRunAiTask.mockImplementation(async (task) => {
            if (task.taskType === 'article_image_selection') {
                // Another round writes its picture while this one checks photos.
                world.docs.set('blog_posts/2026-08-02_industry-news', {
                    ...post('2026-08-02_industry-news'), image: elsewhere,
                    imageBackfill: { replacedAt: AT, reason: REPLACE_REASON, outcome: 'photo' },
                });
            }
            return standIn(task);
        });

        const result = await round();

        expect(result).toMatchObject({ done: true, remaining: 0, replaced: { photos: 0, covers: 0, illustrations: 0 } });
        expect(post('2026-08-02_industry-news').image).toEqual(elsewhere);
        expect(post('2026-08-02_industry-news')).not.toHaveProperty('previousImages');
    });
});

describe('no photo twice across the blog', () => {
    it('never gives two older articles the same photo, nor one another article shows or showed', async () => {
        seed(world, [
            article('2026-08-03_industry-news', { title: 'Brakes A' }),
            article('2026-08-02_industry-news', { title: 'Brakes B' }),
            // Shows pexels 11 today.
            article('2026-11-20_industry-news', { image: { ...pexelsImage(11), selection: { chosen: true } } }),
            // Showed pexels 13, before this job replaced it.
            article('2026-11-21_industry-news', {
                image: { ...pexelsImage(50), selection: { chosen: true } },
                extra: {
                    previousImages: [{ image: pexelsImage(13), replacedAt: AT, reason: REPLACE_REASON }],
                    imageBackfill: { replacedAt: '2026-11-01T00:00:00.000Z', reason: REPLACE_REASON, outcome: 'photo' },
                },
            }),
        ]);
        web = photoWeb({ fallback: { pexels: [11, 12, 13, 14] } });
        mockRunAiTask.mockImplementation(aiStandIn({ scores: { 'pexels 11': 9, 'pexels 12': 8, 'pexels 13': 9, 'pexels 14': 8 } }));

        await round();

        expect(post('2026-08-03_industry-news').image.photoId).toBe('12');
        expect(post('2026-08-02_industry-news').image.photoId).toBe('14');
    });

    it('never chooses an old bad photo again, even when the check would like it', async () => {
        seed(world, [article('2026-08-02_industry-news', { title: 'Tankers', image: flickrImage('o1', 'Walmart tanker') })]);
        web = photoWeb({ fallback: { openverse: ['o1', 'o2'] } });
        mockRunAiTask.mockImplementation(aiStandIn({ scores: { 'openverse o1': 9, 'openverse o2': 8 } }));

        await round({ credentials: new Map() });

        expect(post('2026-08-02_industry-news').image).toMatchObject({ provider: 'openverse', photoId: 'o2' });
        expect(post('2026-08-02_industry-news').previousImages[0].image.sourceUrl).toBe(flickrImage('o1').sourceUrl);
    });
});

describe('the photo libraries’ limits', () => {
    const three = () => ['03', '02', '01'].map((day) => article(`2026-08-${day}_industry-news`, { title: `Day ${day}` }));

    it('leaves a library that refuses out of the rest of the round, names it, and goes on with the others', async () => {
        seed(world, three());
        web = photoWeb({ fallback: { pexels: [11, 12, 13] }, status: { unsplash: 429 } });
        mockRunAiTask.mockImplementation(aiStandIn({ scores: { 'pexels 11': 8, 'pexels 12': 8, 'pexels 13': 8 } }));

        const result = await round();

        expect(result).toMatchObject({ done: true, replaced: { photos: 3 }, limited: ['unsplash'], failed: [] });
        // Asked by the first article only, with its one search.
        expect(web.searches('api.unsplash.com')).toHaveLength(1);
        expect(post('2026-08-03_industry-news').imageBackfill).toMatchObject({
            libraryRequests: { pexels: 1, unsplash: 1, openverse: 0 }, refused: ['unsplash'],
        });
        expect(post('2026-08-01_industry-news').imageBackfill.libraryRequests).toEqual({ pexels: 1, unsplash: 0, openverse: 0 });
        expect(post('2026-08-01_industry-news').imageBackfill).not.toHaveProperty('refused');
    });

    it('leaves a library that refused alone for fifteen minutes, across rounds', async () => {
        const refusedAgo = (minutes) => article('2026-11-30_industry-news', {
            image: { ...pexelsImage(80), selection: { chosen: true } },
            extra: {
                imageBackfill: {
                    replacedAt: new Date(NOW - minutes * 60 * 1000).toISOString(), reason: REPLACE_REASON, outcome: 'photo',
                    libraryRequests: { pexels: 1, unsplash: 1, openverse: 0 }, refused: ['unsplash'],
                },
            },
        });
        web = photoWeb({ fallback: { pexels: [11], unsplash: ['u1'] } });
        mockRunAiTask.mockImplementation(aiStandIn({ scores: { 'pexels 11': 8 } }));

        seed(world, [refusedAgo(5), article('2026-08-02_industry-news', { title: 'Soon after' })]);
        const soon = await round();
        expect(web.searches('api.unsplash.com')).toHaveLength(0);
        expect(soon).toMatchObject({ limited: ['unsplash'], replaced: { photos: 1 } });

        web = photoWeb({ fallback: { pexels: [11], unsplash: ['u1'] } });
        seed(world, [refusedAgo(20), article('2026-08-02_industry-news', { title: 'Later' })]);
        const later = await round();
        expect(web.searches('api.unsplash.com')).toHaveLength(1);
        expect(later.limited).toEqual([]);
    });

    it('leaves an article as it is when it got no photo while a library refused its search, and waits', async () => {
        seed(world, [article('2026-08-02_industry-news', { title: 'Refused' })]);
        web = photoWeb({ status: { pexels: 429 } });

        const result = await round();

        expect(result).toMatchObject({
            done: false, remaining: 1, limited: ['pexels'], replaced: { illustrations: 0 },
            // Not at once: the same refusal would answer again.
            stopped: 'libraries', waitSeconds: REFUSAL_WAIT_SECONDS,
        });
        expect(post('2026-08-02_industry-news')).not.toHaveProperty('imageBackfill');
        expect(post('2026-08-02_industry-news').image).toEqual(flickrImage('2026-08-02_industry-news'));
        // What it cost is kept, with the refusal, so the next rounds count it.
        expect(post('2026-08-02_industry-news').imageBackfillAttempts).toEqual([
            { at: AT, libraryRequests: { pexels: 1, unsplash: 1, openverse: 1 }, refused: ['pexels'] },
        ]);
    });

    it('leaves an article that saw no photo because the library it fell back on was left out', async () => {
        seed(world, [article('2026-08-03_industry-news', { title: 'One' }), article('2026-08-02_industry-news', { title: 'Two' })]);
        // Pexels and Unsplash have nothing new; Openverse refuses the first article's search.
        web = photoWeb({ status: { openverse: 429 } });

        const result = await round();

        expect(result).toMatchObject({
            done: false, remaining: 2, limited: ['openverse'], stopped: 'libraries', waitSeconds: REFUSAL_WAIT_SECONDS,
            replaced: { photos: 0, covers: 0, illustrations: 0 },
        });
        // The second article was not given the illustration for want of Openverse.
        expect(post('2026-08-02_industry-news')).not.toHaveProperty('imageBackfill');
        expect(web.searches('api.openverse.org')).toHaveLength(1);
    });

    it('names a library whose search failed, without waiting while another article was done', async () => {
        seed(world, [
            article('2026-08-03_industry-news', { title: 'Failed' }),
            article('2026-08-02_safehaul-education', { title: 'Recruiting Analytics' }),
        ]);
        web = photoWeb({ status: { pexels: 503 } });

        const result = await round();

        expect(result).toMatchObject({
            done: false, remaining: 1, failed: ['pexels'], limited: [], replaced: { covers: 1 }, stopped: null, waitSeconds: 0,
        });
    });

    it('searches without Unsplash once its hourly budget is spent', async () => {
        seed(world, [
            article('2026-11-30_industry-news', {
                image: { ...pexelsImage(80), selection: { chosen: true } },
                extra: {
                    imageBackfill: {
                        replacedAt: new Date(NOW - 10 * 60 * 1000).toISOString(), reason: REPLACE_REASON, outcome: 'photo',
                        libraryRequests: { pexels: 2, unsplash: 33, openverse: 0 },
                    },
                },
            }),
            article('2026-08-02_industry-news', { title: 'Budget' }),
        ]);
        web = photoWeb({ fallback: { pexels: [11], unsplash: ['u1'] } });
        mockRunAiTask.mockImplementation(aiStandIn({ scores: { 'pexels 11': 8 } }));

        const result = await round();

        expect(result.replaced.photos).toBe(1);
        expect(web.searches('api.unsplash.com')).toHaveLength(0);
        expect(web.searches('api.pexels.com')).toHaveLength(1);
    });

    it('when no library with a key has room, leaves the photo articles, still gives covers, and says how long to wait', async () => {
        seed(world, [
            article('2026-11-30_industry-news', {
                image: { ...pexelsImage(80), selection: { chosen: true } },
                extra: {
                    imageBackfill: {
                        replacedAt: new Date(NOW - 50 * 60 * 1000).toISOString(), reason: REPLACE_REASON, outcome: 'photo',
                        libraryRequests: { pexels: 149, unsplash: 35, openverse: 0 },
                    },
                },
            }),
            article('2026-08-03_industry-news', { title: 'Waits' }),
            article('2026-08-02_safehaul-education', { title: 'Recruiting Analytics' }),
        ]);

        const result = await round();

        expect(result).toMatchObject({
            done: false, remaining: 1, replaced: { covers: 1, photos: 0 }, stopped: 'hourly-limit', waitSeconds: 10 * 60,
        });
        expect(web.calls).toEqual([]);
        expect(post('2026-08-03_industry-news')).not.toHaveProperty('imageBackfill');
    });

    it('with no key, searches Openverse only, and waits when Openverse refuses', async () => {
        seed(world, [article('2026-08-03_industry-news', { title: 'One' }), article('2026-08-02_industry-news', { title: 'Two' })]);
        web = photoWeb({ status: { openverse: 429 } });

        const result = await round({ credentials: new Map() });

        expect(result).toMatchObject({
            done: false, remaining: 2, limited: ['openverse'], stopped: 'libraries', waitSeconds: REFUSAL_WAIT_SECONDS,
            libraries: { pexels: false, unsplash: false },
        });
        expect(web.calls.every((call) => call.host === 'api.openverse.org')).toBe(true);
        expect(searchedTitles()).toEqual(['One']);
    });

    it('does not fall back to Openverse alone while a key is set but its library refused', async () => {
        seed(world, [article('2026-08-03_industry-news', { title: 'One' }), article('2026-08-02_industry-news', { title: 'Two' })]);
        web = photoWeb({ status: { pexels: 429, unsplash: 429 } });

        const result = await round();

        expect(result).toMatchObject({ done: false, remaining: 2, stopped: 'libraries', waitSeconds: REFUSAL_WAIT_SECONDS });
        expect(result.limited.sort()).toEqual(['pexels', 'unsplash']);
        expect(searchedTitles()).toEqual(['One']);
    });
});

describe('when the AI does not answer', () => {
    it('stops the round and leaves the article as it is, when its searches cannot be written', async () => {
        seed(world, [article('2026-08-03_industry-news'), article('2026-08-02_industry-news')]);
        mockRunAiTask.mockImplementation(aiStandIn({ failing: ['article_image_queries'] }));
        jest.spyOn(console, 'warn').mockImplementation(() => {});

        const result = await round();

        expect(result).toMatchObject({ done: false, remaining: 2, stopped: 'ai', waitSeconds: AI_WAIT_SECONDS });
        expect(world.writes).toBe(0);
        expect(web.calls).toEqual([]);
        console.warn.mockRestore();
    });

    it('never gives the illustration because the photo check failed, and counts what the searches cost', async () => {
        seed(world, [article('2026-08-02_industry-news')]);
        web = photoWeb({ fallback: { pexels: [11] } });
        mockRunAiTask.mockImplementation(aiStandIn({ failing: ['article_image_selection'] }));

        const result = await round();

        expect(result).toMatchObject({ remaining: 1, stopped: 'ai', replaced: { illustrations: 0 } });
        const stored = post('2026-08-02_industry-news');
        expect(stored).not.toHaveProperty('imageBackfill');
        expect(stored.image).toEqual(flickrImage('2026-08-02_industry-news'));
        expect(stored.imageBackfillAttempts).toEqual([{ at: AT, libraryRequests: { pexels: 1, unsplash: 1, openverse: 0 } }]);
        // The next round's budget sees them.
        expect((await scanPosts(db)).usage).toEqual([{ at: NOW, requests: { pexels: 1, unsplash: 1, openverse: 0 } }]);
    });

    it('keeps only the last hour of an article’s attempts', async () => {
        seed(world, [article('2026-08-02_industry-news', {
            extra: {
                imageBackfillAttempts: [
                    { at: new Date(NOW - 2 * 60 * 60 * 1000).toISOString(), libraryRequests: { pexels: 2, unsplash: 2, openverse: 0 } },
                    { at: new Date(NOW - 10 * 60 * 1000).toISOString(), libraryRequests: { pexels: 2, unsplash: 2, openverse: 0 } },
                ],
            },
        })]);
        web = photoWeb({ fallback: { pexels: [11] } });
        mockRunAiTask.mockImplementation(aiStandIn({ failing: ['article_image_selection'] }));

        await round();

        expect(post('2026-08-02_industry-news').imageBackfillAttempts.map((attempt) => attempt.at))
            .toEqual([new Date(NOW - 10 * 60 * 1000).toISOString(), AT]);
    });

    it('fails the round on an error that is not the AI’s', async () => {
        seed(world, [article('2026-08-02_industry-news')]);
        mockRunAiTask.mockImplementation(async () => { throw new TypeError('a bug'); });
        await expect(round()).rejects.toThrow('a bug');
    });
});

describe('the check', () => {
    it('counts the articles still to do, the SafeHaul ones apart, says which keys are set, and writes nothing', async () => {
        seed(world, [
            article('2026-08-01_industry-news'),
            article('2026-08-02_safehaul-education'),
            article('2026-08-03_recruitment', { extra: { status: 'deleted' } }),
            article('2026-11-20_industry-news', { image: { ...pexelsImage(7), selection: { chosen: true } } }),
        ]);

        await expect(checkOldPictures({ db, credentials: new Map([['pexels', { apiKey: 'k' }]]) })).resolves.toEqual({
            mode: 'check',
            done: false,
            remaining: 3,
            covers: 1,
            photos: 2,
            total: 4,
            libraries: { pexels: true, unsplash: false },
        });
        expect(world.writes).toBe(0);
        expect(mockRunAiTask).not.toHaveBeenCalled();
    });
});
