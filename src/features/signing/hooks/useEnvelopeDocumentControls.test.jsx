/**
 * How the envelope editor shows a document: the compact (phone) editor opens
 * it fitted to the width, and reports what part of a page is on screen. The
 * desktop keeps 100%. jsdom has no layout, so the canvas, page and scroller
 * sizes are stated on stand-in elements. All files are artificial.
 */
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useEnvelopeDocumentControls } from './useEnvelopeDocumentControls';
import { PDF_VIEWPORT_WIDTH_DEFAULT } from '@features/signing/utils/envelopePdfZoom';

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
    const setCanvasWidth = (clientWidth) => {
        hook.result.current.canvasRef.current = { clientWidth, clientHeight: 700 };
    };
    const upload = (file) => act(() => hook.result.current.handleFileChange({ target: { files: [file] } }));
    return { ...hook, setCanvasWidth, upload };
}

describe('useEnvelopeDocumentControls — the width a document opens at', () => {
    it('opens a document fitted to the width in the compact editor', () => {
        const { result, setCanvasWidth, upload } = renderControls({ isCompact: true });
        setCanvasWidth(390);
        upload(pdf('artificial.pdf'));
        expect(result.current.pdfViewportWidth).toBe(326);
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
        expect(result.current.pdfViewportWidth).toBe(348);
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
        expect(result.current.pdfViewportWidth).toBe(326);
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
});
