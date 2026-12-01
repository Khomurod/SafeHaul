/**
 * The article photo picker (`blog/media/pickImage.js`): which libraries are
 * searched, which photos the AI is shown, the bar a photo must reach, the
 * illustration when none does, and the Unsplash download event.
 *
 * The photo libraries are a stand-in fetch and the AI router a stand-in that
 * scores each photo by its caption, so no test contacts a library or an AI
 * provider. Every photo's small copy is the same few JPEG bytes; the captions
 * ("pexels 11", "unsplash u1", "openverse o1") are what tell them apart.
 */

const mockRunAiTask = jest.fn();
jest.mock('../../ai/router/router', () => ({ runAiTask: (...args) => mockRunAiTask(...args) }));

const {
    IMAGE_REPEAT_WINDOW, DEFAULT_QUERY, PHOTO_CHECK_BUDGET_MS, MIN_REQUEST_MS,
    pickArticleImage, searchQueries, keyFactsFor, imageKeys, interleave,
} = require('../../blog/media/pickImage');
const { FALLBACK_IMAGE, isLicenceComplete } = require('../../blog/media/imageProviders');
const { MIN_FIT_SCORE } = require('../../ai/tasks/articleImageSelection');

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
const KEYS = new Map([['pexels', { apiKey: 'pexels-key' }], ['unsplash', { accessKey: 'unsplash-key' }]]);
const NOW = Date.parse('2026-12-01T13:00:00Z');

const ARTICLE = {
    title: 'FMCSA Proposes Changes to the School Bus Driver Skills Test',
    excerpt: 'The agency wants to change how the skills test for school bus drivers is given.',
    theme: 'Industry news and regulation',
    keyFacts: ['The proposal applies to drivers seeking the S endorsement.'],
    queries: ['US school bus driver skills test', 'American school bus'],
};

const pexelsPhoto = (id) => ({
    id,
    url: `https://www.pexels.com/photo/bus-${id}/`,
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

const json = (body) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

/**
 * The libraries, answering each search by its query: `{ pexels: { q: [ids] }, … }`.
 * Small copies answer from the image hosts, except those named in `broken`.
 */
function photoWeb({ pexels = {}, unsplash = {}, openverse = {}, broken = [], downloadStatus = 200 } = {}) {
    const calls = [];
    const fetchImpl = async (url, init = {}) => {
        const parsed = new URL(url);
        calls.push({ url: String(url), host: parsed.hostname, path: parsed.pathname, init });
        const query = parsed.searchParams.get('query') || parsed.searchParams.get('q');
        if (parsed.hostname === 'api.pexels.com') return json({ photos: (pexels[query] || []).map(pexelsPhoto) });
        if (parsed.hostname === 'api.unsplash.com' && parsed.pathname === '/search/photos') {
            return json({ results: (unsplash[query] || []).map(unsplashPhoto) });
        }
        if (parsed.hostname === 'api.unsplash.com' && parsed.pathname.endsWith('/download')) {
            return new Response('{"url":"x"}', { status: downloadStatus });
        }
        if (parsed.hostname === 'api.openverse.org' && parsed.pathname === '/v1/images/') {
            return json({ results: (openverse[query] || []).map(openverseItem) });
        }
        if (['images.pexels.com', 'images.unsplash.com', 'api.openverse.org'].includes(parsed.hostname)) {
            if (broken.some((id) => String(url).includes(id))) return new Response('', { status: 404 });
            return new Response(JPEG, { headers: { 'content-type': 'image/jpeg' } });
        }
        return new Response('', { status: 404 });
    };
    const searches = (host) => calls.filter((call) => call.host === host && !call.path.includes('/thumb/')
        && !call.path.endsWith('/download') && !call.host.startsWith('images.'));
    return { fetchImpl, calls, searches };
}

/** The photos one request showed the check, by id and caption, in order. */
function photosIn(task) {
    return [...task.inputText.matchAll(/- (p\d): the \w+ image\. Caption from the photo library: "([^"]+)"/g)]
        .map(([, id, caption]) => ({ id, caption }));
}

/**
 * A photo check that scores each photo by its caption (5 when unnamed) and
 * answers the best of each request, or "none" under the bar.
 */
function judge(scores = {}, { altText = 'A yellow school bus at a rural stop, as in the skills test.' } = {}) {
    return async (task) => {
        let best = null;
        for (const photo of photosIn(task)) {
            const score = scores[photo.caption] ?? 5;
            if (!best || score > best.score) best = { ...photo, score };
        }
        const fits = best.score >= MIN_FIT_SCORE;
        return {
            output: {
                candidateId: fits ? best.id : 'none',
                score: best.score,
                reason: `${best.caption} scores ${best.score}.`,
                altText: fits ? altText : '',
            },
            transactionId: `txn-${mockRunAiTask.mock.calls.length}`,
            providerId: 'gemini',
            model: 'vision-model',
        };
    };
}

const shown = () => mockRunAiTask.mock.calls.map(([task]) => photosIn(task).map((photo) => photo.caption));

function pick(web, extra = {}) {
    return pickArticleImage({
        article: ARTICLE, credentials: KEYS, fetchImpl: web.fetchImpl, now: NOW, ...extra,
    });
}

beforeEach(() => {
    jest.resetAllMocks();
    mockRunAiTask.mockImplementation(judge());
});

describe('which photos the check is shown', () => {
    it("searches Pexels and Unsplash for each of the article's searches, best result of each first, and leaves Openverse alone", async () => {
        const web = photoWeb({
            pexels: { 'US school bus driver skills test': [11, 12], 'American school bus': [21] },
            unsplash: { 'US school bus driver skills test': ['u11'], 'American school bus': ['u21'] },
        });
        mockRunAiTask.mockImplementation(judge({ 'pexels 12': 8 }));

        const result = await pick(web);

        expect(web.searches('api.pexels.com').map((call) => new URL(call.url).searchParams.get('query')))
            .toEqual(['US school bus driver skills test', 'American school bus']);
        expect(web.searches('api.unsplash.com')).toHaveLength(2);
        expect(web.searches('api.openverse.org')).toHaveLength(0);
        // Rank by rank, three a request.
        expect(shown()).toEqual([
            ['pexels 11', 'unsplash u11', 'pexels 21'],
            ['unsplash u21', 'pexels 12'],
        ]);
        expect(result.chosen).toBe(true);
        expect(result.image).toMatchObject({ provider: 'pexels', photoId: '12' });
    });

    it('shows at most six photos, three to a request, and stops at the first that fits', async () => {
        const many = Array.from({ length: 10 }, (_, index) => 100 + index);
        const web = photoWeb({ pexels: { 'US school bus driver skills test': many } });

        const none = await pick(web, { credentials: new Map([['pexels', { apiKey: 'k' }]]) });
        expect(shown()).toEqual([['pexels 100', 'pexels 101', 'pexels 102'], ['pexels 103', 'pexels 104', 'pexels 105']]);
        expect(none.candidateCount).toBe(6);
        for (const [task] of mockRunAiTask.mock.calls) expect(task.images).toHaveLength(3);

        mockRunAiTask.mockReset();
        mockRunAiTask.mockImplementation(judge({ 'pexels 101': 9 }));
        const first = await pick(web, { credentials: new Map([['pexels', { apiKey: 'k' }]]) });
        expect(mockRunAiTask).toHaveBeenCalledTimes(1);
        expect(first.image.photoId).toBe('101');
    });

    it('sends the check the article: its title, theme, summary and key facts', async () => {
        const web = photoWeb({ pexels: { 'US school bus driver skills test': [11] } });
        await pick(web);
        const prompt = mockRunAiTask.mock.calls[0][0].inputText;
        expect(prompt).toContain(`Title: ${ARTICLE.title}`);
        expect(prompt).toContain(`Theme: ${ARTICLE.theme}`);
        expect(prompt).toContain(`Summary: ${ARTICLE.excerpt}`);
        expect(prompt).toContain(`- ${ARTICLE.keyFacts[0]}`);
    });

    it('shows each photo once, however many searches found it', async () => {
        const web = photoWeb({
            pexels: { 'US school bus driver skills test': [11, 12], 'American school bus': [11, 13] },
        });
        await pick(web);
        expect(shown().flat()).toEqual(['pexels 11', 'pexels 12', 'pexels 13']);
    });

    it('downloads small copies only from the libraries’ image hosts, and drops a photo whose copy cannot be read', async () => {
        const web = photoWeb({
            pexels: { 'US school bus driver skills test': [11, 12, 13] },
            broken: ['pexels-photo-12'],
        });
        await pick(web);
        expect(shown().flat()).toEqual(['pexels 11', 'pexels 13']);
        const hosts = new Set(web.calls.map((call) => call.host));
        expect([...hosts].sort()).toEqual(['api.pexels.com', 'api.unsplash.com', 'images.pexels.com']);
    });
});

describe('Openverse', () => {
    it('is searched only when Pexels and Unsplash leave nothing to look at, and its photos are checked too', async () => {
        const web = photoWeb({ openverse: { 'US school bus driver skills test': ['o1'] } });
        mockRunAiTask.mockImplementation(judge({ 'openverse o1': 8 }));

        const result = await pick(web);

        expect(web.searches('api.pexels.com')).toHaveLength(2);
        expect(web.searches('api.openverse.org')).toHaveLength(2);
        expect(shown()).toEqual([['openverse o1']]);
        expect(result.image).toMatchObject({ provider: 'openverse', photoId: 'o1', licenceName: 'CC BY 2.0' });
    });

    it('is not searched when Pexels and Unsplash found photos, even if none of them fits', async () => {
        const web = photoWeb({
            pexels: { 'US school bus driver skills test': [11] },
            openverse: { 'US school bus driver skills test': ['o1'] },
        });
        const result = await pick(web);
        expect(web.searches('api.openverse.org')).toHaveLength(0);
        expect(result.chosen).toBe(false);
    });

    it('is the only library searched without a Pexels or Unsplash key', async () => {
        const web = photoWeb({ openverse: { 'US school bus driver skills test': ['o1'] } });
        await pick(web, { credentials: new Map() });
        expect(web.searches('api.pexels.com')).toHaveLength(0);
        expect(web.searches('api.unsplash.com')).toHaveLength(0);
        expect(shown()).toEqual([['openverse o1']]);
    });
});

describe('no repeats', () => {
    it("never shows a photo a recent article uses, matched by library and photo id, or by address for older records", async () => {
        const web = photoWeb({
            pexels: { 'US school bus driver skills test': [11, 12] },
            unsplash: { 'US school bus driver skills test': ['u1', 'u2'] },
            openverse: { 'US school bus driver skills test': ['o1'] },
        });
        const usedImages = [
            { provider: 'pexels', photoId: '11', sourceUrl: 'https://www.pexels.com/photo/bus-11/' },
            // Stored before photo ids, with no referral parameters, another size.
            { provider: 'unsplash', sourceUrl: 'https://unsplash.com/photos/u1', imageUrl: 'https://images.unsplash.com/photo-u1?w=1080' },
            // An older Pexels record known only by its image address, at another size.
            { provider: 'pexels', imageUrl: 'https://images.pexels.com/photos/12/pexels-photo-12.jpeg?auto=compress&h=650&w=940' },
            { ...FALLBACK_IMAGE },
            null,
        ];

        await pick(web, { usedImages });

        expect(shown().flat()).toEqual(['unsplash u2']);
    });

    it('turns to Openverse when every Pexels and Unsplash result is a repeat, and says how many were', async () => {
        // Both searches find the one repeat: it is one photo, counted once.
        const web = photoWeb({ pexels: { 'US school bus driver skills test': [11], 'American school bus': [11] } });
        const result = await pick(web, { usedImages: [{ provider: 'pexels', photoId: '11' }] });
        expect(web.searches('api.openverse.org')).toHaveLength(2);
        expect(result.chosen).toBe(false);
        expect(result.reason).toBe('no usable photo from Pexels, Unsplash and Openverse; 1 already used by recent articles');
        expect(IMAGE_REPEAT_WINDOW).toBe(30);
    });
});

describe('the bar a photo must reach', () => {
    it(`publishes no photo under ${MIN_FIT_SCORE}: the illustration, with the best score and why`, async () => {
        const web = photoWeb({ pexels: { 'US school bus driver skills test': [11, 12] } });
        mockRunAiTask.mockImplementation(judge({ 'pexels 11': MIN_FIT_SCORE - 1 }));

        const result = await pick(web);

        expect(result.chosen).toBe(false);
        expect(result.reason).toBe(`no photo scored ${MIN_FIT_SCORE} or more (best ${MIN_FIT_SCORE - 1}/10: pexels 11 scores ${MIN_FIT_SCORE - 1}.)`);
        expect(result.image).toEqual({
            ...FALLBACK_IMAGE,
            retrievedAt: new Date(NOW).toISOString(),
            selection: { chosen: false, score: MIN_FIT_SCORE - 1, reason: result.reason, transactionIds: ['txn-1'] },
        });
        // The illustration is described as itself, never as the photo that was wanted.
        expect(result.image.altText).toBe(FALLBACK_IMAGE.altText);
        expect(isLicenceComplete(result.image)).toBe(true);
    });

    it(`publishes a photo at ${MIN_FIT_SCORE}, with the check's alt text, score and reason`, async () => {
        const web = photoWeb({ pexels: { 'US school bus driver skills test': [11] } });
        mockRunAiTask.mockImplementation(judge({ 'pexels 11': MIN_FIT_SCORE }));

        const result = await pick(web);

        expect(result).toMatchObject({ chosen: true, reason: null, candidateCount: 1, transactionIds: ['txn-1'], failure: null });
        expect(result.image).toMatchObject({
            provider: 'pexels',
            photoId: '11',
            imageUrl: 'https://images.pexels.com/photos/11/pexels-photo-11.jpeg?h=650&w=940',
            creatorUrl: 'https://www.pexels.com/@dana',
            providerName: 'Pexels',
            providerUrl: 'https://www.pexels.com',
            altText: 'A yellow school bus at a rural stop, as in the skills test.',
            retrievedAt: new Date(NOW).toISOString(),
            selection: { chosen: true, score: MIN_FIT_SCORE, reason: `pexels 11 scores ${MIN_FIT_SCORE}.`, transactionIds: ['txn-1'] },
        });
        expect(isLicenceComplete(result.image)).toBe(true);
    });

    it('does not publish a photo the check names but scores under the bar', async () => {
        const web = photoWeb({ pexels: { 'US school bus driver skills test': [11] } });
        mockRunAiTask.mockImplementation(async () => ({
            output: { candidateId: 'p1', score: MIN_FIT_SCORE - 1, reason: 'A bus, but in Europe.', altText: 'A bus.' },
            transactionId: 'txn-1',
        }));

        const result = await pick(web);

        expect(result.chosen).toBe(false);
        expect(result.image.provider).toBe('safehaul-local');
        expect(result.reason).toBe(`no photo scored ${MIN_FIT_SCORE} or more (best ${MIN_FIT_SCORE - 1}/10: A bus, but in Europe.)`);
        // A verdict, not a failure.
        expect(result.failure).toBeNull();
    });

    it("keeps the library's description when the check's alt text is too short to describe anything", async () => {
        const web = photoWeb({ pexels: { 'US school bus driver skills test': [11] } });
        mockRunAiTask.mockImplementation(judge({ 'pexels 11': 9 }, { altText: 'Bus' }));
        expect((await pick(web)).image.altText).toBe('pexels 11');
    });
});

describe('when the check cannot answer', () => {
    it('uses the illustration, never the first result', async () => {
        const web = photoWeb({ pexels: { 'US school bus driver skills test': [11, 12] } });
        mockRunAiTask.mockImplementation(async () => {
            throw Object.assign(new Error('Every provider failed.'), { category: 'all_providers_failed', transactionId: 'txn-failed' });
        });

        const result = await pick(web);

        expect(result.chosen).toBe(false);
        expect(result.image.provider).toBe('safehaul-local');
        expect(result.reason).toBe('the photo check could not run (all_providers_failed)');
        expect(result.transactionIds).toEqual(['txn-failed']);
        // Said as a category too, so a caller can tell a failure from a verdict.
        expect(result.failure).toBe('all_providers_failed');
    });

    it('stops at a failed request, which the next would repeat, and never sends the rest unchecked', async () => {
        const web = photoWeb({ pexels: { 'US school bus driver skills test': [11, 12, 13, 14] } });
        mockRunAiTask.mockImplementation(async () => {
            throw Object.assign(new Error('timeout'), { category: 'deadline_exceeded' });
        });

        const result = await pick(web);

        expect(mockRunAiTask).toHaveBeenCalledTimes(1);
        expect(result.chosen).toBe(false);
        expect(result.reason).toBe('the photo check could not run (deadline_exceeded)');
    });

    it('says when a request found nothing and the next one failed', async () => {
        const web = photoWeb({ pexels: { 'US school bus driver skills test': [11, 12, 13, 14] } });
        const scored = judge();
        mockRunAiTask.mockImplementation(async (task) => {
            if (mockRunAiTask.mock.calls.length === 2) throw Object.assign(new Error('x'), { category: 'rate_limited' });
            return scored(task);
        });
        const result = await pick(web);
        expect(result.reason)
            .toBe('no photo scored 7 or more (best 5/10: pexels 11 scores 5.); then a check failed (rate_limited)');
        expect(result.failure).toBe('rate_limited');
    });
});

describe('the time the check may take', () => {
    /** A clock the stand-in check moves on by `perRequestMs` each request. */
    function withClock(perRequestMs, run) {
        let clock = 1000000;
        const now = jest.spyOn(Date, 'now').mockImplementation(() => clock);
        const scored = judge();
        mockRunAiTask.mockImplementation(async (task) => {
            clock += perRequestMs;
            return scored(task);
        });
        return run().finally(() => now.mockRestore());
    }

    it(`shares ${PHOTO_CHECK_BUDGET_MS / 1000} seconds between its requests, each given what is left`, async () => {
        const web = photoWeb({ pexels: { 'US school bus driver skills test': [11, 12, 13, 14] } });
        await withClock(20000, () => pick(web));

        const deadlines = mockRunAiTask.mock.calls.map(([task]) => task.totalDeadlineMs);
        expect(deadlines).toEqual([45000, PHOTO_CHECK_BUDGET_MS - 20000]);
        for (const [task] of mockRunAiTask.mock.calls) expect(task.perAttemptDeadlineMs).toBeLessThanOrEqual(task.totalDeadlineMs);
    });

    it('starts no request with too little time left, and says the rest were not checked', async () => {
        const web = photoWeb({ pexels: { 'US school bus driver skills test': [11, 12, 13, 14] } });
        const result = await withClock(PHOTO_CHECK_BUDGET_MS - MIN_REQUEST_MS + 1, () => pick(web));

        expect(mockRunAiTask).toHaveBeenCalledTimes(1);
        expect(result.reason).toBe('no photo scored 7 or more (best 5/10: pexels 11 scores 5.); the rest were not checked in time');
    });
});

describe('the Unsplash download event', () => {
    it('is sent once, with the access key, when an Unsplash photo is chosen', async () => {
        const web = photoWeb({ unsplash: { 'US school bus driver skills test': ['u1'] } });
        mockRunAiTask.mockImplementation(judge({ 'unsplash u1': 8 }));

        const result = await pick(web);

        const downloads = web.calls.filter((call) => call.path.endsWith('/download'));
        expect(downloads).toHaveLength(1);
        expect(downloads[0].url).toBe('https://api.unsplash.com/photos/u1/download?ixid=x');
        expect(downloads[0].init.headers.Authorization).toBe('Client-ID unsplash-key');
        expect(result.image).toMatchObject({
            provider: 'unsplash',
            imageUrl: 'https://images.unsplash.com/photo-u1?fm=jpg&w=1080',
            sourceUrl: 'https://unsplash.com/photos/u1?utm_source=safehaul&utm_medium=referral',
            creatorUrl: 'https://unsplash.com/@samlens?utm_source=safehaul&utm_medium=referral',
            providerUrl: 'https://unsplash.com/?utm_source=safehaul&utm_medium=referral',
        });
    });

    it('is not sent for a photo that was only looked at, nor for another library’s', async () => {
        const web = photoWeb({
            pexels: { 'US school bus driver skills test': [11] },
            unsplash: { 'US school bus driver skills test': ['u1'] },
        });
        mockRunAiTask.mockImplementation(judge({ 'pexels 11': 8 }));
        await pick(web);
        expect(web.calls.filter((call) => call.path.endsWith('/download'))).toHaveLength(0);
    });

    it('does not cost the photo when Unsplash does not acknowledge it', async () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            const web = photoWeb({ unsplash: { 'US school bus driver skills test': ['u1'] }, downloadStatus: 500 });
            mockRunAiTask.mockImplementation(judge({ 'unsplash u1': 8 }));
            const result = await pick(web);
            expect(result.chosen).toBe(true);
            expect(warn).toHaveBeenCalledTimes(1);
        } finally {
            warn.mockRestore();
        }
    });
});

describe('when there is nothing to look at', () => {
    it('says so, naming the libraries searched', async () => {
        const web = photoWeb();
        expect((await pick(web)).reason).toBe('no usable photo from Pexels, Unsplash and Openverse');
        expect((await pick(web, { credentials: new Map() })).reason)
            .toBe('no usable photo from Openverse (no Pexels or Unsplash key)');
        expect(mockRunAiTask).not.toHaveBeenCalled();
    });
});

describe('the helpers a later step reuses', () => {
    it("takes the article's own searches, cleaned, at most three, then its older single one, then a default", () => {
        expect(searchQueries({ queries: [' US school bus\n', 'us school bus', 'a', 'Second', 'Third', 'Fourth'], query: 'x y' }))
            .toEqual(['US school bus', 'Second', 'Third']);
        expect(searchQueries({ queries: ['American semi truck brake lights at night'], query: 'truck brakes' }))
            .toEqual(['American semi truck brake lights at night', 'truck brakes']);
        expect(searchQueries({ query: 'semi truck highway' })).toEqual(['semi truck highway']);
        expect(searchQueries({})).toEqual([DEFAULT_QUERY]);
    });

    it("finds key facts in what every article stores: its lead sentence and its sources' titles", () => {
        expect(keyFactsFor({
            blocks: [
                { type: 'heading', text: 'What changed' },
                { type: 'paragraph', text: 'FMCSA proposed a new skills test for school bus drivers. It would start in 2027.' },
            ],
            sources: [{ title: 'Skills Test Proposal' }, { title: 'Skills Test Proposal' }, { title: 'Comment period opens' }],
        })).toEqual([
            'FMCSA proposed a new skills test for school bus drivers.',
            'Skills Test Proposal',
            'Comment period opens',
        ]);
        expect(keyFactsFor()).toEqual([]);
    });

    it('recognises a stored photo by id and by address, and never the illustration', () => {
        expect(imageKeys({ provider: 'pexels', photoId: '7', sourceUrl: 'https://www.pexels.com/photo/x-7/', imageUrl: 'https://images.pexels.com/photos/7/a.jpeg?h=1' }))
            .toEqual(['id:pexels:7', 'url:pexels.com/photo/x-7', 'url:images.pexels.com/photos/7/a.jpeg']);
        // Photo pages that differ only in their query are different photos,
        // and referral parameters do not make a page new.
        const curid = (id) => imageKeys({ provider: 'openverse', sourceUrl: `https://commons.wikimedia.org/w/index.php?curid=${id}` });
        expect(curid(101)).toEqual(['url:commons.wikimedia.org/w/index.php?curid=101']);
        expect(curid(101)).not.toEqual(curid(202));
        expect(imageKeys({ provider: 'unsplash', sourceUrl: 'https://unsplash.com/photos/abc?utm_source=safehaul&utm_medium=referral' }))
            .toEqual(imageKeys({ provider: 'unsplash', sourceUrl: 'https://unsplash.com/photos/abc' }));
        // An image file whose query names it, as some museums' do, keeps it;
        // only Pexels' and Unsplash's image hosts use the query for a size.
        const museum = (id) => imageKeys({ provider: 'openverse', imageUrl: `https://ids.si.edu/ids/deliveryService?id=${id}` });
        expect(museum('A')).toEqual(['url:ids.si.edu/ids/deliveryService?id=A']);
        expect(museum('A')).not.toEqual(museum('B'));
        expect(imageKeys({ provider: 'unsplash', imageUrl: 'https://images.unsplash.com/photo-1?w=1080&q=80' }))
            .toEqual(imageKeys({ provider: 'unsplash', imageUrl: 'https://images.unsplash.com/photo-1?w=400' }));
        expect(imageKeys(FALLBACK_IMAGE)).toEqual([]);
        expect(imageKeys(null)).toEqual([]);
        expect(interleave([[1, 2, 3], [], [10]])).toEqual([1, 10, 2, 3]);
    });
});
