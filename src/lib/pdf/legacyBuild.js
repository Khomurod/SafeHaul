/**
 * Which pdf.js build the application loads: the legacy one, on purpose.
 *
 * pdf.js 6's default build calls `Map.prototype.getOrInsertComputed`,
 * `Math.sumPrecise`, `Promise.try` and `Uint8Array.fromBase64` with no fallback,
 * which only the newest browsers have (Chrome 147, Safari and iOS 26.2). Drivers
 * open and sign documents on their own phones, and on an iPhone that stopped at
 * iOS 18 that build shows no document at all. The legacy build carries those
 * fallbacks and supports what react-pdf 11 itself supports: Chrome 125 and
 * Safari 18 (iOS 18), the phones pdf.js 5 already required.
 *
 * react-pdf imports `pdfjs-dist` and `pdfjs-dist/web/pdf_viewer.mjs` itself, so
 * the swap happens where Vite resolves modules (`vite.config.js`), for the build
 * and the dev server alike. The worker must be the same build: `prebuild` copies
 * `node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs` to `public/`, and
 * `vite.config.js` serves the image decoders it asks for (`pdfDecoders.js`).
 * `legacyBuild.test.js` holds them together. Vitest leaves react-pdf to Node,
 * which loads the default build; no unit test reads a PDF through react-pdf.
 */
export const PDFJS_LEGACY_ALIASES = [
    { find: /^pdfjs-dist$/, replacement: 'pdfjs-dist/legacy/build/pdf.mjs' },
    { find: /^pdfjs-dist\/web\/pdf_viewer\.mjs$/, replacement: 'pdfjs-dist/legacy/web/pdf_viewer.mjs' },
];
