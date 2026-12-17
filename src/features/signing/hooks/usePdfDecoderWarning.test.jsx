/**
 * The envelope creator warns when a scanned or faxed image in the open PDF
 * cannot be drawn (`usePdfDecoderWarning`). The site below answers every
 * address with the app's own page, as Hosting does for a file it does not
 * have, so neither a decoder nor its JavaScript copy can be had.
 */
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PdfDecoderDataFactory } from '@lib/pdf/pdfDecoderFetch';
import { DECODER_UNAVAILABLE_WARNING, usePdfDecoderWarning } from './usePdfDecoderWarning';

const appPage = () => new Response('<!doctype html>', { headers: { 'content-type': 'text/html; charset=utf-8' } });
const pdf = (name) => new File(['%PDF-1.4 artificial'], name, { type: 'application/pdf' });
const decoder = (filename) => new PdfDecoderDataFactory({ wasmUrl: '/pdf/pdfjs-test/' })
    .fetch({ kind: 'wasmUrl', filename });
const failedDecoder = (filename) => expect(decoder(filename)).rejects.toThrow('Unable to load wasm data');

/** A request whose answer, the app's page, comes only when `answer()` is called. */
function lateRequest(filename) {
    let answer = () => {};
    const pending = new Promise((resolve) => { answer = () => resolve(appPage()); });
    const fetchNow = globalThis.fetch;
    globalThis.fetch = vi.fn((url) => (url.endsWith(`/${filename}`) ? pending : fetchNow(url)));
    const settled = decoder(filename).catch((error) => error);
    globalThis.fetch = fetchNow;
    return { answer, settled };
}

beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => appPage()));
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('the envelope creator\'s warning about images it cannot draw', () => {
    it('warns once when an image in the open document cannot be drawn', async () => {
        const showWarning = vi.fn();
        renderHook(() => usePdfDecoderWarning(pdf('scan.pdf'), showWarning));

        await failedDecoder('jbig2.wasm');
        await failedDecoder('openjpeg.wasm');

        expect(showWarning).toHaveBeenCalledTimes(1);
        expect(showWarning).toHaveBeenCalledWith(DECODER_UNAVAILABLE_WARNING);
    });

    it('says nothing of a request made before the document opened, and warns of its own', async () => {
        const showWarning = vi.fn();
        const late = lateRequest('openjpeg.wasm');
        renderHook(() => usePdfDecoderWarning(pdf('scan.pdf'), showWarning));

        late.answer();
        expect(String(await late.settled)).toContain('Unable to load wasm data');
        expect(showWarning).not.toHaveBeenCalled();

        await failedDecoder('jbig2.wasm');
        expect(showWarning).toHaveBeenCalledTimes(1);
    });

    it('warns again for the next document, and not for the one it replaced', async () => {
        const showWarning = vi.fn();
        const first = pdf('first.pdf');
        const { rerender } = renderHook(({ file }) => usePdfDecoderWarning(file, showWarning), { initialProps: { file: first } });
        await failedDecoder('jbig2.wasm');
        expect(showWarning).toHaveBeenCalledTimes(1);

        const late = lateRequest('openjpeg.wasm');
        rerender({ file: pdf('second.pdf') });
        late.answer();
        await late.settled;
        expect(showWarning).toHaveBeenCalledTimes(1);

        await failedDecoder('jbig2.wasm');
        expect(showWarning).toHaveBeenCalledTimes(2);
    });

    it('says nothing while no document is open, or once the editor closes', async () => {
        const showWarning = vi.fn();
        const { rerender, unmount } = renderHook(({ file }) => usePdfDecoderWarning(file, showWarning), { initialProps: { file: null } });
        await failedDecoder('jbig2.wasm');

        rerender({ file: pdf('scan.pdf') });
        unmount();
        await failedDecoder('jbig2.wasm');

        expect(showWarning).not.toHaveBeenCalled();
    });

    // A new function must not restart the count: a request already on its way
    // would then read as older than the document and be ignored.
    it('keeps the document\'s requests when the warning function changes', async () => {
        const first = vi.fn();
        const next = vi.fn();
        const file = pdf('scan.pdf');
        const { rerender } = renderHook(({ showWarning }) => usePdfDecoderWarning(file, showWarning), { initialProps: { showWarning: first } });

        const late = lateRequest('openjpeg.wasm');
        rerender({ showWarning: next });
        late.answer();
        await late.settled;

        expect(first).not.toHaveBeenCalled();
        expect(next).toHaveBeenCalledWith(DECODER_UNAVAILABLE_WARNING);
    });
});
