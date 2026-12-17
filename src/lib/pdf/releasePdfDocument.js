/**
 * Release a PDF this application loaded itself with `pdfjs.getDocument`: its
 * worker, its parsed pages and its copy of the file. Documents react-pdf's
 * `<Document>` loads are react-pdf's to release.
 *
 * pdf.js 6 removed `PDFDocumentProxy.destroy()`. The loading task that produced
 * the document is what destroys it now, so a call through `destroy?.()` would
 * quietly do nothing and leave a worker running for every scan or import.
 *
 * No imports, so the screens that release a document do not load pdf.js to do it.
 */
export async function releasePdfDocument(pdfDocument) {
    if (!pdfDocument) return; // the load failed: there is nothing to release
    await pdfDocument.loadingTask.destroy();
}
