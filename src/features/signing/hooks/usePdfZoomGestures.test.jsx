import React from 'react';
import { describe, expect, it } from 'vitest';
import { act, render } from '@testing-library/react';
import { usePdfZoomGestures } from './usePdfZoomGestures';
import { computeZoomScrollOffsets } from '@features/signing/utils/envelopePdfZoom';

/**
 * The zoom hook against a modelled layout, since the test DOM lays nothing out.
 * The scroller is `view.width` × `view.height` at the client origin, with a
 * `view.gutter` each side and `view.top` above the page stack. The stack is
 * `view.fit` px wide at zoom 1 and, like `mx-auto` in the signing room, sits
 * centred while it is narrower than the space between the gutters and at the
 * gutter once it is wider. One field sits on the stack at `view.field` (stack
 * px at zoom 1).
 */
const DESKTOP = { width: 1000, height: 600, gutter: 20, top: 32, fit: 800, field: { x: 30, y: 200, w: 140, h: 12 } };
// A phone: the stack fills the space between the gutters at every zoom.
const PHONE = { width: 390, height: 700, gutter: 8, top: 16, fit: 374, field: { x: 40, y: 120, w: 90, h: 10 } };

function renderZoom(view) {
    let api;
    function Harness() {
        api = usePdfZoomGestures();
        const { zoom } = api;
        const { x, y, w, h } = view.field;
        return (
            <div ref={api.setScrollerEl} data-testid="scroller">
                <div ref={api.contentRef} data-testid="stack" style={{ width: `${view.fit * zoom}px` }}>
                    <span
                        data-testid="field"
                        style={{ left: `${x * zoom}px`, top: `${y * zoom}px`, width: `${w * zoom}px`, height: `${h * zoom}px` }}
                    />
                </div>
            </div>
        );
    }
    const { getByTestId } = render(<Harness />);
    const scroller = getByTestId('scroller');
    const stack = getByTestId('stack');
    const field = getByTestId('field');

    const scroll = { left: 0, top: 0 };
    const px = (value) => parseFloat(value);
    const stackLeft = () => view.gutter + Math.max(0, (view.width - 2 * view.gutter - px(stack.style.width)) / 2);
    Object.defineProperties(scroller, {
        clientWidth: { configurable: true, get: () => view.width },
        clientHeight: { configurable: true, get: () => view.height },
        scrollLeft: { configurable: true, get: () => scroll.left, set: (v) => { scroll.left = v; } },
        scrollTop: { configurable: true, get: () => scroll.top, set: (v) => { scroll.top = v; } },
        getBoundingClientRect: {
            configurable: true,
            value: () => ({ left: 0, top: 0, right: view.width, bottom: view.height, width: view.width, height: view.height }),
        },
    });
    Object.defineProperties(stack, {
        offsetLeft: { configurable: true, get: stackLeft },
        offsetTop: { configurable: true, get: () => view.top },
    });
    /** Where a stack point (px in the current layout) shows in the scroller. */
    const onScreen = (sx, sy) => ({ x: stackLeft() + sx - scroll.left, y: view.top + sy - scroll.top });
    Object.defineProperty(field, 'getBoundingClientRect', {
        configurable: true,
        value: () => {
            const { x, y } = onScreen(px(field.style.left), px(field.style.top));
            const width = px(field.style.width);
            const height = px(field.style.height);
            return { left: x, top: y, right: x + width, bottom: y + height, width, height };
        },
    });

    /** The stack point (at zoom 1) under a scroller point. */
    const pointUnder = (x, y) => ({ x: (scroll.left + x - stackLeft()) / api.zoom, y: (scroll.top + y - view.top) / api.zoom });
    return { api: () => api, scroller, field, scroll, onScreen, pointUnder, stackLeft };
}

/** A touch event carrying `touches` at the given client points. */
function touch(type, points) {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'touches', { value: points.map(([clientX, clientY]) => ({ clientX, clientY })) });
    return event;
}

describe('usePdfZoomGestures', () => {
    it('the zoom buttons keep the middle of the view in place while a centred stack moves to the gutter', () => {
        const room = renderZoom(DESKTOP);
        expect(room.stackLeft()).toBe(100); // 800px centred in 1000 − 2 × 20
        const middle = room.pointUnder(500, 300);

        act(() => room.api().zoomIn());

        expect(room.api().zoom).toBe(1.5);
        expect(room.stackLeft()).toBe(20); // 1200px no longer fits: at the gutter
        expect(room.onScreen(middle.x * 1.5, middle.y * 1.5)).toEqual({ x: 500, y: 300 });
        expect(room.scroll).toEqual({ left: 120, top: 134 });
    });

    it('a pinch keeps the point between the fingers in place while a centred stack moves to the gutter', () => {
        const room = renderZoom(DESKTOP);
        const between = room.pointUnder(300, 300);

        room.scroller.dispatchEvent(touch('touchstart', [[260, 300], [340, 300]]));
        room.scroller.dispatchEvent(touch('touchmove', [[220, 300], [380, 300]]));
        act(() => { room.scroller.dispatchEvent(touch('touchend', [])); });

        expect(room.api().zoom).toBe(2);
        expect(room.stackLeft()).toBe(20);
        expect(room.onScreen(between.x * 2, between.y * 2)).toEqual({ x: 300, y: 300 });
    });

    it('a field zoomed to near the left edge of a centred stack ends wholly in view, centred where it was', () => {
        const room = renderZoom(DESKTOP);
        const before = room.field.getBoundingClientRect();
        expect(before.left).toBe(130);

        act(() => room.api().zoomToElement(room.field, 2));

        expect(room.api().zoom).toBe(2);
        const after = room.field.getBoundingClientRect();
        // Its centre stays where it was (`fieldCentreAfterZoom`), so it starts
        // 60px in; with the stack's old place it would start 20px off screen.
        expect(after.left + after.width / 2).toBe(before.left + before.width / 2);
        expect(after.top + after.height / 2).toBe(before.top + before.height / 2);
        expect(after.left).toBeGreaterThanOrEqual(12);
        expect(after.right).toBeLessThanOrEqual(DESKTOP.width - 12);
    });

    it('where the stack does not move, scrolls exactly as the one-offset math does', () => {
        const room = renderZoom(PHONE);
        room.scroll.top = 90;
        const expected = computeZoomScrollOffsets({
            scrollLeft: 0,
            scrollTop: 90,
            startMidX: PHONE.width / 2,
            startMidY: PHONE.height / 2,
            oldZoom: 1,
            newZoom: 1.5,
            contentOffsetX: PHONE.gutter,
            contentOffsetY: PHONE.top,
        });

        act(() => room.api().zoomIn());

        expect(room.stackLeft()).toBe(PHONE.gutter);
        expect(room.scroll).toEqual({ left: expected.scrollLeft, top: expected.scrollTop });
    });
});
