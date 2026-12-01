/**
 * The photo libraries' limits as the picture replacement spends them
 * (`blog/backfill/libraries.js`): each article's requests counted per library,
 * a refusal (429) or a failed search noted, a library closed for the round
 * never asked, and an hourly budget well inside Pexels' 200 and Unsplash's 50.
 *
 * The libraries are a stand-in fetch: nothing leaves the test.
 */

const {
    HOUR_MS, HOURLY_LIMITS, HOURLY_BUDGET, MOST_PER_POST, SEARCHES_PER_POST,
    hasRoom, isSearch, libraryOf, meteredFetch, secondsUntilRoom, usedInLastHour,
} = require('../../blog/backfill/libraries');
const { buildSearchUrl, PROVIDERS_BY_ID } = require('../../blog/media/imageProviders');

const NOW = Date.parse('2026-12-01T13:00:00Z');
const searchOf = (library) => buildSearchUrl(PROVIDERS_BY_ID.get(library), 'US semi truck');

/** A fetch that answers `status` to everything, recording each address. */
function web(status = () => 200) {
    const calls = [];
    return {
        calls,
        fetchImpl: async (url) => {
            calls.push(String(url));
            return new Response('{}', { status: status(String(url)) });
        },
    };
}

describe('telling the libraries’ requests apart', () => {
    it('knows each library’s API, and its searches from its small copies and download events', () => {
        expect(libraryOf(searchOf('pexels'))).toBe('pexels');
        expect(libraryOf('https://api.unsplash.com/photos/abc/download?ixid=x')).toBe('unsplash');
        expect(libraryOf('https://api.openverse.org/v1/images/o1/thumb/')).toBe('openverse');
        // The image hosts are not the APIs whose requests are limited.
        expect(libraryOf('https://images.pexels.com/photos/1/a.jpeg')).toBeNull();
        expect(libraryOf('not a url')).toBeNull();

        for (const library of ['pexels', 'unsplash', 'openverse']) expect(isSearch(searchOf(library))).toBe(true);
        expect(isSearch('https://api.openverse.org/v1/images/o1/thumb/')).toBe(false);
        expect(isSearch('https://api.unsplash.com/photos/abc/download')).toBe(false);
    });
});

describe('one article’s requests', () => {
    it('counts each library’s requests and lets every other address through uncounted', async () => {
        const { fetchImpl, calls } = web();
        const meter = meteredFetch({ fetchImpl, closed: new Set() });

        await meter.fetch(searchOf('pexels'));
        await meter.fetch(searchOf('pexels'));
        await meter.fetch(searchOf('unsplash'));
        await meter.fetch('https://api.unsplash.com/photos/u1/download?ixid=x');
        await meter.fetch('https://images.pexels.com/photos/1/a.jpeg');

        expect(meter.requests).toEqual({ pexels: 2, unsplash: 2, openverse: 0 });
        expect(calls).toHaveLength(5);
        expect(meter.trouble.size).toBe(0);
    });

    it('notes a library that refuses any request, and one whose search fails', async () => {
        const { fetchImpl } = web((url) => {
            if (url.includes('api.unsplash.com')) return 429;
            if (url.includes('api.pexels.com')) return 503;
            return 200;
        });
        const meter = meteredFetch({ fetchImpl, closed: new Set() });

        expect((await meter.fetch(searchOf('unsplash'))).status).toBe(429);
        await meter.fetch(searchOf('pexels'));

        expect([...meter.trouble]).toEqual([['unsplash', 'limited'], ['pexels', 'failed']]);
    });

    it('does not blame a library for one missing small copy', async () => {
        const { fetchImpl } = web((url) => (url.includes('/thumb/') ? 404 : 200));
        const meter = meteredFetch({ fetchImpl, closed: new Set() });
        await meter.fetch('https://api.openverse.org/v1/images/o1/thumb/');
        expect(meter.trouble.size).toBe(0);
        expect(meter.requests.openverse).toBe(1);
    });

    it('notes a search that never answered, and passes the error on', async () => {
        const meter = meteredFetch({
            fetchImpl: async () => { throw new Error('socket hang up'); },
            closed: new Set(),
        });
        await expect(meter.fetch(searchOf('openverse'))).rejects.toThrow('socket hang up');
        expect(meter.trouble.get('openverse')).toBe('failed');
    });

    it('never asks a library the round has closed: it answers 429 itself', async () => {
        const { fetchImpl, calls } = web();
        const meter = meteredFetch({ fetchImpl, closed: new Set(['openverse']) });

        const response = await meter.fetch(searchOf('openverse'));

        expect(response.status).toBe(429);
        expect(calls).toEqual([]);
        expect(meter.requests.openverse).toBe(0);
        // The article notes it went without it.
        expect([...meter.skipped]).toEqual(['openverse']);
        expect(meter.trouble.size).toBe(0);
    });
});

describe('the hourly budget', () => {
    it('is well inside each library’s own limit, with room for the daily article', () => {
        expect(HOURLY_LIMITS).toEqual({ pexels: 200, unsplash: 50 });
        for (const library of ['pexels', 'unsplash']) {
            expect(HOURLY_BUDGET[library]).toBeLessThanOrEqual(HOURLY_LIMITS[library] * 0.75);
        }
        // An article searches twice in each library, and Unsplash hears of its photo once.
        expect(SEARCHES_PER_POST).toBe(2);
        expect(MOST_PER_POST).toEqual({ pexels: 2, unsplash: 3 });
    });

    it('counts only the last hour', () => {
        const usage = [
            { at: NOW - HOUR_MS - 1, requests: { pexels: 100, unsplash: 30 } },
            { at: NOW - 10 * 60 * 1000, requests: { pexels: 4, unsplash: 6 } },
            { at: NOW, requests: { pexels: 2 } },
        ];
        expect(usedInLastHour(usage, NOW)).toEqual({ pexels: 6, unsplash: 6 });
    });

    it('has room for an article while its most requests still fit', () => {
        const usage = [{ at: NOW - 60 * 1000, requests: { pexels: 148, unsplash: 32 } }];
        expect(hasRoom(usage, 'pexels', NOW)).toBe(true);
        expect(hasRoom(usage, 'unsplash', NOW)).toBe(true);
        usage.push({ at: NOW, requests: { pexels: 1, unsplash: 1 } });
        expect(hasRoom(usage, 'pexels', NOW)).toBe(false);
        expect(hasRoom(usage, 'unsplash', NOW)).toBe(false);
    });

    it('says how long until an article fits again, as the hour’s requests age out', () => {
        const usage = [
            { at: NOW - 50 * 60 * 1000, requests: { unsplash: 10 } },
            { at: NOW - 20 * 60 * 1000, requests: { unsplash: 25 } },
        ];
        // 35 used; room for one more article needs 32 or fewer: the oldest ten
        // leave the hour ten minutes from now.
        expect(secondsUntilRoom(usage, 'unsplash', NOW)).toBe(10 * 60);
        expect(secondsUntilRoom([], 'unsplash', NOW)).toBe(0);
        expect(secondsUntilRoom([{ at: NOW, requests: { pexels: 150 } }], 'pexels', NOW)).toBe(60 * 60);
    });
});
