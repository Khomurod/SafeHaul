/**
 * How the envelope editor shows a document: the compact (phone) editor opens
 * it fitted to the room the page really has, and reports which page is on
 * screen and what part of it. The desktop keeps 100% and its own Fit Width.
 * jsdom has no layout, so the canvas, page and scroller sizes are stated on
 * stand-in elements. All files are artificial.
 */
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useEnvelopeDocumentControls } from './useEnvelopeDocumentControls';
import { PDF_VIEWPORT_WIDTH_DEFAULT, PDF_VIEWPORT_WIDTH_MIN } from '@features/signing/utils/envelopePdfZoom';

const pdf = (name) => new File(['%PDF-1.4 artificial'], name, { type: 'application/pdf' });

function renderControls(initialProps = {}) {
    const hook = renderHook((props) => useEnvelopeDocumentControls({
        hydrating: false,
        isCompact: false,
        showError: vi.fn(),
        setTitle: vi.fn(),
        setSaveState: vi.fn(),
        resetEditorHistory: vi.fn(),
        setSelectedFieldId: vi.fn(),
        ...props,
    }), { initialProps });
    /**
     * The canvas column and the scrolling canvas inside it, `clientWidth` px
     * wide: the scroller has the workbench's 32px padding (`p-ds-8`), so a page
     * has `clientWidth - 64` px of room, its 2px border on each side included.
     */
    const setCanvasWidth = (clientWidth, clientHeight = 700) => {
        hook.result.current.canvasRef.current = { clientWidth, clientHeight };
        const scroller = document.createElement('div');
        scroller.style.padding = '32px';
        Object.defineProperty(scroller, 'clientWidth', { value: clientWidth });
        document.body.append(scroller);
        appended.push(scroller);
        hook.result.current.pdfWorkbenchRef.current = scroller;
    };
    const upload = (file) => act(() => hook.result.current.handleFileChange({ target: { files: [file] } }));
    return { ...hook, setCanvasWidth, upload };
}

/** Stand-in scrollers attached for `getComputedStyle`, removed after each test. */
const appended = [];

afterEach(() => {
    appended.splice(0).forEach((element) => element.remove());
});

describe('useEnvelopeDocumentControls — the width a document opens at', () => {
    it('opens a document fitted to the width in the compact editor, border and all', () => {
        const { result, setCanvasWidth, upload } = renderControls({ isCompact: true });
        setCanvasWidth(390);
        upload(pdf('artificial.pdf'));
        // 390 - 64 of padding - 4 of border.
        expect(result.current.pdfViewportWidth).toBe(322);
    });

    it.each([
        [360, 292],
        [320, 252],
    ])('fits a %ipx phone below the zoom floor rather than overflow it', (canvas, expected) => {
        const { result, setCanvasWidth, upload } = renderControls({ isCompact: true });
        setCanvasWidth(canvas);
        upload(pdf('artificial.pdf'));
        expect(result.current.pdfViewportWidth).toBe(expected);
        expect(expected).toBeLessThan(PDF_VIEWPORT_WIDTH_MIN);
    });

    it('never enlarges a page that already fits a compact screen', () => {
        // A tablet: 100% (700px) fits a 900px canvas, so it stays 100%.
        const { result, setCanvasWidth, upload } = renderControls({ isCompact: true });
        setCanvasWidth(900);
        upload(pdf('artificial.pdf'));
        expect(result.current.pdfViewportWidth).toBe(PDF_VIEWPORT_WIDTH_DEFAULT);
    });

    it('keeps 100% on a computer', () => {
        const { result, setCanvasWidth, upload } = renderControls({ isCompact: false });
        setCanvasWidth(1100);
        upload(pdf('artificial.pdf'));
        expect(result.current.pdfViewportWidth).toBe(PDF_VIEWPORT_WIDTH_DEFAULT);
    });

    it('leaves a zoom the user chose afterwards alone', () => {
        const { result, rerender, setCanvasWidth, upload } = renderControls({ isCompact: true });
        setCanvasWidth(390);
        upload(pdf('artificial.pdf'));
        act(() => result.current.setPdfViewportWidth(500));
        rerender({ isCompact: true });
        expect(result.current.pdfViewportWidth).toBe(500);
    });

    it('fits each new document once', () => {
        const { result, setCanvasWidth, upload } = renderControls({ isCompact: true });
        setCanvasWidth(390);
        upload(pdf('first.pdf'));
        act(() => result.current.setPdfViewportWidth(600));
        setCanvasWidth(412);
        upload(pdf('second.pdf'));
        expect(result.current.pdfViewportWidth).toBe(344);
    });

    it('does not refit a document first shown on a wide screen when the window narrows', () => {
        const { result, rerender, setCanvasWidth, upload } = renderControls({ isCompact: false });
        setCanvasWidth(1100);
        upload(pdf('artificial.pdf'));
        setCanvasWidth(390);
        rerender({ isCompact: true });
        expect(result.current.pdfViewportWidth).toBe(PDF_VIEWPORT_WIDTH_DEFAULT);
    });

    it('fits a document loaded for correction once it is shown', () => {
        const { result, rerender, setCanvasWidth } = renderControls({ isCompact: true, hydrating: true });
        act(() => result.current.setFile(pdf('stored.pdf')));
        expect(result.current.pdfViewportWidth).toBe(PDF_VIEWPORT_WIDTH_DEFAULT);
        setCanvasWidth(390);
        rerender({ isCompact: true, hydrating: false });
        expect(result.current.pdfViewportWidth).toBe(322);
    });
});

describe('useEnvelopeDocumentControls — Fit Width and Fit Page', () => {
    it('fits a compact canvas to the room the page has, never wider', () => {
        const { result, setCanvasWidth } = renderControls({ isCompact: true });
        setCanvasWidth(360);
        act(() => result.current.handleFitWidth());
        expect(result.current.pdfViewportWidth).toBe(292);

        // A tall canvas: Fit Page would allow the whole width, and still stops at the room.
        setCanvasWidth(360, 2000);
        act(() => result.current.handleFitPage());
        expect(result.current.pdfViewportWidth).toBe(292);
    });

    it('keeps the desktop Fit Width and its zoom floor exactly', () => {
        const { result, setCanvasWidth } = renderControls({ isCompact: false });
        setCanvasWidth(1100);
        act(() => result.current.handleFitWidth());
        expect(result.current.pdfViewportWidth).toBe(1036);

        setCanvasWidth(300);
        act(() => result.current.handleFitWidth());
        expect(result.current.pdfViewportWidth).toBe(PDF_VIEWPORT_WIDTH_MIN);
    });

    it('keeps the desktop Fit Page exactly', () => {
        const { result, setCanvasWidth } = renderControls({ isCompact: false });
        setCanvasWidth(1100, 700);
        act(() => result.current.handleFitPage());
        // (700 - 64) / (11 / 8.5), the letter-size ratio before a page has loaded.
        expect(result.current.pdfViewportWidth).toBe(491);
    });
});

describe('useEnvelopeDocumentControls — getVisiblePageRegion', () => {
    /** A stand-in element: a client rectangle, a border and a content size. */
    const element = ({ left, top, border = 0, width, height }) => ({
        getBoundingClientRect: () => ({
            left, top, right: left + width + 2 * border, bottom: top + height + 2 * border,
            width: width + 2 * border, height: height + 2 * border,
        }),
        clientLeft: border,
        clientTop: border,
        clientWidth: width,
        clientHeight: height,
    });

    it('is the whole page when all of it is on screen', () => {
        const { result } = renderControls({ isCompact: true });
        result.current.pageRefs.current[1] = element({ left: 30, top: 190, border: 2, width: 326, height: 422 });
        result.current.pdfWorkbenchRef.current = element({ left: 0, top: 158, width: 390, height: 600 });
        expect(result.current.getVisiblePageRegion(1)).toEqual({ left: 0, top: 0, right: 100, bottom: 100 });
    });

    it('is the part inside the scrolling canvas when the page is scrolled', () => {
        const { result } = renderControls({ isCompact: true });
        // Content box 400 x 1000 from (0, -298); the canvas shows y 2..402.
        result.current.pageRefs.current[1] = element({ left: -2, top: -300, border: 2, width: 400, height: 1000 });
        result.current.pdfWorkbenchRef.current = element({ left: 0, top: 2, width: 400, height: 400 });
        const region = result.current.getVisiblePageRegion(1);
        expect(region.left).toBeCloseTo(0);
        expect(region.right).toBeCloseTo(100);
        expect(region.top).toBeCloseTo(30);
        expect(region.bottom).toBeCloseTo(70);
    });

    it('is null for a page that is not rendered', () => {
        const { result } = renderControls({ isCompact: true });
        result.current.pdfWorkbenchRef.current = element({ left: 0, top: 0, width: 400, height: 400 });
        expect(result.current.getVisiblePageRegion(2)).toBeNull();
    });

    describe('after a pinch zoom', () => {
        afterEach(() => {
            delete window.visualViewport;
        });

        it('is the part inside the zoomed-in view, not the whole window', () => {
            const { result } = renderControls({ isCompact: true });
            // Content box 400 x 1000 at the window's top-left; the canvas shows all of the window.
            result.current.pageRefs.current[1] = element({ left: -2, top: -2, border: 2, width: 400, height: 1000 });
            result.current.pdfWorkbenchRef.current = element({ left: 0, top: 0, width: 400, height: 1000 });
            // Zoomed in 2.5 times on the lower right: 160 x 400 from (200, 500).
            window.visualViewport = { offsetLeft: 200, offsetTop: 500, width: 160, height: 400 };
            const region = result.current.getVisiblePageRegion(1);
            expect(region.left).toBeCloseTo(50);
            expect(region.right).toBeCloseTo(90);
            expect(region.top).toBeCloseTo(50);
            expect(region.bottom).toBeCloseTo(90);
        });

        it('is null for a page outside the zoomed-in view', () => {
            const { result } = renderControls({ isCompact: true });
            result.current.pageRefs.current[1] = element({ left: 0, top: 0, width: 400, height: 400 });
            result.current.pdfWorkbenchRef.current = element({ left: 0, top: 0, width: 400, height: 1000 });
            window.visualViewport = { offsetLeft: 0, offsetTop: 600, width: 160, height: 400 };
            expect(result.current.getVisiblePageRegion(1)).toBeNull();
        });
    });
});

describe('useEnvelopeDocumentControls — getPlacementTarget', () => {
    const element = ({ left, top, width, height }) => ({
        getBoundingClientRect: () => ({ left, top, right: left + width, bottom: top + height, width, height }),
        clientLeft: 0,
        clientTop: 0,
        clientWidth: width,
        clientHeight: height,
    });

    it('is the active page and the part of it on screen when there is one', () => {
        const { result } = renderControls({ isCompact: true });
        result.current.pageRefs.current[1] = element({ left: 0, top: 0, width: 400, height: 400 });
        result.current.pageRefs.current[2] = element({ left: 0, top: 432, width: 400, height: 400 });
        result.current.pdfWorkbenchRef.current = element({ left: 0, top: 0, width: 400, height: 600 });
        const target = result.current.getPlacementTarget(2);
        expect(target.page).toBe(2);
        expect(target.region).toEqual({ left: 0, right: 100, top: 0, bottom: 42 });
    });

    it('is the page most on screen when the active page is out of view', () => {
        const { result } = renderControls({ isCompact: true });
        // Zoomed in: page 1 fills the canvas, page 2 is far below it.
        result.current.pageRefs.current[1] = element({ left: 0, top: -300, width: 1200, height: 1600 });
        result.current.pageRefs.current[2] = element({ left: 0, top: 1332, width: 1200, height: 1600 });
        result.current.pageRefs.current[3] = null;
        result.current.pdfWorkbenchRef.current = element({ left: 0, top: 0, width: 400, height: 600 });
        const target = result.current.getPlacementTarget(2);
        expect(target.page).toBe(1);
        expect(target.region.top).toBeCloseTo(18.75);
        expect(target.region.bottom).toBeCloseTo(56.25);
    });

    it('is the active page with no region when nothing can be measured', () => {
        const { result } = renderControls({ isCompact: true });
        expect(result.current.getPlacementTarget(3)).toEqual({ page: 3, region: null });
    });
});
