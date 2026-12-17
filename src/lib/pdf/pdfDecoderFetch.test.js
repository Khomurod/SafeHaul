// @vitest-environment node
/**
 * pdf.js fetches its image decoders through the page (`pdfDecoderFetch.js`).
 * What it hands pdf.js, what it refuses, and when it tells a viewer that a
 * scanned or faxed page cannot be drawn: only when neither the decoder nor the
 * plain-JavaScript copy pdf.js tries next can be had. The site below answers an
 * address it does not have with the app's own page, as Hosting does.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PdfDecoderDataFactory, noWasmFallbackOf, onPdfDecoderUnavailable, pdfDecoderRequestsMade } from './pdfDecoderFetch';

const BASE = '/pdf/pdfjs-test/';
const WASM = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]); // the empty module: valid
const BROKEN_WASM = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x01, 0x7f]); // a section cut short
const APP_PAGE = '<!doctype html><html><body><div id="root"></div></body></html>';

const wasm = () => new Response(WASM, { headers: { 'content-type': 'application/wasm' } });
const script = () => new Response('export default () => ({});', { headers: { 'content-type': 'text/javascript; charset=utf-8' } });
const appPage = () => new Response(APP_PAGE, { headers: { 'content-type': 'text/html; charset=utf-8' } });
const offline = () => new TypeError('Failed to fetch');

/** A site that answers each address with `answers[url]()`, and anything else with the app's page; returns what was asked. */
function site(answers) {
    const asked = [];
    vi.stubGlobal('fetch', vi.fn(async (url) => {
        asked.push(url);
        const answer = (answers[url] ?? appPage)();
        if (answer instanceof Error) throw answer;
        return answer;
    }));
    return asked;
}

let stopListening = () => {};
/** The URLs a listener hears of; each call's request number goes to `numbers`. */
function listen(numbers = []) {
    const heard = [];
    stopListening = onPdfDecoderUnavailable((url, requestNumber) => {
        heard.push(url);
        numbers.push(requestNumber);
    });
    return heard;
}

const decoder = (filename) => new PdfDecoderDataFactory({ wasmUrl: BASE }).fetch({ kind: 'wasmUrl', filename });

afterEach(() => {
    stopListening();
    vi.unstubAllGlobals();
});

describe('the image decoders pdf.js fetches through the page', () => {
    it('hands pdf.js the decoder it asks for, from this site', async () => {
        const asked = site({ [`${BASE}jbig2.wasm`]: wasm });
        const heard = listen();

        await expect(decoder('jbig2.wasm')).resolves.toEqual(WASM);
        expect(asked).toEqual([`${BASE}jbig2.wasm`]);
        expect(heard).toEqual([]);
    });

    it.each([
        ['the app\'s own page, as after a rollback to a release without them', {}],
        ['nothing, the network being down', { [`${BASE}jbig2.wasm`]: offline, [`${BASE}jbig2_nowasm_fallback.js`]: offline }],
        ['not found', {
            [`${BASE}jbig2.wasm`]: () => new Response('', { status: 404 }),
            [`${BASE}jbig2_nowasm_fallback.js`]: () => new Response('', { status: 404 }),
        }],
    ])('says so when the site answers both copies with %s', async (_, answers) => {
        const asked = site(answers);
        const heard = listen();

        await expect(decoder('jbig2.wasm')).rejects.toThrow(`Unable to load wasm data at: ${BASE}jbig2.wasm`);
        expect(asked).toEqual([`${BASE}jbig2.wasm`, `${BASE}jbig2_nowasm_fallback.js`]);
        expect(heard).toEqual([`${BASE}jbig2.wasm`]);
    });

    it('refuses a .wasm that starts like a module but is not one, and says so', async () => {
        site({ [`${BASE}jbig2.wasm`]: () => new Response(BROKEN_WASM, { headers: { 'content-type': 'application/wasm' } }) });
        const heard = listen();

        await expect(decoder('jbig2.wasm')).rejects.toThrow(`Unable to load wasm data at: ${BASE}jbig2.wasm`);
        expect(heard).toEqual([`${BASE}jbig2.wasm`]);
    });

    // A count, not a clock: two readings of a coarsened `performance.now()` can match.
    it('numbers each request as pdf.js makes it, so a viewer can ignore what a document it replaced asked for', async () => {
        let answerFirst = () => {};
        vi.stubGlobal('fetch', vi.fn((url) => (url === `${BASE}jbig2.wasm`
            ? new Promise((resolve) => { answerFirst = () => resolve(appPage()); })
            : Promise.resolve(appPage()))));
        const numbers = [];
        const heard = listen(numbers);
        const before = pdfDecoderRequestsMade();

        const settled = decoder('jbig2.wasm').catch((error) => error);
        await expect(decoder('openjpeg.wasm')).rejects.toThrow('Unable to load wasm data');
        expect(pdfDecoderRequestsMade()).toBe(before + 2);
        answerFirst();
        expect(String(await settled)).toContain('Unable to load wasm data');

        // Each failure carries the number of its own request, however late it comes.
        expect(heard).toEqual([`${BASE}openjpeg.wasm`, `${BASE}jbig2.wasm`]);
        expect(numbers).toEqual([before + 2, before + 1]);
    });

    it('takes no decoder where WebAssembly is off, and stays quiet while the JavaScript copy is there', async () => {
        vi.stubGlobal('WebAssembly', undefined);
        site({ [`${BASE}jbig2.wasm`]: wasm, [`${BASE}jbig2_nowasm_fallback.js`]: script });
        const heard = listen();

        await expect(decoder('jbig2.wasm')).rejects.toThrow('Unable to load wasm data');
        expect(heard).toEqual([]);
    });

    it('stays quiet while the plain-JavaScript copy, which pdf.js tries next, can be had', async () => {
        site({ [`${BASE}openjpeg.wasm`]: () => new Response('', { status: 403 }), [`${BASE}openjpeg_nowasm_fallback.js`]: script });
        const heard = listen();

        // pdf.js goes on to import the copy itself, and draws the image with it.
        await expect(decoder('openjpeg.wasm')).rejects.toThrow('Unable to load wasm data');
        expect(heard).toEqual([]);
    });

    it('asks nothing more when nobody listens', async () => {
        const asked = site({});

        await expect(decoder('jbig2.wasm')).rejects.toThrow('Unable to load wasm data');
        expect(asked).toEqual([`${BASE}jbig2.wasm`]);
    });

    it('stops telling a viewer that has stopped listening', async () => {
        site({});
        const heard = listen();
        stopListening();

        await expect(decoder('jbig2.wasm')).rejects.toThrow('Unable to load wasm data');
        expect(heard).toEqual([]);
    });

    it('fetches no data it was given no address for, as pdf.js\'s own factory', async () => {
        const asked = site({});
        const heard = listen();
        const factory = new PdfDecoderDataFactory({ wasmUrl: BASE });

        await expect(factory.fetch({ kind: 'standardFontDataUrl', filename: 'FoxitSans.pfb' }))
            .rejects.toThrow('Ensure that the `standardFontDataUrl` API parameter is provided.');
        await expect(factory.fetch({ kind: 'cMapUrl', filename: 'Identity-H.bcmap' }))
            .rejects.toThrow('Ensure that the `cMapUrl` API parameter is provided.');
        expect(asked).toEqual([]);
        expect(heard).toEqual([]);
    });

    it('looks for the JavaScript copy under the name the worker imports it by', () => {
        const worker = readFileSync(resolve(__dirname, '../../../public/pdf.worker.min.mjs'), 'utf8');
        const pairs = [...worker.matchAll(/_filename="([^"]+\.wasm)";_noWasmFilename="([^"]+)"/g)];

        expect(pairs.length).toBeGreaterThanOrEqual(2); // JBIG2 and fax, and JPEG 2000
        for (const [, wasmFile, fallback] of pairs) expect(noWasmFallbackOf(wasmFile), wasmFile).toBe(fallback);
    });
});
