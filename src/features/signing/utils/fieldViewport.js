/**
 * Keyboard-aware "scroll the active field into view" for the signing room.
 *
 * On phones the virtual keyboard shrinks the *visual* viewport without
 * resizing the layout viewport, so `scrollIntoView({ block: 'center' })` can
 * happily center a field underneath the keyboard. We instead measure the
 * visible region via window.visualViewport (when available) and nudge the
 * document scroller just enough to place the field in a comfortable band.
 */
import { SIGNER_ZOOM_MAX, SIGNER_ZOOM_MIN, clampSignerZoom } from '@features/signing/utils/envelopePdfZoom';

/** A field this tall (CSS px) holds 16px typing comfortably. */
export const COMFORTABLE_FIELD_PX = 28;
/** The space kept between a field and the edges of the visible document. */
export const FIELD_VIEW_MARGIN_PX = 12;

/**
 * Pure math: scroll delta needed to bring [fieldTop, fieldBottom] (client px)
 * into the band between headerOffset and ~55% of the visible viewport height.
 * Positive delta = scroll down. Returns 0 when already comfortably visible.
 */
export function computeScrollAdjustment({
    fieldTop,
    fieldBottom,
    viewportTop = 0,
    viewportHeight,
    headerOffset = 0,
}) {
    if (!Number.isFinite(viewportHeight) || viewportHeight <= 0) return 0;

    const visibleTop = viewportTop + headerOffset;
    // Keep the field in the upper half so the keyboard (bottom ~45%) never covers it.
    const comfortBottom = viewportTop + viewportHeight * 0.55;

    if (fieldBottom > comfortBottom) {
        return fieldBottom - comfortBottom;
    }
    if (fieldTop < visibleTop) {
        return fieldTop - visibleTop; // negative → scroll up
    }
    return 0;
}

/**
 * Pure math: sideways scroll delta that brings [fieldLeft, fieldRight] (client
 * px) inside [viewLeft + margin, viewRight - margin]; a field wider than that
 * is aligned on its left edge. Positive delta = scroll right.
 */
export function computeHorizontalAdjustment({ fieldLeft, fieldRight, viewLeft, viewRight, margin = FIELD_VIEW_MARGIN_PX }) {
    if (![fieldLeft, fieldRight, viewLeft, viewRight].every(Number.isFinite)) return 0;
    const left = viewLeft + margin;
    const right = viewRight - margin;
    if (fieldLeft < left || fieldRight - fieldLeft > right - left) return fieldLeft - left;
    if (fieldRight > right) return fieldRight - right;
    return 0;
}

/**
 * The zoom at which a focused field is comfortable to type into: about
 * `COMFORTABLE_FIELD_PX` tall, but never wider than the visible width less a
 * margin each side. Never below the current zoom (focusing a field does not
 * zoom out), and within the room's zoom range.
 */
export function comfortableFieldZoom({
    zoom,
    fieldWidth,
    fieldHeight,
    viewWidth,
    comfortableHeight = COMFORTABLE_FIELD_PX,
    margin = FIELD_VIEW_MARGIN_PX,
}) {
    if (!(fieldWidth > 0) || !(fieldHeight > 0)) return zoom;
    const byHeight = zoom * (comfortableHeight / fieldHeight);
    const byWidth = viewWidth > 2 * margin ? zoom * ((viewWidth - 2 * margin) / fieldWidth) : Infinity;
    return clampSignerZoom(Math.max(zoom, Math.min(byHeight, byWidth)), SIGNER_ZOOM_MIN, SIGNER_ZOOM_MAX);
}

/**
 * Where a field's centre should sit in the scroller (px from its top-left)
 * after it grows by `scale`, so the whole field is on screen: its centre stays
 * put when it can, otherwise it moves just enough to keep a margin from each
 * edge; a field too large for the view keeps its left (top) edge at the margin.
 */
export function fieldCentreAfterZoom({ left, top, width, height, scale, viewWidth, viewHeight, margin = FIELD_VIEW_MARGIN_PX }) {
    const place = (start, size, view) => {
        const grown = size * scale;
        const centre = start + size / 2;
        if (grown + 2 * margin >= view) return margin + grown / 2;
        return Math.min(Math.max(centre, margin + grown / 2), view - margin - grown / 2);
    };
    return { x: place(left, width, viewWidth), y: place(top, height, viewHeight) };
}

/**
 * DOM wrapper. Waits out the keyboard animation, then scrolls the document
 * scroller (the signing room's overflow container) by the computed deltas:
 * down or up into the band above the keyboard, and sideways so the whole field
 * is in view.
 */
export function ensureFieldVisible(fieldEl, scrollerEl, { headerOffset = 64, delay = 300 } = {}) {
    if (!fieldEl || !scrollerEl) return;
    setTimeout(() => {
        if (!fieldEl.isConnected) return;
        const rect = fieldEl.getBoundingClientRect();
        const vv = typeof window !== 'undefined' ? window.visualViewport : null;
        const delta = computeScrollAdjustment({
            fieldTop: rect.top,
            fieldBottom: rect.bottom,
            viewportTop: vv ? vv.offsetTop : 0,
            viewportHeight: vv ? vv.height : window.innerHeight,
            headerOffset,
        });
        const view = scrollerEl.getBoundingClientRect();
        const deltaX = computeHorizontalAdjustment({
            fieldLeft: rect.left,
            fieldRight: rect.right,
            viewLeft: view.left,
            viewRight: view.left + scrollerEl.clientWidth,
        });
        if (delta !== 0 || deltaX !== 0) {
            if (typeof scrollerEl.scrollBy === 'function') {
                scrollerEl.scrollBy({ top: delta, left: deltaX, behavior: 'smooth' });
            } else {
                // Older engines / test DOMs without Element.scrollBy
                scrollerEl.scrollTop += delta;
                scrollerEl.scrollLeft += deltaX;
            }
        }
    }, delay);
}
