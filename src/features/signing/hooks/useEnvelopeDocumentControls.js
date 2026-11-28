// The envelope editor's document and viewport controls, kept apart from
// `EnvelopeCreator.jsx` for the source-size standard.
// This hook owns the PDF itself and how it is shown: the selected file, the
// page count, which page is visible (IntersectionObserver), the page refs and
// dimensions, the viewport width with its wheel-zoom and fit handlers, and
// the upload picker with its size ceiling. Field placement and history stay
// outside and reach the document only through the values returned here.
// In the compact editor (`isCompact`) a document opens fitted to the width the
// canvas really has, and `getPlacementTarget` tells field placement which page
// is on screen and what part of it.
import { useState, useRef, useEffect, useCallback } from 'react';
import {
    PDF_VIEWPORT_WIDTH_DEFAULT,
    adjustPdfViewportWidth,
    clampPdfViewportWidth,
    fitPdfViewportWidth,
    fitPdfViewportWidthToRoom,
} from '@features/signing/utils/envelopePdfZoom';
import { mostVisiblePage, visiblePageRegion } from '@features/signing/utils/fieldPlacement';
import { SAVE_STATES } from '@features/signing/utils/editorSaveState';

// Upload ceiling. MUST stay <= the storage-rule limit (isValidFile in
// src/storage.rules), otherwise the client accepts files the server rejects.
const MAX_UPLOAD_MB = 20;
const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;

/**
 * The width a page may take in the scrolling canvas: its content box, inside
 * its padding and any scrollbar. Null before the canvas is laid out.
 */
function canvasRoomWidth(scroller) {
    if (!scroller || typeof window === 'undefined' || !(scroller instanceof window.Element)) return null;
    const style = window.getComputedStyle(scroller);
    const room = scroller.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0);
    return room > 0 ? room : null;
}

/**
 * What of the scrolling canvas is on screen, as a client rectangle: the canvas
 * cut by the visual viewport (what a pinch zoom or an on-screen keyboard
 * leaves in view), or by the window where the browser has none.
 */
function visibleCanvasFrame(scroller) {
    if (!scroller || typeof window === 'undefined') return null;
    const rect = scroller.getBoundingClientRect();
    const left = rect.left + scroller.clientLeft;
    const top = rect.top + scroller.clientTop;
    const view = window.visualViewport;
    const screen = view
        ? { left: view.offsetLeft, top: view.offsetTop, right: view.offsetLeft + view.width, bottom: view.offsetTop + view.height }
        : { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
    return {
        left: Math.max(left, screen.left),
        top: Math.max(top, screen.top),
        right: Math.min(left + scroller.clientWidth, screen.right),
        bottom: Math.min(top + scroller.clientHeight, screen.bottom),
    };
}

/** A page's content box (inside its border, where the field layer sits), as a client rectangle. */
function pageContentBox(pageEl) {
    const rect = pageEl.getBoundingClientRect();
    const left = rect.left + pageEl.clientLeft;
    const top = rect.top + pageEl.clientTop;
    return { left, top, right: left + pageEl.clientWidth, bottom: top + pageEl.clientHeight };
}

export function useEnvelopeDocumentControls({
    hydrating,
    isCompact = false,
    showError,
    setTitle,
    setSaveState,
    resetEditorHistory,
    setSelectedFieldId,
}) {
    const [file, setFile] = useState(null);
    const [numPages, setNumPages] = useState(null);

    // FEAT-1: Track the currently visible page for multi-page field placement
    const [activePage, setActivePage] = useState(1);
    const pageRefs = useRef({});

    const [pageDimensions, setPageDimensions] = useState({});
    const [pdfViewportWidth, setPdfViewportWidth] = useState(PDF_VIEWPORT_WIDTH_DEFAULT);

    const pdfWorkbenchRef = useRef(null);
    const canvasRef = useRef(null);
    const fileRef = useRef(null);

    useEffect(() => {
        fileRef.current = file;
    }, [file]);

    useEffect(() => {
        if (!file) {
            setPdfViewportWidth(PDF_VIEWPORT_WIDTH_DEFAULT);
        }
    }, [file]);

    /**
     * In the compact editor a document never opens wider than the canvas: one
     * that would is fitted to the room the page really has, border included
     * (`fitPdfViewportWidthToRoom`), and a page that already fits keeps its
     * size. Once per document, when it is first shown: any zoom the user
     * chooses afterwards stands, and a document first shown on a wide screen
     * keeps 100%.
     */
    const shownFileRef = useRef(null);
    useEffect(() => {
        if (hydrating || !file || shownFileRef.current === file) return;
        const fitted = isCompact
            ? fitPdfViewportWidthToRoom(canvasRoomWidth(pdfWorkbenchRef.current))
            : fitPdfViewportWidth(canvasRef.current?.clientWidth);
        if (fitted === null) return;
        shownFileRef.current = file;
        if (isCompact) setPdfViewportWidth((width) => Math.min(width, fitted));
    }, [file, hydrating, isCompact]);

    useEffect(() => {
        if (hydrating) return undefined;
        const el = pdfWorkbenchRef.current;
        if (!el) return undefined;

        const onWheel = (e) => {
            if (!fileRef.current) return;
            if (!(e.ctrlKey || e.metaKey)) return;
            if (!el.contains(e.target)) return;
            e.preventDefault();
            setPdfViewportWidth((w) => adjustPdfViewportWidth(w, e.deltaY, e.deltaMode));
        };

        el.addEventListener('wheel', onWheel, { passive: false });
        return () => el.removeEventListener('wheel', onWheel);
    }, [hydrating]);

    // FEAT-1: IntersectionObserver to track which page is visible
    useEffect(() => {
        if (!numPages) return;
        const observer = new IntersectionObserver(
            (entries) => {
                entries.forEach((entry) => {
                    if (entry.isIntersecting) {
                        const pageNum = parseInt(entry.target.dataset.pageNum);
                        if (pageNum) setActivePage(pageNum);
                    }
                });
            },
            { threshold: 0.5 }
        );
        Object.values(pageRefs.current).forEach((el) => {
            if (el) observer.observe(el);
        });
        return () => observer.disconnect();
    }, [numPages, file]);

    /** Scroll a page into view; the IntersectionObserver then updates activePage. */
    const goToPage = useCallback((page) => {
        const target = pageRefs.current?.[page];
        if (target?.scrollIntoView) target.scrollIntoView({ block: 'start', behavior: 'smooth' });
        setActivePage(page);
    }, []);

    /**
     * Fit Width / Fit Page.
     *
     * Both express themselves as a viewport WIDTH, because that is the single
     * dimension the workbench renders from — so fitting cannot desynchronise
     * the field overlays from the page.
     *
     * In the compact editor neither is ever wider than the room the page has,
     * border included, even below the zoom floor on a narrow phone.
     */
    const handleFitWidth = useCallback(() => {
        // Leaves the canvas gutter so the page is not flush against the rails.
        const fitted = isCompact
            ? fitPdfViewportWidthToRoom(canvasRoomWidth(pdfWorkbenchRef.current))
            : fitPdfViewportWidth(canvasRef.current?.clientWidth);
        if (fitted === null) return;
        setPdfViewportWidth(fitted);
    }, [isCompact]);

    const handleFitPage = useCallback(() => {
        const availableHeight = canvasRef.current?.clientHeight;
        const availableWidth = canvasRef.current?.clientWidth;
        if (!availableHeight || !availableWidth) return;
        const dims = pageDimensions[activePage];
        const ratio = dims && dims.width > 0 ? dims.height / dims.width : 11 / 8.5;
        const widthThatFitsHeight = (availableHeight - 64) / ratio;
        const fitted = clampPdfViewportWidth(Math.min(availableWidth - 64, widthThatFitsHeight));
        const room = isCompact ? fitPdfViewportWidthToRoom(canvasRoomWidth(pdfWorkbenchRef.current)) : null;
        setPdfViewportWidth(room === null ? fitted : Math.min(fitted, room));
    }, [pageDimensions, activePage, isCompact]);

    const handleFileChange = (e) => {
        const selected = e.target.files[0];
        if (selected && selected.type === 'application/pdf') {
            // Keep this limit in lock-step with the storage rule (isValidFile in
            // storage.rules, currently < 20MB). If the client accepts a file the
            // rule rejects, the upload fails server-side and surfaces as an opaque
            // error — so the two limits MUST match.
            if (selected.size >= MAX_UPLOAD_BYTES) {
                showError(`File too large. Maximum size is ${MAX_UPLOAD_MB}MB.`);
                return;
            }
            setFile(selected);
            setNumPages(null); // RACE FIX: Wipe stale page count before new document loads
            setTitle(selected.name.replace('.pdf', ''));
            // A different document invalidates every placement, so the history
            // starts again rather than letting undo reach fields that belonged
            // to the previous PDF.
            resetEditorHistory([], { markClean: false });
            setSelectedFieldId(null);
            setSaveState(SAVE_STATES.UNSAVED);
        } else {
            showError('Please upload a valid PDF file.');
        }
    };

    /**
     * The part of `page` on screen now, in page percent, or null when none of
     * it is: the page's content box (inside its border, where the field layer
     * sits) cut by the scrolling canvas and the visual viewport.
     */
    const getVisiblePageRegion = useCallback((page) => {
        const pageEl = pageRefs.current?.[page];
        const frame = visibleCanvasFrame(pdfWorkbenchRef.current);
        if (!pageEl || !frame) return null;
        return visiblePageRegion(pageContentBox(pageEl), frame);
    }, []);

    /**
     * Where a field added now goes in the compact editor: `preferredPage` (the
     * active page) and the part of it on screen. When none of it is on screen
     * — `activePage` follows the IntersectionObserver, which can leave it on a
     * page scrolled or zoomed out of view — the page with the most area on
     * screen instead. With nothing measurable, the preferred page and no region.
     */
    const getPlacementTarget = useCallback((preferredPage) => {
        const region = getVisiblePageRegion(preferredPage);
        if (region) return { page: preferredPage, region };
        const frame = visibleCanvasFrame(pdfWorkbenchRef.current);
        const pages = Object.entries(pageRefs.current || {})
            .filter(([, pageEl]) => pageEl)
            .map(([page, pageEl]) => ({ page: Number(page), box: pageContentBox(pageEl) }));
        const page = mostVisiblePage(pages, frame);
        if (page === null) return { page: preferredPage, region: null };
        return { page, region: getVisiblePageRegion(page) };
    }, [getVisiblePageRegion]);

    const onPageLoadSuccess = (page) => {
        setPageDimensions(prev => ({ ...prev, [page.pageNumber]: { width: page.width, height: page.height } }));
    };

    return {
        file,
        setFile,
        fileRef,
        numPages,
        setNumPages,
        activePage,
        setActivePage,
        pageRefs,
        pageDimensions,
        pdfViewportWidth,
        setPdfViewportWidth,
        pdfWorkbenchRef,
        canvasRef,
        goToPage,
        handleFitWidth,
        handleFitPage,
        handleFileChange,
        onPageLoadSuccess,
        getVisiblePageRegion,
        getPlacementTarget,
    };
}
