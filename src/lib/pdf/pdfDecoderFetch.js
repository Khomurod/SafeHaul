/**
 * How the page fetches pdf.js's image decoders (`pdfDecoders.js`), and who
 * hears when it cannot.
 *
 * pdf.js asks the page for a decoder the first time a PDF needs one, which can
 * be long after the document opened. When none can be had, it leaves the image
 * out and still reports the page as drawn: a scanned page shows blank, and the
 * signing room would wake its fields over it. This class is pdf.js's
 * `BinaryDataFactory` for every PDF the app opens (`pdfWorker.js`). It fetches
 * what pdf.js asks for, as pdf.js's own factory does; it refuses a `.wasm`
 * answer that is not a valid WebAssembly module, since Hosting answers an
 * address it does not have with the app's own page (after a rollback to a
 * release without these files, say); and when a decoder fails and so would the
 * plain-JavaScript copy pdf.js tries next, it tells whoever listens, so a viewer
 * can show its load error instead of a page with a hole in it. A module that
 * downloads and validates but still fails inside pdf.js is not seen here.
 *
 * No imports: the class must not pull pdf.js into a chunk, and tests use it alone.
 */

const listeners = new Set();
let requestsMade = 0;

/**
 * Calls `listener(url, requestNumber)` whenever a decoder cannot be had, where
 * `requestNumber` numbers pdf.js's request for it, as `pdfDecoderRequestsMade()`
 * reads once it is made: a viewer ignores what was asked for before its current
 * document began loading. Returns the function that stops it.
 */
export function onPdfDecoderUnavailable(listener) {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

/**
 * How many requests pdf.js has made through this factory on this page. A count,
 * not a clock: browsers coarsen `performance.now()`, so two readings can match.
 */
export const pdfDecoderRequestsMade = () => requestsMade;

/** The decoder's plain-JavaScript copy, which pdf.js's worker imports from the same directory when WebAssembly fails. */
export const noWasmFallbackOf = (filename) => filename.replace(/\.wasm$/, '_nowasm_fallback.js');

/**
 * A module pdf.js can compile. Where WebAssembly is off none is, and pdf.js goes
 * on to the JavaScript copy, which `fetch` below checks is there.
 */
const isWasmModule = (bytes) => typeof WebAssembly === 'object' && WebAssembly.validate(bytes);
/** What pdf.js's own factory calls each kind of data in its errors. */
const DATA_NAMES = { cMapUrl: 'CMap', standardFontDataUrl: 'font', wasmUrl: 'wasm' };

async function fetchBytes(url, wasm) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (wasm && !isWasmModule(bytes)) throw new Error('not a WebAssembly module');
    return bytes;
}

/** Whether the site serves `url` as JavaScript, as a worker needs to import it: its status and type, not its content. */
async function servesScript(url) {
    try {
        const response = await fetch(url);
        return response.ok && /javascript/i.test(response.headers.get('content-type') || '');
    } catch {
        return false;
    }
}

export class PdfDecoderDataFactory {
    #bases;

    constructor({ cMapUrl = null, standardFontDataUrl = null, wasmUrl = null } = {}) {
        this.#bases = { cMapUrl, standardFontDataUrl, wasmUrl };
    }

    async fetch({ kind, filename }) {
        requestsMade += 1;
        const requestNumber = requestsMade;
        const base = Object.hasOwn(this.#bases, kind) ? this.#bases[kind] : null;
        if (!base) throw new Error(`Ensure that the \`${kind}\` API parameter is provided.`);
        const url = `${base}${filename}`;
        try {
            return await fetchBytes(url, filename.endsWith('.wasm'));
        } catch (cause) {
            if (kind === 'wasmUrl' && listeners.size > 0 && !(await servesScript(`${base}${noWasmFallbackOf(filename)}`))) {
                for (const listener of [...listeners]) listener(url, requestNumber);
            }
            throw new Error(`Unable to load ${DATA_NAMES[kind]} data at: ${url}`, { cause });
        }
    }
}
