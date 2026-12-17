/**
 * Small copies of candidate photos, for the AI that judges them.
 *
 * The photo check is sent each photo itself, as a base64 image. A search API
 * hands back addresses SafeHaul did not choose, so fetching one is held to
 * narrow rules: https only, only the photo libraries' own image hosts below, no
 * redirects, a short timeout, an image content type, and at most
 * `MAX_THUMBNAIL_BYTES` read, counted as the bytes arrive rather than trusted
 * from a header. The file's own first bytes must say JPEG, PNG or WebP as well,
 * whatever its header claims. A thumbnail that fails any of these is skipped,
 * and so is its photo: an unseen photo is never published.
 *
 * Nothing here is stored. The page shows the library's own image address.
 */

/** The image hosts of Pexels, Unsplash and Openverse's thumbnail service. */
const ALLOWED_IMAGE_HOSTS = Object.freeze(['images.pexels.com', 'images.unsplash.com', 'api.openverse.org']);

/** About 1.5 MB. The renditions asked for are a few tens of kilobytes. */
const MAX_THUMBNAIL_BYTES = 1536 * 1024;

const THUMBNAIL_TIMEOUT_MS = 8000;

const ACCEPTED_TYPES = Object.freeze(['image/jpeg', 'image/png', 'image/webp']);

/** Whether an address is one SafeHaul may download a thumbnail from. */
function isAllowedImageUrl(value) {
    if (typeof value !== 'string' || value.length > 2000) return false;
    let url;
    try {
        url = new URL(value);
    } catch {
        return false;
    }
    return url.protocol === 'https:'
        && !url.username
        && !url.password
        && url.port === ''
        && ALLOWED_IMAGE_HOSTS.includes(url.hostname.toLowerCase());
}

/** The image type the bytes themselves declare, or null. */
function sniffImageType(bytes) {
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
    const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    if (bytes.length >= png.length && png.every((byte, index) => bytes[index] === byte)) return 'image/png';
    if (bytes.length >= 12
        && bytes.subarray(0, 4).toString('latin1') === 'RIFF'
        && bytes.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
    return null;
}

/**
 * The body, or null once it passes `maxBytes`. Read chunk by chunk where the
 * response is a stream, so a body that lies about its length, or sends none,
 * is cut off at the cap instead of held in memory whole.
 */
async function readCapped(response, maxBytes) {
    const reader = typeof response.body?.getReader === 'function' ? response.body.getReader() : null;
    if (!reader) {
        const whole = Buffer.from(await response.arrayBuffer());
        return whole.length > maxBytes ? null : whole;
    }
    const chunks = [];
    let total = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
            await reader.cancel().catch(() => {});
            return null;
        }
        chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks, total);
}

/**
 * Downloads one thumbnail as a base64 data URL.
 *
 * @param {string} url
 * @param {object} [options]
 * @returns {Promise<{ ok: true, dataUrl: string, contentType: string, bytes: number }
 *   | { ok: false, reason: string }>} never throws
 */
async function fetchThumbnail(url, {
    fetchImpl, timeoutMs = THUMBNAIL_TIMEOUT_MS, maxBytes = MAX_THUMBNAIL_BYTES,
} = {}) {
    if (!isAllowedImageUrl(url)) return { ok: false, reason: 'host_not_allowed' };
    const doFetch = fetchImpl || globalThis.fetch;
    if (typeof doFetch !== 'function') return { ok: false, reason: 'fetch_failed' };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const response = await doFetch(url, {
            headers: { Accept: ACCEPTED_TYPES.join(',') },
            // A redirect could lead anywhere; the host was checked, so stay on it.
            redirect: 'error',
            signal: controller.signal,
        });
        if (!response?.ok) return { ok: false, reason: 'http_error' };

        const declared = String(response.headers?.get?.('content-type') || '').split(';')[0].trim().toLowerCase();
        if (!ACCEPTED_TYPES.includes(declared)) return { ok: false, reason: 'not_an_image' };
        const length = Number(response.headers?.get?.('content-length'));
        if (Number.isFinite(length) && length > maxBytes) return { ok: false, reason: 'too_large' };

        const bytes = await readCapped(response, maxBytes);
        if (!bytes) return { ok: false, reason: 'too_large' };
        const contentType = sniffImageType(bytes);
        if (!contentType) return { ok: false, reason: 'not_an_image' };

        return {
            ok: true,
            contentType,
            bytes: bytes.length,
            dataUrl: `data:${contentType};base64,${bytes.toString('base64')}`,
        };
    } catch {
        return { ok: false, reason: controller.signal.aborted ? 'timeout' : 'fetch_failed' };
    } finally {
        clearTimeout(timer);
        // A refused download (an error status, another type, a body over the
        // cap) is released now, not left to garbage collection; after a body
        // read to the end this does nothing.
        controller.abort();
    }
}

module.exports = {
    ALLOWED_IMAGE_HOSTS,
    MAX_THUMBNAIL_BYTES,
    THUMBNAIL_TIMEOUT_MS,
    ACCEPTED_TYPES,
    isAllowedImageUrl,
    sniffImageType,
    fetchThumbnail,
};
