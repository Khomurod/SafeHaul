/**
 * Thumbnails for the photo check (`blog/media/thumbnails.js`): where SafeHaul
 * may download from, how much, and what counts as an image.
 *
 * Every fetch is a stand-in: no test contacts a photo library.
 */

const {
    ALLOWED_IMAGE_HOSTS, MAX_THUMBNAIL_BYTES, isAllowedImageUrl, sniffImageType, fetchThumbnail,
} = require('../../blog/media/thumbnails');

const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
const WEBP_BYTES = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x24, 0, 0, 0]), Buffer.from('WEBPVP8 ')]);

const PEXELS_THUMB = 'https://images.pexels.com/photos/1/pexels-photo-1.jpeg?auto=compress&h=350';

/** A fetch that answers one image, and records what it was asked. */
function imageFetch(body, headers = { 'content-type': 'image/jpeg' }, status = 200) {
    const calls = [];
    const fetchImpl = async (url, init) => {
        calls.push({ url, init });
        return new Response(body, { status, headers });
    };
    return { fetchImpl, calls };
}

/** A body sent in chunks, with no length header, as a chunked response is. */
function streamedBody(chunks) {
    return new ReadableStream({
        start(controller) {
            for (const chunk of chunks) controller.enqueue(new Uint8Array(chunk));
            controller.close();
        },
    });
}

describe('where a thumbnail may come from', () => {
    it('is the photo libraries’ own image hosts, over https, and nowhere else', () => {
        expect(ALLOWED_IMAGE_HOSTS).toEqual(['images.pexels.com', 'images.unsplash.com', 'api.openverse.org']);
        expect(isAllowedImageUrl(PEXELS_THUMB)).toBe(true);
        expect(isAllowedImageUrl('https://images.unsplash.com/photo-1?w=400&fm=jpg')).toBe(true);
        expect(isAllowedImageUrl('https://api.openverse.org/v1/images/0aff3595-8168-440b-83ff-7a80b65dea42/thumb/')).toBe(true);

        for (const refused of [
            'http://images.pexels.com/photos/1.jpeg',
            'https://images.pexels.com.evil.example/a.jpg',
            'https://evil.example/images.pexels.com/a.jpg',
            'https://live.staticflickr.com/65535/1_a.jpg',
            'https://plus.unsplash.com/premium_photo-1?w=400',
            'https://user:pass@images.pexels.com/a.jpg',
            'https://images.pexels.com:8443/a.jpg',
            'https://169.254.169.254/latest/meta-data',
            'data:image/jpeg;base64,/9j/',
            'not a url',
            '',
            null,
        ]) {
            expect({ refused, allowed: isAllowedImageUrl(refused) }).toEqual({ refused, allowed: false });
        }
    });

    it('never fetches an address off that list', async () => {
        const { fetchImpl, calls } = imageFetch(JPEG_BYTES);
        expect(await fetchThumbnail('https://live.staticflickr.com/1.jpg', { fetchImpl }))
            .toEqual({ ok: false, reason: 'host_not_allowed' });
        expect(calls).toHaveLength(0);
    });

    it('refuses to follow a redirect, and asks only for the image types the check reads', async () => {
        const { fetchImpl, calls } = imageFetch(JPEG_BYTES);
        await fetchThumbnail(PEXELS_THUMB, { fetchImpl });
        expect(calls[0].init.redirect).toBe('error');
        expect(calls[0].init.headers.Accept).toBe('image/jpeg,image/png,image/webp');
        expect(calls[0].init.signal).toBeInstanceOf(AbortSignal);
    });
});

describe('what counts as a thumbnail', () => {
    it('is a JPEG, PNG or WebP by its own first bytes, returned as a data URL of that type', async () => {
        const jpeg = await fetchThumbnail(PEXELS_THUMB, imageFetch(JPEG_BYTES));
        expect(jpeg).toEqual({
            ok: true, contentType: 'image/jpeg', bytes: JPEG_BYTES.length,
            dataUrl: `data:image/jpeg;base64,${JPEG_BYTES.toString('base64')}`,
        });
        // The header said webp; the bytes say PNG, and the bytes win.
        const png = await fetchThumbnail(PEXELS_THUMB, imageFetch(PNG_BYTES, { 'content-type': 'image/webp' }));
        expect(png.dataUrl.startsWith('data:image/png;base64,')).toBe(true);
        expect(sniffImageType(WEBP_BYTES)).toBe('image/webp');
        expect(sniffImageType(Buffer.from('<html>'))).toBeNull();
    });

    it('refuses a body that is not an image, whatever its header says, and a header that is not an image', async () => {
        expect(await fetchThumbnail(PEXELS_THUMB, imageFetch(Buffer.from('<html>hello</html>'))))
            .toEqual({ ok: false, reason: 'not_an_image' });
        expect(await fetchThumbnail(PEXELS_THUMB, imageFetch(JPEG_BYTES, { 'content-type': 'text/html' })))
            .toEqual({ ok: false, reason: 'not_an_image' });
        expect(await fetchThumbnail(PEXELS_THUMB, imageFetch(JPEG_BYTES, { 'content-type': 'image/svg+xml' })))
            .toEqual({ ok: false, reason: 'not_an_image' });
    });

    it('is at most about 1.5 MB: a larger declared length is refused unread', async () => {
        expect(MAX_THUMBNAIL_BYTES).toBe(1536 * 1024);
        let read = false;
        const fetchImpl = async () => ({
            ok: true,
            headers: new Headers({ 'content-type': 'image/jpeg', 'content-length': String(MAX_THUMBNAIL_BYTES + 1) }),
            body: { getReader: () => { read = true; throw new Error('should not be read'); } },
        });
        expect(await fetchThumbnail(PEXELS_THUMB, { fetchImpl })).toEqual({ ok: false, reason: 'too_large' });
        expect(read).toBe(false);
    });

    it('stops reading a body without a length once it passes the cap', async () => {
        const chunk = Buffer.alloc(64, 0xab);
        chunk[0] = 0xff; chunk[1] = 0xd8; chunk[2] = 0xff;
        const body = () => streamedBody([chunk, chunk, chunk]);
        const fetchImpl = async () => new Response(body(), { headers: { 'content-type': 'image/jpeg' } });

        expect(await fetchThumbnail(PEXELS_THUMB, { fetchImpl, maxBytes: 150 })).toEqual({ ok: false, reason: 'too_large' });
        // Exactly at the cap is a thumbnail.
        expect(await fetchThumbnail(PEXELS_THUMB, { fetchImpl, maxBytes: 192 })).toMatchObject({ ok: true, bytes: 192 });
    });

    it('releases a download it refuses instead of leaving it open', async () => {
        const signals = [];
        const answer = (status, headers) => async (_url, init) => {
            signals.push(init.signal);
            return { ok: status < 400, status, headers: new Headers(headers), body: streamedBody([JPEG_BYTES]) };
        };
        // An error status, another type, a body declared over the cap.
        expect(await fetchThumbnail(PEXELS_THUMB, { fetchImpl: answer(404, { 'content-type': 'image/jpeg' }) }))
            .toEqual({ ok: false, reason: 'http_error' });
        expect(await fetchThumbnail(PEXELS_THUMB, { fetchImpl: answer(200, { 'content-type': 'text/html' }) }))
            .toEqual({ ok: false, reason: 'not_an_image' });
        expect(await fetchThumbnail(PEXELS_THUMB, {
            fetchImpl: answer(200, { 'content-type': 'image/jpeg', 'content-length': String(MAX_THUMBNAIL_BYTES + 1) }),
        })).toEqual({ ok: false, reason: 'too_large' });
        expect(signals).toHaveLength(3);
        expect(signals.every((signal) => signal.aborted)).toBe(true);
    });

    it('is nothing when the host answers an error, the request fails, or it takes too long', async () => {
        expect(await fetchThumbnail(PEXELS_THUMB, imageFetch(JPEG_BYTES, { 'content-type': 'image/jpeg' }, 404)))
            .toEqual({ ok: false, reason: 'http_error' });
        expect(await fetchThumbnail(PEXELS_THUMB, { fetchImpl: async () => { throw new TypeError('redirect'); } }))
            .toEqual({ ok: false, reason: 'fetch_failed' });

        const hanging = (_url, init) => new Promise((_resolve, reject) => {
            init.signal.addEventListener('abort', () => reject(new Error('aborted')));
        });
        expect(await fetchThumbnail(PEXELS_THUMB, { fetchImpl: hanging, timeoutMs: 10 }))
            .toEqual({ ok: false, reason: 'timeout' });
    });
});
