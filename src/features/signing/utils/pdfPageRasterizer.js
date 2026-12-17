/**
 * PDF loading + page rasterization for the AI Field Assistant.
 *
 * Isolated in its own module for two reasons: it is the only part of the
 * assistant that needs a browser canvas, and keeping it separate lets the
 * orchestration hook be tested without PDF.js or a real canvas.
 *
 * PRIVACY: rendered images live only in memory for the duration of one scan.
 * Nothing here writes to Storage, IndexedDB, localStorage or the DOM.
 */

import { pdfjs } from 'react-pdf';
import { PDF_DOCUMENT_OPTIONS } from '@lib/pdf/pdfWorker';
import { RASTER_MAX_WIDTH, RASTER_QUALITY } from './imageCompression';

// The company's document reader takes it from here, with the rasterizer.
export { compressImageFile } from './imageCompression';

/**
 * Load a File/Blob into a PDF.js document.
 * The caller owns the returned document: release it with `releasePdfDocument`.
 */
export async function loadPdfDocument(file) {
    const data = await file.arrayBuffer();
    return pdfjs.getDocument({ data, ...PDF_DOCUMENT_OPTIONS }).promise;
}

/**
 * Render one page to a JPEG data URL.
 *
 * @returns {Promise<string|null>} null when the environment has no usable canvas.
 */
export async function renderPageToDataUrl(pdfDocument, pageNumber, options = {}) {
    const maxWidth = options.maxWidth || RASTER_MAX_WIDTH;
    const quality = options.quality || RASTER_QUALITY;

    const page = await pdfDocument.getPage(pageNumber);
    const baseViewport = page.getViewport({ scale: 1 });
    const scale = Math.min(2, Math.max(0.5, maxWidth / baseViewport.width));
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) return null;

    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);

    await page.render({ canvasContext: context, viewport }).promise;

    const dataUrl = canvas.toDataURL('image/jpeg', quality);

    // Drop the backing bitmap immediately; a full-page render is several MB.
    canvas.width = 0;
    canvas.height = 0;

    return typeof dataUrl === 'string' && dataUrl.startsWith('data:image/') ? dataUrl : null;
}
