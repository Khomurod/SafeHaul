/**
 * The image decoders pdf.js loads while it reads a PDF, served by this site.
 *
 * pdf.js 6 decodes JBIG2 and CCITT fax images, which is how scanners and fax
 * machines store a page, and JPEG 2000 images with modules it fetches from the
 * `wasmUrl` option: WebAssembly, or the plain-JavaScript copy it falls back to
 * where WebAssembly is turned off. Without them it leaves those images out, so a
 * scanned or faxed page opens blank. pdf.js 5 still decoded JBIG2 and fax images
 * itself; JPEG 2000 images already needed their module, and were left out here.
 *
 * `vite.config.js` (`servePdfDecoders`) copies each file from `node_modules` into
 * the build and serves it on the dev server, at the same URL, under a directory
 * that names the pdf.js version, so a browser never pairs one version's decoder
 * with another's worker. Nothing is committed. `pdfWorker.js` hands the
 * directory to every PDF the app opens, whose page fetches the decoders and says
 * when it cannot (`pdfDecoderFetch.js`); `legacyBuild.test.js` checks the list
 * against what the installed worker asks for and draws such images with it.
 *
 * Plain constants and no imports: `vite.config.js` reads this module in Node.
 */

/** Change with pdfjs-dist: the build refuses a version it does not name. */
export const PDF_DECODER_BASE = '/pdf/pdfjs-6.5.438';

/** Each served file under PDF_DECODER_BASE, by the installed file it is copied from, with its licence. */
export const PDF_DECODER_FILES = {
    'jbig2.wasm': 'pdfjs-dist/wasm/jbig2.wasm',
    'jbig2_nowasm_fallback.js': 'pdfjs-dist/wasm/jbig2_nowasm_fallback.js',
    'LICENSE_JBIG2': 'pdfjs-dist/wasm/LICENSE_JBIG2',
    'LICENSE_PDFJS_JBIG2': 'pdfjs-dist/wasm/LICENSE_PDFJS_JBIG2',
    'openjpeg.wasm': 'pdfjs-dist/wasm/openjpeg.wasm',
    'openjpeg_nowasm_fallback.js': 'pdfjs-dist/wasm/openjpeg_nowasm_fallback.js',
    'LICENSE_OPENJPEG': 'pdfjs-dist/wasm/LICENSE_OPENJPEG',
    'LICENSE_PDFJS_OPENJPEG': 'pdfjs-dist/wasm/LICENSE_PDFJS_OPENJPEG',
};
