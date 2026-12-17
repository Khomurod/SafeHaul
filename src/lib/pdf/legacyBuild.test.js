// @vitest-environment node
/**
 * The pdf.js the application ships has to work on a phone that is not on the
 * newest browser (`legacyBuild.js`). So: Vite, set up as the application is,
 * gives react-pdf the legacy build; `public/` serves that build's worker; and
 * the two read a PDF where the newest built-ins are missing. It also has to
 * draw scans and faxes: the site serves every image decoder that worker asks
 * for (`pdfDecoders.js`), and the two draw such images with them, fetched
 * through the page as the app fetches them (`pdfDecoderFetch.js`).
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import viteConfig from '../../../vite.config.js';
import { PdfDecoderDataFactory, onPdfDecoderUnavailable } from './pdfDecoderFetch';
import { PDF_DECODER_BASE, PDF_DECODER_FILES } from './pdfDecoders';
import { releasePdfDocument } from './releasePdfDocument';

const root = resolve(__dirname, '../../..');
const read = (path) => readFileSync(resolve(root, path));
const LEGACY_WORKER = 'node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs';
const require = createRequire(import.meta.url);

/** What pdf.js 6's default build calls bare, and a browser older than Chrome 147 or Safari 26.2 lacks. */
const NEWEST_BUILT_INS = [
    [Map.prototype, 'getOrInsertComputed'], [Map.prototype, 'getOrInsert'],
    [WeakMap.prototype, 'getOrInsertComputed'], [WeakMap.prototype, 'getOrInsert'],
    [Math, 'sumPrecise'], [Promise, 'try'],
    [Uint8Array, 'fromBase64'], [Uint8Array.prototype, 'toBase64'], [Uint8Array.prototype, 'toHex'],
];
const saved = NEWEST_BUILT_INS.map(([owner, name]) => [owner, name, Object.getOwnPropertyDescriptor(owner, name)]);

/** One page of artificial text in a standard font: enough for the whole load-and-read path. */
function artificialPdf(text) {
    const stream = `BT /F1 24 Tf 72 700 Td (${text}) Tj ET`;
    return new TextEncoder().encode([
        '%PDF-1.4',
        '1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj',
        '2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj',
        '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 4 0 R>>>>/Contents 5 0 R>>endobj',
        '4 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj',
        `5 0 obj<</Length ${stream.length}>>stream\n${stream}\nendstream endobj`,
        'trailer<</Root 1 0 R>>',
        '%%EOF',
    ].join('\n'));
}

/*
 * One 32×32 image, white with a black square from (8, 8) to (24, 24), as a
 * scanner or fax machine stores it: CCITT Group 4 fax coding, and a lossless
 * JPEG 2000 codestream. Made with Pillow 13 (libtiff, OpenJPEG 2.5.4).
 */
const GROUP_4 = Buffer.from('/zMF////////H/ABABA=', 'base64');
const JPEG_2000 = Buffer.from([
    '/0//UQApAAAAAAAgAAAAIAAAAAAAAAAAAAAAIAAAACAAAAAAAAAAAAABBwEB/1IADAAAAAEABQQEAAH/XAATQEBISFBISFBISFBISFBISFD/',
    'ZAAlAAFDcmVhdGVkIGJ5IE9wZW5KUEVHIHZlcnNpb24gMi41LjT/kAAKAAAAAAEeAAH/k8+0CAK/x9oFH2gU/MCACdcJ1wWRz8AafgDR+AMA',
    'D7fEMqN/D7epSRK/EHkrcHzfz8BKfgJQ+0PACeP777izzolL+RWwypGrh/yTHP1/zcOIs4TrePWkjaOyxyEfEXr6Dob774XWXFCTz9/zz8B2',
    'fgOw+0UAGcqpoxdBihmsGpqXYfmnBynFJ6eqDCntsPXk4W8g3Q2WXZDt+tqKjc+vGMfUKxErANEvDMTBa/QaIRXzFmFGSc5Y2U4nkH5/USAE',
    'PZ2Xz8B2fgOw+0LActXpJ7Y/+M4bnhkiFxpxb8AuBeUo+PgIZ48+caAuQtz8E77wtU7vPLilFh4PfpSXgPSxfhI6CHdSDyTLowJPnWSMcyZ/',
    '/9k=',
].join(''), 'base64');

/** The same Group 4 rows as JBIG2, as a PDF embeds it: page information, one MMR-coded region, end of page. */
function jbig2(mmr) {
    const u32 = (n) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
    const segment = (number, type, data) => [...u32(number), type, 0, 1, ...u32(data.length), ...data];
    return Uint8Array.from([
        ...segment(0, 48, [...u32(32), ...u32(32), ...u32(0), ...u32(0), 0, 0, 0]),
        ...segment(1, 38, [...u32(32), ...u32(32), ...u32(0), ...u32(0), 0, 1, ...mmr]),
        ...segment(2, 49, []),
    ]);
}

/** A 64-point page that draws one image over all of it. */
function imagePdf(filter, image) {
    const text = (part) => new TextEncoder().encode(part);
    const content = 'q 64 0 0 64 0 0 cm /Im1 Do Q';
    return new Uint8Array(Buffer.concat([
        text('%PDF-1.5\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n'),
        text('3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 64 64]/Resources<</XObject<</Im1 4 0 R>>>>/Contents 5 0 R>>endobj\n'),
        text(`4 0 obj<</Type/XObject/Subtype/Image/Width 32/Height 32${filter}/Length ${image.length}>>stream\n`),
        image,
        text(`\nendstream endobj\n5 0 obj<</Length ${content.length}>>stream\n${content}\nendstream endobj\n`),
        text('trailer<</Root 1 0 R>>\n%%EOF'),
    ]));
}

const IMAGES = {
    'CCITT fax': imagePdf(`/ColorSpace/DeviceGray/BitsPerComponent 1/Filter/CCITTFaxDecode/DecodeParms<</K -1/Columns 32/Rows 32>>`, GROUP_4),
    JBIG2: imagePdf('/ColorSpace/DeviceGray/BitsPerComponent 1/Filter/JBIG2Decode', jbig2(GROUP_4)),
    'JPEG 2000': imagePdf('/Filter/JPXDecode', JPEG_2000),
};

/** The square's grey and the margin's, as pdf.js draws the page. */
async function draw(data, options) {
    // A copy: pdf.js hands the bytes to its worker, which leaves the caller's array empty.
    const document = await pdfjs.getDocument({ data: data.slice(), ...options }).promise;
    const page = await document.getPage(1);
    const viewport = page.getViewport({ scale: 1 });
    const { canvas, context } = document.canvasFactory.create(viewport.width, viewport.height);
    await page.render({ canvasContext: context, canvas, viewport }).promise;
    const grey = (x, y) => context.getImageData(x, y, 1, 1).data[0];
    const drawn = { square: grey(32, 32), margin: grey(4, 4) };
    await releasePdfDocument(document);
    return drawn;
}

let pdfjs;

beforeAll(async () => {
    // Node 22 has none of them; a later Node would hide a gap if they stayed.
    for (const [owner, name] of NEWEST_BUILT_INS) delete owner[name];
    pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    // In Node pdf.js runs its worker on the calling thread; this hands it the
    // very file the site serves at `/pdf.worker.min.mjs`.
    globalThis.pdfjsWorker = await import('../../../public/pdf.worker.min.mjs');
});

afterAll(() => {
    delete globalThis.pdfjsWorker;
    for (const [owner, name, descriptor] of saved) {
        if (descriptor) Object.defineProperty(owner, name, descriptor);
        else delete owner[name];
    }
});

describe('the pdf.js the application ships', () => {
    it('is the legacy build: Vite, set up as the application is, gives it to react-pdf', async () => {
        const output = await build({
            root, configFile: false, logLevel: 'silent',
            resolve: viteConfig.resolve,
            plugins: [{
                name: 'react-pdf-entry',
                resolveId: (id) => (id === 'virtual:entry' ? '\0virtual:entry' : undefined),
                load: (id) => (id === '\0virtual:entry'
                    ? "import { Document, pdfjs } from 'react-pdf';\nconsole.log(Document, pdfjs.version);\n"
                    : undefined),
            }],
            build: {
                write: false, minify: false,
                rolldownOptions: { input: 'virtual:entry', external: [/^react(-dom)?(\/|$)/] },
            },
        });
        const bundled = (Array.isArray(output) ? output[0] : output).output
            .flatMap((chunk) => chunk.moduleIds ?? [])
            .filter((id) => id.includes('/node_modules/pdfjs-dist/'))
            .map((id) => id.slice(id.lastIndexOf('pdfjs-dist/')));

        expect(bundled.sort()).toEqual(['pdfjs-dist/legacy/build/pdf.mjs', 'pdfjs-dist/legacy/web/pdf_viewer.mjs']);
    }, 60_000);

    it('serves the worker of that same build', () => {
        expect(JSON.parse(read('package.json')).scripts.prebuild).toContain(`'${LEGACY_WORKER}'`);
        expect(read('public/pdf.worker.min.mjs').equals(read(LEGACY_WORKER)), 'run `npm run prebuild`').toBe(true);
    });

    it('reads a PDF through that worker where the newest built-ins are missing', async () => {
        const document = await pdfjs.getDocument({ data: artificialPdf('Artificial agreement') }).promise;
        const page = await document.getPage(1);
        const content = await page.getTextContent();

        expect(document.numPages).toBe(1);
        expect(content.items.map((item) => item.str).join('')).toBe('Artificial agreement');
        await releasePdfDocument(document);
    });

    it('is released through its loading task, which pdf.js 6 kept', async () => {
        const document = await pdfjs.getDocument({ data: artificialPdf('Released') }).promise;
        expect(document.destroy).toBeUndefined(); // removed in pdf.js 6

        await releasePdfDocument(document);

        expect(document.loadingTask.destroyed).toBe(true);
        await expect(releasePdfDocument(null)).resolves.toBeUndefined();
    });

    it('is served every image decoder its worker asks for', () => {
        const asked = [...read('public/pdf.worker.min.mjs').toString().matchAll(/_(?:noWasmF|f)ilename="([^"]+)"/g)]
            .map(([, file]) => file);
        expect(asked.length).toBeGreaterThanOrEqual(4); // JBIG2 and JPEG 2000, each as WebAssembly and as JavaScript
        expect(Object.keys(PDF_DECODER_FILES)).toEqual(expect.arrayContaining(asked));
    });

    // The installed files the build copies under `PDF_DECODER_BASE`.
    const decoders = `${dirname(require.resolve(PDF_DECODER_FILES['jbig2.wasm']))}/`;
    const TYPES = { '.wasm': 'application/wasm', '.js': 'text/javascript; charset=utf-8' };

    /** This site, as the build serves it: each decoder under PDF_DECODER_BASE, and the app's page for anything else. */
    async function site(url) {
        const name = url.startsWith(`${PDF_DECODER_BASE}/`) ? url.slice(PDF_DECODER_BASE.length + 1) : '';
        if (!Object.hasOwn(PDF_DECODER_FILES, name)) {
            return new Response('<!doctype html>', { headers: { 'content-type': 'text/html; charset=utf-8' } });
        }
        const type = TYPES[name.slice(name.lastIndexOf('.'))] ?? 'text/plain; charset=utf-8';
        return new Response(readFileSync(require.resolve(PDF_DECODER_FILES[name])), { headers: { 'content-type': type } });
    }

    it.each([
        // As in the browser: the app's options, the page fetching each decoder from this site.
        ['as WebAssembly, fetched as the app fetches them', { wasmUrl: `${PDF_DECODER_BASE}/`, BinaryDataFactory: PdfDecoderDataFactory },
            [`${PDF_DECODER_BASE}/jbig2.wasm`, `${PDF_DECODER_BASE}/openjpeg.wasm`]],
        // Here the worker imports the JavaScript copy itself, from the installed files.
        ['as plain JavaScript, where WebAssembly is off', { wasmUrl: decoders, useWasm: false }, []],
    ])('draws scanned, faxed and JPEG 2000 images with those decoders, %s', async (_, options, fetched) => {
        for (const source of Object.values(PDF_DECODER_FILES)) {
            expect(`${dirname(require.resolve(source))}/`, source).toBe(decoders); // one directory, as served
        }
        const siteFetch = vi.fn(site);
        vi.stubGlobal('fetch', siteFetch);
        const heard = [];
        const stopListening = onPdfDecoderUnavailable((url) => heard.push(url));
        try {
            for (const [kind, data] of Object.entries(IMAGES)) {
                expect(await draw(data, options), kind).toEqual({ square: 0, margin: 255 });
            }
        } finally {
            stopListening();
            vi.unstubAllGlobals();
        }
        expect([...new Set(siteFetch.mock.calls.map(([url]) => url))]).toEqual(fetched);
        expect(heard).toEqual([]);
    });
});
