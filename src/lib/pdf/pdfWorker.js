/**
 * pdf.js worker wiring, imported by every module that renders or reads a PDF.
 *
 * It lives here, not in `main.jsx`, so it travels with the PDF features (signing
 * room, envelope creator, application prep), which are lazy chunks. Wired in the
 * entry, `react-pdf` and the `pdfjs` chunk would load on EVERY route, including
 * the public application a driver opens on a phone, where no PDF is ever rendered.
 *
 * The worker file is served from `public/pdf.worker.min.mjs` on purpose — no
 * CDN, so a production outage of someone else's host cannot break signing. It
 * is pdf.js's legacy build, like the library react-pdf gets (`legacyBuild.js`).
 *
 * Every non-test module that imports `react-pdf` must import this module too;
 * `src/tests/pdfWorkerWiring.test.js` refuses the tree otherwise. Test mocks of
 * `react-pdf` may omit `pdfjs`, hence the guard.
 */
import { pdfjs } from 'react-pdf';
import 'react-pdf/dist/Page/TextLayer.css';
import 'react-pdf/dist/Page/AnnotationLayer.css';
import { PDF_DECODER_BASE } from './pdfDecoders';
import { PdfDecoderDataFactory } from './pdfDecoderFetch';

export const PDF_WORKER_SRC = '/pdf.worker.min.mjs';

/**
 * What every PDF the app opens is loaded with: the `options` of each react-pdf
 * Document and the parameters of each direct `pdfjs.getDocument` call. Without
 * `wasmUrl` pdf.js 6 leaves out scanned, faxed and JPEG 2000 images
 * (`pdfDecoders.js`); the decoders are fetched by `PdfDecoderDataFactory`, which
 * says when one cannot be had (`pdfDecoderFetch.js`). One frozen object, so
 * react-pdf sees the same options on every render and never reloads the
 * document for them.
 */
export const PDF_DOCUMENT_OPTIONS = Object.freeze({
    wasmUrl: `${PDF_DECODER_BASE}/`,
    BinaryDataFactory: PdfDecoderDataFactory,
});

if (pdfjs?.GlobalWorkerOptions) {
    // The version in the address: a browser may keep this site's files for a while
    // after a release, and pdf.js refuses a worker of another version than its
    // own. After an upgrade, a reload must not find the old worker in its cache.
    pdfjs.GlobalWorkerOptions.workerSrc = `${PDF_WORKER_SRC}?v=${pdfjs.version}`;
}
