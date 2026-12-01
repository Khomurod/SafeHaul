/**
 * The photo libraries (`blog/media/imageProviders.js`): what each search asks
 * for, what a result must carry to be a candidate, and the credit and licence
 * each candidate brings.
 *
 * Every fetch is a stand-in: no test contacts Pexels, Unsplash or Openverse.
 */

const media = require('../../blog/media/imageProviders');

const pexels = media.PROVIDERS_BY_ID.get('pexels');
const unsplash = media.PROVIDERS_BY_ID.get('unsplash');
const openverse = media.PROVIDERS_BY_ID.get('openverse');

const UTM = 'utm_source=safehaul&utm_medium=referral';

function pexelsPhoto(id, extra = {}) {
    return {
        id,
        url: `https://www.pexels.com/photo/semi-truck-${id}/`,
        photographer: 'Dana Driver',
        photographer_url: 'https://www.pexels.com/@dana',
        alt: 'Red semi truck on an interstate',
        src: {
            original: `https://images.pexels.com/photos/${id}/pexels-photo-${id}.jpeg`,
            large: `https://images.pexels.com/photos/${id}/pexels-photo-${id}.jpeg?auto=compress&h=650&w=940`,
            medium: `https://images.pexels.com/photos/${id}/pexels-photo-${id}.jpeg?auto=compress&h=350`,
            landscape: `https://images.pexels.com/photos/${id}/pexels-photo-${id}.jpeg?auto=compress&fit=crop&h=627&w=1200`,
        },
        ...extra,
    };
}

function unsplashPhoto(id, extra = {}) {
    return {
        id,
        alt_description: 'school bus parked on a road',
        user: { name: 'Sam Lens', links: { html: 'https://unsplash.com/@samlens' } },
        urls: {
            regular: `https://images.unsplash.com/photo-${id}?ixid=abc&fm=jpg&w=1080`,
            small: `https://images.unsplash.com/photo-${id}?ixid=abc&fm=jpg&w=400`,
        },
        links: {
            html: `https://unsplash.com/photos/${id}`,
            download_location: `https://api.unsplash.com/photos/${id}/download?ixid=abc`,
        },
        ...extra,
    };
}

function openverseItem(id, extra = {}) {
    return {
        id,
        title: 'Kenworth at the scales',
        url: `https://live.staticflickr.com/65535/${id}.jpg`,
        foreign_landing_url: `https://www.flickr.com/photos/someone/${id}`,
        thumbnail: `https://api.openverse.org/v1/images/${id}/thumb/`,
        creator: 'someone',
        creator_url: 'https://www.flickr.com/photos/someone',
        license: 'by',
        license_version: '2.0',
        license_url: 'https://creativecommons.org/licenses/by/2.0/',
        mature: false,
        ...extra,
    };
}

describe('what each search asks for', () => {
    const params = (provider) => Object.fromEntries(new URL(media.buildSearchUrl(provider, 'US school bus')).searchParams);

    it('asks Pexels for several landscape results', () => {
        expect(params(pexels)).toEqual({ query: 'US school bus', per_page: '5', orientation: 'landscape' });
    });

    it("asks Unsplash for several landscape results under its strict content filter", () => {
        expect(params(unsplash)).toEqual({
            query: 'US school bus', per_page: '5', orientation: 'landscape', content_filter: 'high',
        });
    });

    it('asks Openverse for several wide photographs, commercially usable and modifiable only', () => {
        expect(params(openverse)).toEqual({
            q: 'US school bus',
            page_size: '5',
            license_type: 'commercial,modification',
            category: 'photograph',
            aspect_ratio: 'wide',
        });
    });

    it("sends each library its own key, in its own form, and treats a failed search as no results", async () => {
        const seen = [];
        const fetchImpl = async (url, init) => {
            seen.push({ host: new URL(url).hostname, auth: init.headers.Authorization });
            return new Response(JSON.stringify({ photos: [pexelsPhoto(1)], results: [] }), { headers: { 'content-type': 'application/json' } });
        };
        await media.searchPhotos(pexels, 'truck', { credentials: { apiKey: 'pexels-key' }, fetchImpl });
        await media.searchPhotos(unsplash, 'truck', { credentials: { accessKey: 'unsplash-key' }, fetchImpl });
        await media.searchPhotos(openverse, 'truck', { credentials: {}, fetchImpl });
        expect(seen).toEqual([
            { host: 'api.pexels.com', auth: 'pexels-key' },
            { host: 'api.unsplash.com', auth: 'Client-ID unsplash-key' },
            { host: 'api.openverse.org', auth: undefined },
        ]);

        expect(await media.searchPhotos(pexels, 'truck', {
            credentials: { apiKey: 'k' }, fetchImpl: async () => new Response('', { status: 429 }),
        })).toEqual([]);
        expect(await media.searchPhotos(pexels, 'truck', {
            credentials: { apiKey: 'k' }, fetchImpl: async () => { throw new Error('offline'); },
        })).toEqual([]);
    });
});

describe('Pexels results', () => {
    it('become candidates in its order, with the whole photo, a small copy of it to check, and the credit Pexels asks for', () => {
        const candidates = media.normalizePexels({ photos: [pexelsPhoto(7), pexelsPhoto(8)] }, pexels);
        expect(candidates.map((candidate) => candidate.key)).toEqual(['pexels:7', 'pexels:8']);

        const [first] = candidates;
        expect(first.thumbnailUrl).toBe('https://images.pexels.com/photos/7/pexels-photo-7.jpeg?auto=compress&h=350');
        expect(first.caption).toBe('Red semi truck on an interstate');
        expect(first.record).toEqual({
            provider: 'pexels',
            photoId: '7',
            sourceUrl: 'https://www.pexels.com/photo/semi-truck-7/',
            // The whole photo the check saw, not the 1200×627 crop, which could cut its subject off.
            imageUrl: 'https://images.pexels.com/photos/7/pexels-photo-7.jpeg?auto=compress&h=650&w=940',
            creator: 'Dana Driver',
            creatorUrl: 'https://www.pexels.com/@dana',
            providerName: 'Pexels',
            providerUrl: 'https://www.pexels.com',
            licenceName: 'Pexels License',
            licenceUrl: 'https://www.pexels.com/license/',
            attributionText: 'Photo by Dana Driver on Pexels',
            altText: 'Red semi truck on an interstate',
            hosted: false,
            attributionRequired: false,
            allowsHosting: true,
        });
        expect(media.isLicenceComplete(first.record)).toBe(true);
    });

    it('drops a result with no id, no page, or an image off Pexels’ own host', () => {
        const candidates = media.normalizePexels({
            photos: [
                pexelsPhoto(undefined),
                pexelsPhoto(2, { url: 'javascript:alert(1)' }),
                pexelsPhoto(3, { src: { large: 'https://elsewhere.example/3.jpg', medium: 'https://elsewhere.example/3m.jpg' } }),
                pexelsPhoto(4),
            ],
        }, pexels);
        expect(candidates.map((candidate) => candidate.key)).toEqual(['pexels:4']);
        expect(media.normalizePexels({}, pexels)).toEqual([]);
    });
});

describe('Unsplash results', () => {
    it('carry the referral parameters on every link back, and keep the download event address', () => {
        const [candidate] = media.normalizeUnsplash({ results: [unsplashPhoto('abc-1')] }, unsplash);

        expect(candidate.key).toBe('unsplash:abc-1');
        expect(candidate.thumbnailUrl).toBe('https://images.unsplash.com/photo-abc-1?ixid=abc&fm=jpg&w=400');
        expect(candidate.downloadLocation).toBe('https://api.unsplash.com/photos/abc-1/download?ixid=abc');
        expect(candidate.record).toMatchObject({
            provider: 'unsplash',
            photoId: 'abc-1',
            // Hotlinked: the `urls` image the API delivered.
            imageUrl: 'https://images.unsplash.com/photo-abc-1?ixid=abc&fm=jpg&w=1080',
            sourceUrl: `https://unsplash.com/photos/abc-1?${UTM}`,
            creator: 'Sam Lens',
            creatorUrl: `https://unsplash.com/@samlens?${UTM}`,
            providerName: 'Unsplash',
            providerUrl: `https://unsplash.com/?${UTM}`,
            licenceName: 'Unsplash License',
            attributionText: 'Photo by Sam Lens on Unsplash',
            allowsHosting: false,
            attributionRequired: true,
        });
        expect(media.isLicenceComplete(candidate.record)).toBe(true);
    });

    it('skips Unsplash+ photos, which its licence does not cover, and any it could not report a download for', () => {
        const candidates = media.normalizeUnsplash({
            results: [
                unsplashPhoto('plus1', { premium: true }),
                unsplashPhoto('plus2', { plus: true }),
                unsplashPhoto('plus3', { urls: { regular: 'https://plus.unsplash.com/premium_photo-1?w=1080' } }),
                unsplashPhoto('nodl', { links: { html: 'https://unsplash.com/photos/nodl' } }),
                unsplashPhoto('baddl', { links: { html: 'https://unsplash.com/photos/baddl', download_location: 'https://evil.example/dl' } }),
                unsplashPhoto('plain', { links: { html: 'https://unsplash.com/photos/plain', download_location: 'http://api.unsplash.com/photos/plain/download' } }),
                unsplashPhoto('ok'),
            ],
        }, unsplash);
        expect(candidates.map((candidate) => candidate.key)).toEqual(['unsplash:ok']);
    });
});

describe('Openverse results', () => {
    it("keep the item's own Creative Commons deed and version, its creator's page, and the thumbnail service", () => {
        const [candidate] = media.normalizeOpenverse({ results: [openverseItem('0aff3595-8168')] }, openverse);
        expect(candidate.thumbnailUrl).toBe('https://api.openverse.org/v1/images/0aff3595-8168/thumb/');
        expect(candidate.record).toMatchObject({
            provider: 'openverse',
            photoId: '0aff3595-8168',
            imageUrl: 'https://live.staticflickr.com/65535/0aff3595-8168.jpg',
            sourceUrl: 'https://www.flickr.com/photos/someone/0aff3595-8168',
            creatorUrl: 'https://www.flickr.com/photos/someone',
            licenceName: 'CC BY 2.0',
            licenceUrl: 'https://creativecommons.org/licenses/by/2.0/',
            attributionText: '"Kenworth at the scales" by someone, licensed CC BY 2.0',
            providerName: null,
        });
        expect(media.isLicenceComplete(candidate.record)).toBe(true);
    });

    it('falls back to the known deed when the stated one is not a Creative Commons address', () => {
        const [candidate] = media.normalizeOpenverse({
            results: [openverseItem('a1', { license: 'by-sa', license_version: '', license_url: 'https://evil.example/licence' })],
        }, openverse);
        expect(candidate.record.licenceName).toBe('CC BY-SA');
        expect(candidate.record.licenceUrl).toBe('https://creativecommons.org/licenses/by-sa/4.0/');
    });

    it("links a versioned licence's own deed when the item states none", () => {
        const [candidate] = media.normalizeOpenverse({
            results: [openverseItem('a1', { license: 'by', license_version: '2.0', license_url: '' })],
        }, openverse);
        expect(candidate.record.licenceName).toBe('CC BY 2.0');
        expect(candidate.record.licenceUrl).toBe('https://creativecommons.org/licenses/by/2.0/');
    });

    it('rejects an unknown licence and work marked mature, rather than guessing', () => {
        expect(media.normalizeOpenverse({
            results: [openverseItem('a1', { license: 'by-nc' }), openverseItem('a2', { mature: true })],
        }, openverse)).toEqual([]);
    });

    it('rejects an original served over http, which an https page would show as a broken image', () => {
        expect(media.normalizeOpenverse({
            results: [openverseItem('a1', { url: 'http://farm1.staticflickr.com/1/a1.jpg' })],
        }, openverse)).toEqual([]);
    });
});

describe('the Unsplash download event', () => {
    it('is a GET to the chosen photo’s download address, with the access key', async () => {
        const calls = [];
        const fetchImpl = async (url, init) => {
            calls.push({ url, init });
            return new Response('{"url":"x"}', { status: 200 });
        };
        const tracked = await media.trackUnsplashDownload(
            'https://api.unsplash.com/photos/abc/download?ixid=abc', { accessKey: 'unsplash-key' }, { fetchImpl },
        );
        expect(tracked).toBe(true);
        expect(calls).toHaveLength(1);
        expect(calls[0].url).toBe('https://api.unsplash.com/photos/abc/download?ixid=abc');
        expect(calls[0].init.method).toBeUndefined();
        expect(calls[0].init.headers.Authorization).toBe('Client-ID unsplash-key');
        expect(calls[0].init.redirect).toBe('error');
        // Only the status matters: the body is released, not left unread.
        expect(calls[0].init.signal.aborted).toBe(true);
    });

    it('goes nowhere but Unsplash’s API, needs the key, and never throws', async () => {
        const fetchImpl = jest.fn(async () => new Response('', { status: 200 }));
        expect(await media.trackUnsplashDownload('https://evil.example/photos/abc/download', { accessKey: 'k' }, { fetchImpl })).toBe(false);
        // The key never travels over plain http.
        expect(await media.trackUnsplashDownload('http://api.unsplash.com/photos/abc/download', { accessKey: 'k' }, { fetchImpl })).toBe(false);
        expect(await media.trackUnsplashDownload('https://api.unsplash.com/photos/abc/download', {}, { fetchImpl })).toBe(false);
        expect(fetchImpl).not.toHaveBeenCalled();

        expect(await media.trackUnsplashDownload('https://api.unsplash.com/photos/abc/download', { accessKey: 'k' }, {
            fetchImpl: async () => { throw new Error('offline'); },
        })).toBe(false);
        expect(await media.trackUnsplashDownload('https://api.unsplash.com/photos/abc/download', { accessKey: 'k' }, {
            fetchImpl: async () => new Response('', { status: 403 }),
        })).toBe(false);
        const hanging = (_url, init) => new Promise((_resolve, reject) => {
            init.signal.addEventListener('abort', () => reject(new Error('aborted')));
        });
        expect(await media.trackUnsplashDownload('https://api.unsplash.com/photos/abc/download', { accessKey: 'k' }, {
            fetchImpl: hanging, timeoutMs: 10,
        })).toBe(false);
    });
});

describe('referral links', () => {
    it("add Unsplash's parameters, keeping a link's own query", () => {
        expect(media.withReferral('https://unsplash.com/photos/abc?x=1'))
            .toBe(`https://unsplash.com/photos/abc?x=1&${UTM}`);
        expect(media.withReferral('javascript:alert(1)')).toBeNull();
    });
});
