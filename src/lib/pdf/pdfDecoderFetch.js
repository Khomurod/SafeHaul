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
 * answer that is not WebAssembly, since Hosting answers an address it does not
 * have with the app's own page (after a rollback to a release without these
 * files, say); and when a decoder fails and so would the plain-JavaScript copy
 * pdf.js tries next, it tells whoever listens, so a viewer can show its load
 * error instead of a page with a hole in it.
 *
 * No imports: the class must not pull pdf.js into a chunk, and tests use it alone.
 */

const listeners = new Set();

/** Calls `listener(url)` whenever a decoder cannot be had; returns the function that stops it. */
export function onPdfDecoderUnavailable(listener) {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

/** The decoder's plain-JavaScript copy, which pdf.js's worker imports from the same directory when WebAssembly fails. */
export const noWasmFallbackOf = (filename) => filename.replace(/\.wasm$/, '_nowasm_fallback.js');

const WASM_MAGIC = [0x00, 0x61, 0x73, 0x6d]; // "\0asm"
/** What pdf.js's own factory calls each kind of data in its errors. */
const DATA_NAMES = { cMapUrl: 'CMap', standardFontDataUrl: 'font', wasmUrl: 'wasm' };

async function fetchBytes(url, wasm) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (wasm && !WASM_MAGIC.every((byte, i) => bytes[i] === byte)) throw new Error('not WebAssembly');
    return bytes;
}

/** Whether a module script could load from `url`: a worker imports only what is served as JavaScript. */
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
        const base = Object.hasOwn(this.#bases, kind) ? this.#bases[kind] : null;
        if (!base) throw new Error(`Ensure that the \`${kind}\` API parameter is provided.`);
        const url = `${base}${filename}`;
        try {
            return await fetchBytes(url, filename.endsWith('.wasm'));
        } catch (cause) {
            if (kind === 'wasmUrl' && listeners.size > 0 && !(await servesScript(`${base}${noWasmFallbackOf(filename)}`))) {
                for (const listener of [...listeners]) listener(url);
            }
            throw new Error(`Unable to load ${DATA_NAMES[kind]} data at: ${url}`, { cause });
        }
    }
}
