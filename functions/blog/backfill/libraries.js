/**
 * The photo libraries' hourly limits, as the job that replaces older articles'
 * pictures spends them.
 *
 * Pexels allows 200 requests an hour per key; Unsplash, on a new (demo) key, 50,
 * its download events included. The daily article searches with the same keys,
 * so the job keeps to a budget well inside each limit (`HOURLY_BUDGET`, three
 * quarters of it or less), counted over the last hour from the articles it
 * changed: each records what it asked of each library
 * (`imageBackfill.libraryRequests`), so no other state is kept. An article is
 * searched only in the libraries with room for its searches; with none, the
 * round says how long to wait. Openverse states no hourly limit for these
 * requests, so only its refusal stops it.
 *
 * `meteredFetch` counts each library's requests for one article and notes a
 * library that refuses (429) or fails a search. A library that did is not asked
 * again in that round, nor for `REFUSAL_WAIT_SECONDS` after a refusal: its
 * requests answer 429 without leaving the server, and the article notes that
 * it went without it.
 */

const { PROVIDERS } = require('../media/imageProviders');

const HOUR_MS = 60 * 60 * 1000;

/** What each keyed library allows an hour, and the share this job may use. */
const HOURLY_LIMITS = Object.freeze({ pexels: 200, unsplash: 50 });
const HOURLY_BUDGET = Object.freeze({ pexels: 150, unsplash: 35 });

/** Photo searches per article in each library: two of the searches the AI wrote. */
const SEARCHES_PER_POST = 2;

/** The most one article asks of a keyed library: its searches, and Unsplash's download event. */
const MOST_PER_POST = Object.freeze({ pexels: SEARCHES_PER_POST, unsplash: SEARCHES_PER_POST + 1 });

/** The libraries that need a key, and every library, in the order articles try them. */
const KEYED = Object.freeze(['pexels', 'unsplash']);
const LIBRARIES = Object.freeze(PROVIDERS.map((provider) => provider.id));

/** How long a library that refused (429), or failed in a round, is left alone. */
const REFUSAL_WAIT_SECONDS = 15 * 60;

const API_HOSTS = new Map(PROVIDERS.map((provider) => [new URL(provider.searchUrl).hostname, provider.id]));
const SEARCH_ADDRESSES = new Set(PROVIDERS.map((provider) => {
    const url = new URL(provider.searchUrl);
    return `${url.origin}${url.pathname}`;
}));

function parsed(url) {
    try {
        return new URL(String(url));
    } catch {
        return null;
    }
}

/** The library whose API a request goes to, or null (an image host, anything else). */
function libraryOf(url) {
    return API_HOSTS.get(parsed(url)?.hostname) || null;
}

/** Whether a request is one of the libraries' searches, not a small copy or a download event. */
function isSearch(url) {
    const address = parsed(url);
    return Boolean(address) && SEARCH_ADDRESSES.has(`${address.origin}${address.pathname}`);
}

const count = (value) => (Number.isInteger(value) && value > 0 ? value : 0);

/** A record of no requests. */
function noRequests() {
    return Object.fromEntries(LIBRARIES.map((library) => [library, 0]));
}

/**
 * A fetch for one article that counts what it asks of each library.
 *
 * @param {{ fetchImpl?: Function, closed: Set<string> }} options `closed`: the
 *   libraries this round does not ask
 * @returns {{ fetch: Function, requests: object, trouble: Map<string, 'limited'|'failed'>,
 *   skipped: Set<string> }} `trouble`, the libraries that refused or failed a
 *   search; `skipped`, the closed ones the article would have asked
 */
function meteredFetch({ fetchImpl, closed }) {
    const doFetch = fetchImpl || globalThis.fetch;
    const requests = noRequests();
    const trouble = new Map();
    const skipped = new Set();
    const failed = (library) => {
        if (!trouble.has(library)) trouble.set(library, 'failed');
    };

    const fetchFn = async (url, init) => {
        const library = libraryOf(url);
        if (!library) return doFetch(url, init);
        if (closed.has(library)) {
            skipped.add(library);
            return new Response(null, { status: 429 });
        }
        requests[library] += 1;
        let response;
        try {
            response = await doFetch(url, init);
        } catch (error) {
            if (isSearch(url)) failed(library);
            throw error;
        }
        // A refusal on any request means the library is limiting us; a missing
        // small copy is one photo's problem, not the library's.
        if (response?.status === 429) trouble.set(library, 'limited');
        else if (!response?.ok && isSearch(url)) failed(library);
        return response;
    };

    return {
        fetch: fetchFn, requests, trouble, skipped,
    };
}

/** What each keyed library was asked in the hour before `now`. */
function usedInLastHour(usage, now) {
    const used = { pexels: 0, unsplash: 0 };
    for (const entry of usage) {
        if (!(entry.at > now - HOUR_MS)) continue;
        for (const library of KEYED) used[library] += count(entry.requests?.[library]);
    }
    return used;
}

/** Whether one more article fits a library's budget for the last hour. */
function hasRoom(usage, library, now) {
    return usedInLastHour(usage, now)[library] + MOST_PER_POST[library] <= HOURLY_BUDGET[library];
}

/** Seconds until one more article fits a library's budget, as the hour's requests age out. */
function secondsUntilRoom(usage, library, now) {
    const room = HOURLY_BUDGET[library] - MOST_PER_POST[library];
    const entries = usage
        .filter((entry) => entry.at > now - HOUR_MS && count(entry.requests?.[library]) > 0)
        .sort((a, b) => a.at - b.at);
    let used = entries.reduce((sum, entry) => sum + count(entry.requests[library]), 0);
    if (used <= room) return 0;
    for (const entry of entries) {
        used -= count(entry.requests[library]);
        if (used <= room) return Math.max(1, Math.ceil((entry.at + HOUR_MS - now) / 1000));
    }
    return HOUR_MS / 1000;
}

module.exports = {
    HOUR_MS,
    HOURLY_LIMITS,
    HOURLY_BUDGET,
    SEARCHES_PER_POST,
    MOST_PER_POST,
    KEYED,
    LIBRARIES,
    REFUSAL_WAIT_SECONDS,
    libraryOf,
    isSearch,
    noRequests,
    meteredFetch,
    usedInLastHour,
    hasRoom,
    secondsUntilRoom,
};
