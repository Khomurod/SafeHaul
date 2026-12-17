import { useEffect, useRef } from 'react';
import { onPdfDecoderUnavailable, pdfDecoderRequestsMade } from '@lib/pdf/pdfDecoderFetch';

export const DECODER_UNAVAILABLE_WARNING =
    "A scanned image in this PDF didn't load, so part of a page may be blank. Reload the page before you place fields.";

/**
 * Warns once per open document when a scanned or faxed image in it cannot be
 * drawn: pdf.js leaves the image out and still calls the page drawn
 * (`pdfDecoderFetch.js`), so fields placed over it could miss what the page
 * prints. Only the requests made after `file` opened count, so a document
 * replaced by another one says nothing about it.
 */
export function usePdfDecoderWarning(file, showWarning) {
    // The latest `showWarning`, so a new function never resubscribes and so
    // forgets which requests came before the document opened.
    const warn = useRef(showWarning);
    useEffect(() => {
        warn.current = showWarning;
    });

    useEffect(() => {
        if (!file) return undefined;
        const requestsBefore = pdfDecoderRequestsMade();
        let warned = false;
        return onPdfDecoderUnavailable((url, requestNumber) => {
            if (warned || requestNumber <= requestsBefore) return;
            warned = true;
            warn.current?.(DECODER_UNAVAILABLE_WARNING);
        });
    }, [file]);
}
