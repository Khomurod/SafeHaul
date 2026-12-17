/**
 * Legally-licensed article images: the photo libraries, what their searches
 * return, and the licence every stored photo carries.
 *
 * The rule this module exists to enforce: SafeHaul never takes an image from a
 * news article or an arbitrary website. Images come only from providers whose
 * public API grants a licence for this use, and every stored image carries the
 * attribution that licence requires.
 *
 * Three providers, each with its own obligations honoured here:
 *  - **Pexels** — free to use; its API guidelines ask for a link to Pexels and
 *    a credit to the photographer linking the photo's page, which the article
 *    page renders from `sourceUrl`, `creatorUrl` and `providerUrl`.
 *  - **Unsplash** — requires photographer and Unsplash attribution with links
 *    that carry `utm_source=safehaul&utm_medium=referral`, hotlinking the
 *    delivered `urls` image rather than re-hosting it (`allowsHosting: false`),
 *    and a request to the photo's `download_location` once SafeHaul chooses it
 *    (`trackUnsplashDownload`). Unsplash+ photos, which that licence does not
 *    cover, are skipped.
 *  - **Openverse** — an index of openly-licensed work. The licence varies per
 *    item, so the specific licence and its URL are stored per image, and items
 *    whose licence we cannot identify are rejected.
 *
 * Which photo an article gets, if any, is decided in `./pickImage.js`: several
 * results are looked at by an AI, and none is used unseen. When nothing fits,
 * an approved local SafeHaul image is used. Filling a publication day is never
 * a reason to publish an image we do not have the right to use.
 */

const { cleanText: text, safeUrl } = require('../pipeline/sanitize');

const FETCH_TIMEOUT_MS = 10000;

/** How long the Unsplash download event may take. Its failure changes nothing. */
const DOWNLOAD_EVENT_TIMEOUT_MS = 5000;

/** Results asked of each search: enough to choose from after repeats are dropped. */
const RESULTS_PER_SEARCH = 5;

/** Unsplash asks for these on every link back to it. */
const REFERRAL = Object.freeze({ utm_source: 'safehaul', utm_medium: 'referral' });

/** A link with Unsplash's referral parameters added, or null for an unsafe one. */
function withReferral(value) {
    const safe = safeUrl(value);
    if (!safe) return null;
    const url = new URL(safe);
    for (const [name, setting] of Object.entries(REFERRAL)) url.searchParams.set(name, setting);
    return url.toString();
}

const PROVIDERS = Object.freeze([
    {
        id: 'pexels',
        displayName: 'Pexels',
        priority: 1,
        searchUrl: 'https://api.pexels.com/v1/search',
        // Pexels authenticates with a bare key in the Authorization header,
        // not a bearer token.
        authHeader: (credentials) => ({ Authorization: credentials.apiKey }),
        secretFields: [{ name: 'apiKey', label: 'API key', description: 'Pexels API key from pexels.com/api.' }],
        licenceName: 'Pexels License',
        licenceUrl: 'https://www.pexels.com/license/',
        homeUrl: 'https://www.pexels.com',
        allowsHosting: true,
        attributionRequired: false,
    },
    {
        id: 'unsplash',
        displayName: 'Unsplash',
        priority: 2,
        searchUrl: 'https://api.unsplash.com/search/photos',
        authHeader: (credentials) => ({ Authorization: `Client-ID ${credentials.accessKey}` }),
        secretFields: [{ name: 'accessKey', label: 'Access key', description: 'Unsplash application access key.' }],
        licenceName: 'Unsplash License',
        licenceUrl: 'https://unsplash.com/license',
        homeUrl: withReferral('https://unsplash.com/'),
        // Unsplash requires serving the URL they deliver, so SafeHaul must not
        // copy the file into its own storage.
        allowsHosting: false,
        attributionRequired: true,
    },
    {
        id: 'openverse',
        displayName: 'Openverse',
        priority: 3,
        searchUrl: 'https://api.openverse.org/v1/images/',
        // Openverse serves anonymous requests; a token raises the rate limit.
        authHeader: (credentials) => (
            credentials.accessToken ? { Authorization: `Bearer ${credentials.accessToken}` } : {}
        ),
        secretFields: [{ name: 'accessToken', label: 'Access token (optional)', description: 'Openverse API token; raises the anonymous rate limit.' }],
        licenceName: null, // Per-item; resolved from the response.
        licenceUrl: null,
        homeUrl: null,
        allowsHosting: false,
        attributionRequired: true,
    },
]);

const PROVIDERS_BY_ID = new Map(PROVIDERS.map((provider) => [provider.id, provider]));

/**
 * The approved local fallback. Committed to the landing site, so it is always
 * available and unambiguously ours.
 */
const FALLBACK_IMAGE = Object.freeze({
    provider: 'safehaul-local',
    sourceUrl: 'https://safehaul.io/news',
    imageUrl: '/assets/images/news-fallback.svg',
    creator: 'SafeHaul',
    licenceName: 'SafeHaul owned asset',
    licenceUrl: 'https://safehaul.io/news',
    attributionText: 'Illustration by SafeHaul',
    altText: 'SafeHaul News and Insights',
    hosted: true,
});

/** Openverse licence codes we accept, with the canonical deed URL. */
const OPENVERSE_LICENCES = Object.freeze({
    'cc0': { name: 'CC0 1.0', url: 'https://creativecommons.org/publicdomain/zero/1.0/' },
    'pdm': { name: 'Public Domain Mark', url: 'https://creativecommons.org/publicdomain/mark/1.0/' },
    'by': { name: 'CC BY', url: 'https://creativecommons.org/licenses/by/4.0/' },
    'by-sa': { name: 'CC BY-SA', url: 'https://creativecommons.org/licenses/by-sa/4.0/' },
});

function hostOf(url) {
    try {
        return new URL(url).hostname.toLowerCase();
    } catch {
        return '';
    }
}

/** Whether an address is Unsplash's API over https, the only place its key may go. */
function isUnsplashApi(url) {
    return typeof url === 'string' && url.startsWith('https://') && hostOf(url) === 'api.unsplash.com';
}

/** A provider's photo id as a short string, or null. */
function idOf(value) {
    const id = text(value, 80);
    return /^[A-Za-z0-9_-]+$/.test(id) ? id : null;
}

/** The fields every photo record carries, whichever library it came from. */
function photoRecord(provider, fields) {
    return {
        provider: provider.id,
        hosted: false,
        attributionRequired: provider.attributionRequired,
        allowsHosting: provider.allowsHosting,
        ...fields,
    };
}

function pexelsPhoto(photo, provider) {
    const photoId = idOf(photo?.id);
    // The whole photo, as the check saw it in `medium`: a crop could cut off
    // the subject it approved.
    const imageUrl = safeUrl(photo?.src?.large || photo?.src?.original);
    const sourceUrl = safeUrl(photo?.url);
    if (!photoId || !imageUrl || !sourceUrl || hostOf(imageUrl) !== 'images.pexels.com') return null;

    const creator = text(photo.photographer, 120) || 'Unknown';
    return {
        key: `${provider.id}:${photoId}`,
        thumbnailUrl: safeUrl(photo.src?.medium || photo.src?.small),
        caption: text(photo.alt, 160),
        record: photoRecord(provider, {
            photoId,
            sourceUrl,
            imageUrl,
            creator,
            creatorUrl: safeUrl(photo.photographer_url),
            providerName: provider.displayName,
            providerUrl: provider.homeUrl,
            licenceName: provider.licenceName,
            licenceUrl: provider.licenceUrl,
            attributionText: `Photo by ${creator} on Pexels`,
            altText: text(photo.alt, 200) || null,
        }),
    };
}

function unsplashPhoto(photo, provider) {
    // Unsplash+ photos are licensed to its subscribers, not under the Unsplash
    // License, so they are not ours to use.
    if (photo?.premium === true || photo?.plus === true) return null;
    const photoId = idOf(photo?.id);
    const imageUrl = safeUrl(photo?.urls?.regular || photo?.urls?.full);
    const pageUrl = safeUrl(photo?.links?.html);
    const downloadLocation = safeUrl(photo?.links?.download_location);
    // No download event, no compliant use: the photo is skipped. The event
    // carries the access key, so only to Unsplash's API, and only over https.
    if (!photoId || !imageUrl || !pageUrl || hostOf(imageUrl) !== 'images.unsplash.com'
        || !isUnsplashApi(downloadLocation)) return null;

    const creator = text(photo.user?.name, 120) || 'Unknown';
    const description = photo.alt_description || photo.description;
    const profile = safeUrl(photo.user?.links?.html);
    return {
        key: `${provider.id}:${photoId}`,
        thumbnailUrl: safeUrl(photo.urls?.small || photo.urls?.thumb),
        caption: text(description, 160),
        downloadLocation,
        record: photoRecord(provider, {
            photoId,
            sourceUrl: withReferral(pageUrl),
            imageUrl,
            creator,
            creatorUrl: profile ? withReferral(profile) : null,
            providerName: provider.displayName,
            providerUrl: provider.homeUrl,
            licenceName: provider.licenceName,
            licenceUrl: provider.licenceUrl,
            attributionText: `Photo by ${creator} on Unsplash`,
            altText: text(description, 200) || null,
        }),
    };
}

/**
 * The licence an Openverse item states. Its own deed URL is kept when it is a
 * Creative Commons deed, so a CC BY 2.0 photo links the 2.0 deed rather than
 * the 4.0 one.
 */
function openverseLicence(item) {
    const known = OPENVERSE_LICENCES[String(item?.license || '').toLowerCase()];
    if (!known) return null;
    const code = String(item.license).toLowerCase();
    const version = text(item.license_version, 8);
    const versioned = ['by', 'by-sa'].includes(code) && /^\d\.\d$/.test(version);
    // Without a stated deed, a versioned licence links its own version's deed,
    // so the name and the link never disagree.
    const ownDeed = versioned ? `https://creativecommons.org/licenses/${code}/${version}/` : known.url;
    const stated = safeUrl(item.license_url);
    const deed = stated && stated.startsWith('https://creativecommons.org/') ? stated : ownDeed;
    return { name: versioned ? `${known.name} ${version}` : known.name, url: deed };
}

function openverseItem(item, provider) {
    // The licence varies per item, so an item whose licence we do not
    // recognise is rejected rather than guessed at.
    const licence = openverseLicence(item);
    if (!licence || item.mature === true) return null;

    const photoId = idOf(item.id);
    const imageUrl = safeUrl(item.url);
    const sourceUrl = safeUrl(item.foreign_landing_url || item.url);
    // The page hotlinks the original, so an http one would be blocked on an
    // https page and show as a broken image.
    if (!photoId || !imageUrl || !sourceUrl || !imageUrl.startsWith('https://')) return null;

    const creator = text(item.creator, 120) || 'Unknown';
    return {
        key: `${provider.id}:${photoId}`,
        thumbnailUrl: safeUrl(item.thumbnail),
        caption: text(item.title, 160),
        record: photoRecord(provider, {
            photoId,
            sourceUrl,
            imageUrl,
            creator,
            creatorUrl: safeUrl(item.creator_url),
            providerName: null,
            providerUrl: null,
            licenceName: licence.name,
            licenceUrl: licence.url,
            attributionText: `"${text(item.title, 120) || 'Untitled'}" by ${creator}, licensed ${licence.name}`,
            altText: text(item.title, 200) || null,
        }),
    };
}

/**
 * Each search's usable results, in the library's order, as candidates:
 * `{ key, thumbnailUrl, caption, record, downloadLocation? }`. `record` is the
 * image record an article stores if the photo is chosen.
 */
function normalizePexels(payload, provider) {
    const photos = Array.isArray(payload?.photos) ? payload.photos : [];
    return photos.map((photo) => pexelsPhoto(photo, provider)).filter(Boolean);
}

function normalizeUnsplash(payload, provider) {
    const photos = Array.isArray(payload?.results) ? payload.results : [];
    return photos.map((photo) => unsplashPhoto(photo, provider)).filter(Boolean);
}

function normalizeOpenverse(payload, provider) {
    const items = Array.isArray(payload?.results) ? payload.results : [];
    return items.map((item) => openverseItem(item, provider)).filter(Boolean);
}

const NORMALIZERS = Object.freeze({
    pexels: normalizePexels,
    unsplash: normalizeUnsplash,
    openverse: normalizeOpenverse,
});

function buildSearchUrl(provider, query) {
    const url = new URL(provider.searchUrl);
    if (provider.id === 'openverse') {
        url.searchParams.set('q', query);
        url.searchParams.set('page_size', String(RESULTS_PER_SEARCH));
        // Ask Openverse for commercially-usable, modifiable work only.
        url.searchParams.set('license_type', 'commercial,modification');
        url.searchParams.set('category', 'photograph');
        url.searchParams.set('aspect_ratio', 'wide');
    } else {
        url.searchParams.set('query', query);
        url.searchParams.set('per_page', String(RESULTS_PER_SEARCH));
        url.searchParams.set('orientation', 'landscape');
        // Unsplash's stricter safety filter.
        if (provider.id === 'unsplash') url.searchParams.set('content_filter', 'high');
    }
    return url.toString();
}

async function getJson(url, headers, fetchImpl) {
    const doFetch = fetchImpl || globalThis.fetch;
    if (typeof doFetch !== 'function') return null;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
        const response = await doFetch(url, {
            headers: { Accept: 'application/json', ...headers },
            signal: controller.signal,
        });
        if (!response.ok) return null;
        return await response.json();
    } catch {
        return null;
    } finally {
        clearTimeout(timer);
    }
}

/**
 * One search of one library. Never throws: a library that fails or refuses
 * answers with no candidates, and the others still count.
 *
 * @returns {Promise<object[]>} candidates, in the library's order
 */
async function searchPhotos(provider, query, { credentials = {}, fetchImpl } = {}) {
    const payload = await getJson(buildSearchUrl(provider, query), provider.authHeader(credentials || {}), fetchImpl);
    return payload ? NORMALIZERS[provider.id](payload, provider) : [];
}

/**
 * Tells Unsplash its photo was chosen, as its API guidelines require of a
 * "download": a GET to the photo's `download_location` with the access key.
 * Server-side, short, and never fatal: the photo is used either way.
 *
 * @returns {Promise<boolean>} whether Unsplash acknowledged it
 */
async function trackUnsplashDownload(downloadLocation, credentials, { fetchImpl, timeoutMs = DOWNLOAD_EVENT_TIMEOUT_MS } = {}) {
    const url = safeUrl(downloadLocation);
    if (!isUnsplashApi(url) || !credentials?.accessKey) return false;
    const doFetch = fetchImpl || globalThis.fetch;
    if (typeof doFetch !== 'function') return false;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const response = await doFetch(url, {
            headers: { Accept: 'application/json', ...PROVIDERS_BY_ID.get('unsplash').authHeader(credentials) },
            redirect: 'error',
            signal: controller.signal,
        });
        return Boolean(response?.ok);
    } catch {
        return false;
    } finally {
        clearTimeout(timer);
        // Only the status matters; the body is released, not left unread.
        controller.abort();
    }
}

/**
 * Whether an image record carries everything a licence audit would ask for.
 * The pipeline refuses to publish an image that fails this.
 */
function isLicenceComplete(image) {
    return Boolean(
        image
        && image.provider
        && image.imageUrl
        && image.sourceUrl
        && image.creator
        && image.licenceName
        && image.licenceUrl
        && image.attributionText
        && image.altText,
    );
}

module.exports = {
    PROVIDERS,
    PROVIDERS_BY_ID,
    FALLBACK_IMAGE,
    OPENVERSE_LICENCES,
    RESULTS_PER_SEARCH,
    REFERRAL,
    withReferral,
    isLicenceComplete,
    buildSearchUrl,
    searchPhotos,
    trackUnsplashDownload,
    normalizePexels,
    normalizeUnsplash,
    normalizeOpenverse,
};
