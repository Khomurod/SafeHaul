/** Default PDF preview width in px (matches legacy EnvelopeCreator behavior). */
export const PDF_VIEWPORT_WIDTH_DEFAULT = 700;

export const PDF_VIEWPORT_WIDTH_MIN = 320;

export const PDF_VIEWPORT_WIDTH_MAX = 1400;

/** WheelEvent.deltaMode values */
export const DELTA_PIXEL = 0;
export const DELTA_LINE = 1;
export const DELTA_PAGE = 2;

export function clampPdfViewportWidth(width) {
  const n = Number(width);
  if (Number.isNaN(n)) return PDF_VIEWPORT_WIDTH_DEFAULT;
  return Math.min(PDF_VIEWPORT_WIDTH_MAX, Math.max(PDF_VIEWPORT_WIDTH_MIN, Math.round(n)));
}

/** The canvas gutter Fit Width leaves, so the page is not flush against the rails. */
export const PDF_FIT_GUTTER = 64;

/**
 * Fit Width: the viewport width that fills a canvas `availableWidth` px wide,
 * less the gutter, within the zoom bounds. Null when there is no width to fit.
 */
export function fitPdfViewportWidth(availableWidth) {
  const available = Number(availableWidth);
  if (!Number.isFinite(available) || available <= 0) return null;
  return clampPdfViewportWidth(available - PDF_FIT_GUTTER);
}

/** The page's border on each side (`border-2` in `PdfFieldWorkbench`), drawn outside its width. */
export const PDF_PAGE_BORDER = 2;

/**
 * Fit Width in the compact (phone and tablet) editor: the widest page that,
 * with its border, fits `roomWidth`, the canvas's content box (inside its
 * padding and any scrollbar). Never wider than that room, so on a narrow phone
 * it sits below the zoom floor; never above the ceiling. Null when there is no
 * room to fit.
 */
export function fitPdfViewportWidthToRoom(roomWidth) {
  const room = Number(roomWidth);
  if (!Number.isFinite(room)) return null;
  const width = Math.floor(room - 2 * PDF_PAGE_BORDER);
  if (width <= 0) return null;
  return Math.min(PDF_VIEWPORT_WIDTH_MAX, width);
}

/**
 * A zoom step from `current` to `next`, within the bounds, that never goes the
 * wrong way: zooming out from a compact fit below the floor keeps the width
 * instead of jumping up to the floor. From any width within the bounds it is
 * exactly `clampPdfViewportWidth(next)`.
 */
export function stepPdfViewportWidth(current, next) {
  const clamped = clampPdfViewportWidth(next);
  const from = Number(current);
  return Number(next) < from && clamped > from ? from : clamped;
}

/**
 * Ctrl/⌘ + wheel: map delta to next viewport width.
 * Positive deltaY (scroll down) → shrink preview (like browser zoom out).
 */
export function adjustPdfViewportWidth(current, deltaY, deltaMode = DELTA_PIXEL) {
  let factor = -0.65;
  if (deltaMode === DELTA_LINE) factor *= 14;
  if (deltaMode === DELTA_PAGE) factor *= 100;
  return stepPdfViewportWidth(current, current + Number(deltaY) * factor);
}

export function zoomPercentLabel(width, base = PDF_VIEWPORT_WIDTH_DEFAULT) {
  const b = base || PDF_VIEWPORT_WIDTH_DEFAULT;
  const n = Number(width);
  // A compact fit below the zoom floor (a narrow phone) is labelled as it is.
  const shown = n > 0 && n < PDF_VIEWPORT_WIDTH_MIN ? n : clampPdfViewportWidth(n);
  return Math.round((shown / b) * 100);
}

// ---------------------------------------------------------------------------
// Signer-side zoom (SigningRoom document-first view).
//
// Zoom is a *factor* relative to fit-width (1 = page fits the scroller). The
// committed zoom re-renders the PDF at `fitWidth * zoom`, so field overlays —
// which are percent-positioned children of the page container — stay anchored
// with no hit-testing math. These pure helpers carry the gesture math so the
// touch handlers stay thin and the coordinate behavior is unit-testable.
// ---------------------------------------------------------------------------

export const SIGNER_ZOOM_MIN = 1;
export const SIGNER_ZOOM_MAX = 4;
export const SIGNER_ZOOM_STEP = 0.5;

export function clampSignerZoom(zoom, min = SIGNER_ZOOM_MIN, max = SIGNER_ZOOM_MAX) {
  const n = Number(zoom);
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

/** Distance between two touch points (gesture spread). */
export function touchDistance(a, b) {
  return Math.hypot((b?.clientX ?? 0) - (a?.clientX ?? 0), (b?.clientY ?? 0) - (a?.clientY ?? 0));
}

/** Midpoint of two touch points in client coordinates. */
export function touchMidpoint(a, b) {
  return {
    x: ((a?.clientX ?? 0) + (b?.clientX ?? 0)) / 2,
    y: ((a?.clientY ?? 0) + (b?.clientY ?? 0)) / 2,
  };
}

/** New zoom factor for a pinch: spread ratio applied to the zoom at gesture start. */
export function computePinchZoom({ startZoom, startDistance, currentDistance, min, max }) {
  if (!startDistance || startDistance <= 0) return clampSignerZoom(startZoom, min, max);
  return clampSignerZoom(startZoom * (currentDistance / startDistance), min, max);
}

/**
 * Scroll offsets that keep the document point under the gesture midpoint
 * stationary when content is re-rendered from oldZoom to newZoom.
 *
 * The page stack sits at an offset in the scrollable area (gutter, plus the
 * centring margin while it is narrower than the view) that does NOT scale
 * with zoom: contentOffsetX/Y before the zoom, newContentOffsetX/Y after it
 * (the same unless given; a centred stack moves to the gutter once it grows
 * wider than the view). The document point under the start midpoint is
 * (scroll + mid - offset) in page-stack px; after scaling by
 * f = newZoom / oldZoom it sits at f× that coordinate, plus the new offset,
 * and we want it under the *end* midpoint (fingers may have panned while
 * pinching). Offsets are clamped at 0; the browser clamps the max side.
 */
export function computeZoomScrollOffsets({
  scrollLeft,
  scrollTop,
  startMidX,
  startMidY,
  endMidX = startMidX,
  endMidY = startMidY,
  oldZoom,
  newZoom,
  contentOffsetX = 0,
  contentOffsetY = 0,
  newContentOffsetX = contentOffsetX,
  newContentOffsetY = contentOffsetY,
}) {
  const f = (Number(newZoom) || 1) / (Number(oldZoom) || 1);
  return {
    scrollLeft: Math.max(0, (scrollLeft + startMidX - contentOffsetX) * f + newContentOffsetX - endMidX),
    scrollTop: Math.max(0, (scrollTop + startMidY - contentOffsetY) * f + newContentOffsetY - endMidY),
  };
}
