// @vitest-environment node
/**
 * The pdf.js the application ships has to work on a phone that is not on the
 * newest browser (`legacyBuild.js`). So: Vite, set up as the application is,
 * gives react-pdf the legacy build; `public/` serves that build's worker; and
 * the two read a PDF where the newest built-ins are missing.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import viteConfig from '../../../vite.config.js';
import { releasePdfDocument } from './releasePdfDocument';

const root = resolve(__dirname, '../../..');
const read = (path) => readFileSync(resolve(root, path));
const LEGACY_WORKER = 'node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs';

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
});
