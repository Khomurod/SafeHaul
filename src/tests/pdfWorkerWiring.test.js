/**
 * The pdf.js worker is wired in `@lib/pdf/pdfWorker`, imported by the modules
 * that render or read a PDF — not in the entry. Three things must stay true:
 *
 *  1. Nothing in the entry graph's hand-written root (`src/main.jsx`, `src/App.jsx`)
 *     imports `react-pdf`, or the 399 kB pdfjs chunk ships to every route,
 *     preloaded even on `/apply` and `/login`.
 *  2. Every non-test module that imports `react-pdf` also imports the wiring, or
 *     pdf.js falls back to a fake worker on the main thread — slow, and a
 *     console error nobody reads.
 *  3. Every react-pdf `<Document>` turns Suspense off, so it shows its own
 *     loading and error states.
 *  4. Every PDF the app opens gets `PDF_DOCUMENT_OPTIONS`: each `<Document>` as
 *     its `options`, each direct `getDocument` call in its parameters. Without
 *     them pdf.js 6 leaves out scanned, faxed and JPEG 2000 images
 *     (`pdfDecoders.js`), and such a page opens blank; with them the page
 *     fetches the decoders and says when it cannot (`pdfDecoderFetch.js`).
 *
 * Scope from `git ls-files`, like the other tree-shape guards.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PDF_DECODER_BASE } from '@lib/pdf/pdfDecoders';
import { PdfDecoderDataFactory } from '@lib/pdf/pdfDecoderFetch';

const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const sourceFiles = execFileSync('git', ['ls-files', '-z', 'src'], { cwd: root, encoding: 'utf8' })
    .split('\0')
    .filter((p) => /\.[jt]sx?$/.test(p) && !/\.(test|spec|stories)\.[jt]sx?$/.test(p) && !/\.support\.[jt]sx?$/.test(p));
const read = (p) => readFileSync(resolve(root, p), 'utf8');
const importsReactPdf = (src) => /from ['"]react-pdf['"]/.test(src);

describe('pdf.js worker wiring', () => {
    it('keeps react-pdf out of the entry root', () => {
        for (const entry of ['src/main.jsx', 'src/App.jsx']) {
            expect(importsReactPdf(read(entry)), `${entry} must not import react-pdf`).toBe(false);
        }
    });

    it('every module that imports react-pdf also imports the worker wiring', () => {
        const importers = sourceFiles.filter((p) => p !== 'src/lib/pdf/pdfWorker.js' && importsReactPdf(read(p)));
        expect(importers.length).toBeGreaterThan(3); // the scan must still be finding the PDF features
        const unwired = importers.filter((p) => !/@lib\/pdf\/pdfWorker/.test(read(p)));
        expect(unwired, 'import "@lib/pdf/pdfWorker" beside the react-pdf import').toEqual([]);
    });

    it('the wiring points at the vendored worker, not a CDN', () => {
        const src = read('src/lib/pdf/pdfWorker.js');
        expect(src).toMatch(/PDF_WORKER_SRC = '\/pdf\.worker\.min\.mjs'/);
        expect(src).not.toMatch(/https?:\/\//);
    });

    // pdf.js refuses a worker of another version than its own. With the version
    // in the address, a browser's cached copy of the old worker is never reused
    // after an upgrade.
    it('asks for the worker under the version of the pdf.js it runs', async () => {
        const { pdfjs } = await import('react-pdf');
        await import('@lib/pdf/pdfWorker');
        const { version } = JSON.parse(read('node_modules/pdfjs-dist/package.json'));
        expect(pdfjs.version).toBe(version);
        expect(pdfjs.GlobalWorkerOptions.workerSrc).toBe(`/pdf.worker.min.mjs?v=${version}`);
    });

    it('opens PDFs with the decoders this site serves, under one unchanging object', async () => {
        const { PDF_DOCUMENT_OPTIONS } = await import('@lib/pdf/pdfWorker');
        expect(PDF_DOCUMENT_OPTIONS).toEqual({
            wasmUrl: `${PDF_DECODER_BASE}/`, // pdf.js needs the slash
            BinaryDataFactory: PdfDecoderDataFactory,
        });
        expect(Object.isFrozen(PDF_DOCUMENT_OPTIONS)).toBe(true);
    });

    // A module pointing pdf.js elsewhere wins whenever it loads last, and the
    // build ships that second copy of the worker beside the first.
    it('no other module points pdf.js at a worker', () => {
        const pointers = sourceFiles.filter((p) => p !== 'src/lib/pdf/pdfWorker.js'
            && /GlobalWorkerOptions\.workerSrc\s*=/.test(read(p)));
        expect(pointers).toEqual([]);
    });

    // react-pdf 11 suspends while a document loads and throws a failed load to
    // the nearest error boundary, unless `suspense={false}`. These screens show
    // their own loading and error states inside the page instead.
    it('every react-pdf Document keeps its own loading and error states', () => {
        const count = (src, pattern) => (src.match(pattern) || []).length;
        const documents = sourceFiles.filter((p) => importsReactPdf(read(p)) && /<Document\b/.test(read(p)));
        expect(documents.length).toBeGreaterThan(3); // the scan must still be finding the viewers
        const suspending = documents.filter((p) => count(read(p), /<Document\b/g) !== count(read(p), /\bsuspense=\{false\}/g));
        expect(suspending, 'add suspense={false} to each <Document>').toEqual([]);
    });

    it('every PDF the app opens can decode scanned, faxed and JPEG 2000 images', () => {
        const count = (src, pattern) => (src.match(pattern) || []).length;
        const opening = sourceFiles.filter((p) => p !== 'src/lib/pdf/pdfWorker.js'
            && importsReactPdf(read(p)) && /<Document\b|\bgetDocument\(/.test(read(p)));
        // The scan must still be finding the four viewers and the two direct loaders.
        expect(opening.filter((p) => /<Document\b/.test(read(p))).length).toBeGreaterThan(3);
        expect(opening.filter((p) => /\bgetDocument\(/.test(read(p))).length).toBeGreaterThan(1);
        const blind = opening.filter((p) => {
            const src = read(p);
            return count(src, /<Document\b/g) !== count(src, /\boptions=\{PDF_DOCUMENT_OPTIONS\}/g)
                || count(src, /\bgetDocument\(/g) !== count(src, /\.\.\.PDF_DOCUMENT_OPTIONS\b/g);
        });
        expect(blind, 'pass PDF_DOCUMENT_OPTIONS from @lib/pdf/pdfWorker').toEqual([]);
    });

    // `prebuild` copies the installed worker; a stale copy in the tree would be
    // served by the dev server and refused by pdf.js as a version mismatch.
    it('the vendored worker is the installed pdf.js version', () => {
        const { version } = JSON.parse(read('node_modules/pdfjs-dist/package.json'));
        expect(read('public/pdf.worker.min.mjs')).toContain(`"${version}"`);
    });
});
