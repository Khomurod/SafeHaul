/**
 * Where the compact (phone and tablet) editor puts a field the user adds.
 *
 * The desktop editor does not use this: it keeps placing every new field at
 * 10%, 10% of the visible page. On a small screen that spot is usually off
 * screen or under the previous field, so the compact editor puts the field in
 * the part of the page the user is looking at, clear of the fields already
 * there.
 *
 * Coordinates are the editor's page percentages, as in `fieldGeometry.js`:
 * `x`, `y`, `width`, `height` in 0–100 from the page's top-left corner. Only a
 * new field's position is decided here; its size and everything stored about
 * it are unchanged.
 */

/** Space kept between a new field and the fields around it. */
export const PLACEMENT_GAP_PCT = 1;

/** Breathing room kept inside the edge of what is on screen. */
export const PLACEMENT_INSET_PCT = 2;

const FULL_PAGE = Object.freeze({ left: 0, top: 0, right: 100, bottom: 100 });
const EPSILON = 1e-6;

const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

/**
 * The part of a page that is on screen, in percent of that page.
 *
 * Both boxes are client rectangles as `{ left, top, right, bottom }`: the
 * page's content box (where the field layer sits) and the visible frame (the
 * scrolling canvas, already cut to the window). Null when no part of the page
 * is on screen, or a box has no size.
 */
export function visiblePageRegion(pageBox, frameBox) {
    if (!pageBox || !frameBox) return null;
    const pageWidth = pageBox.right - pageBox.left;
    const pageHeight = pageBox.bottom - pageBox.top;
    if (!(pageWidth > 0) || !(pageHeight > 0)) return null;

    const left = Math.max(pageBox.left, frameBox.left);
    const right = Math.min(pageBox.right, frameBox.right);
    const top = Math.max(pageBox.top, frameBox.top);
    const bottom = Math.min(pageBox.bottom, frameBox.bottom);
    if (right <= left || bottom <= top) return null;

    return {
        left: clamp(((left - pageBox.left) / pageWidth) * 100, 0, 100),
        right: clamp(((right - pageBox.left) / pageWidth) * 100, 0, 100),
        top: clamp(((top - pageBox.top) / pageHeight) * 100, 0, 100),
        bottom: clamp(((bottom - pageBox.top) / pageHeight) * 100, 0, 100),
    };
}

/**
 * The page with the most of its area on screen, from `pages` given as
 * `{ page, box }` (each page's content box, as for `visiblePageRegion`), or
 * null when none of them is on screen. Ties go to the earlier page.
 */
export function mostVisiblePage(pages, frameBox) {
    if (!frameBox) return null;
    let best = null;
    let bestArea = 0;
    for (const { page, box } of pages || []) {
        if (!box) continue;
        const width = Math.min(box.right, frameBox.right) - Math.max(box.left, frameBox.left);
        const height = Math.min(box.bottom, frameBox.bottom) - Math.max(box.top, frameBox.top);
        const area = width > 0 && height > 0 ? width * height : 0;
        if (area > bestArea) {
            best = page;
            bestArea = area;
        }
    }
    return best;
}

/** Keep a span of `size` inside [from, to] where it fits, and on the page always. */
function placeSpan(value, size, from, to) {
    if (to - from >= size) return clamp(value, from, to - size);
    return clamp(value, 0, Math.max(0, 100 - size));
}

/** The visible region pulled in from its edges, where it is big enough for that. */
function insetRegion(region, width, height) {
    const inset = PLACEMENT_INSET_PCT;
    const fitsX = region.right - region.left - 2 * inset >= width;
    const fitsY = region.bottom - region.top - 2 * inset >= height;
    return {
        left: fitsX ? region.left + inset : region.left,
        right: fitsX ? region.right - inset : region.right,
        top: fitsY ? region.top + inset : region.top,
        bottom: fitsY ? region.bottom - inset : region.bottom,
    };
}

function overlaps(a, b) {
    const gap = PLACEMENT_GAP_PCT;
    return a.x < b.x + b.width + gap - EPSILON
        && b.x < a.x + a.width + gap - EPSILON
        && a.y < b.y + b.height + gap - EPSILON
        && b.y < a.y + a.height + gap - EPSILON;
}

/**
 * The first free spot in one column: from `startY` downwards, jumping below
 * whatever field is in the way, then upwards from `startY` the same way. Each
 * jump clears one field for good, so neither scan can loop.
 */
function freeSpotInColumn(x, startY, width, height, area, others) {
    const fits = (y) => y >= area.top - EPSILON && y + height <= area.bottom + EPSILON;
    for (const direction of [1, -1]) {
        let y = startY;
        for (let step = 0; step <= others.length && fits(y); step += 1) {
            const candidate = { x, y, width, height };
            const blocker = others.find((other) => overlaps(candidate, other));
            if (!blocker) return { x, y };
            y = direction > 0
                ? blocker.y + blocker.height + PLACEMENT_GAP_PCT
                : blocker.y - height - PLACEMENT_GAP_PCT;
        }
    }
    return null;
}

/**
 * The position of a new `width` × `height` field.
 *
 * It starts centred in the visible `region` (the whole page when that is
 * unknown) and steps down, then up, past any field already there; failing
 * that, it tries the left and right edges, then the columns beside each
 * field, and only then the whole page the same way. It never leaves the page.
 * If every spot is taken it keeps the centre, overlapping, rather than
 * refusing to add the field.
 *
 * @param {{ width: number, height: number, region?: object|null, others?: object[] }} options
 *   `others` are the boxes to keep clear of on the same page: the fields
 *   already there, and the AI suggestions still awaiting review.
 * @returns {{ x: number, y: number }}
 */
export function placeNewField({ width, height, region = null, others = [] }) {
    const w = clamp(Number(width) || 0, 0, 100);
    const h = clamp(Number(height) || 0, 0, 100);
    const neighbours = (others || []).filter(Boolean).map((field) => ({
        x: Number(field.x) || 0,
        y: Number(field.y) || 0,
        width: Number(field.width) || 0,
        height: Number(field.height) || 0,
    }));

    const areas = region ? [insetRegion(region, w, h), FULL_PAGE] : [FULL_PAGE];
    const first = areas[0];
    const centre = {
        x: placeSpan((first.left + first.right - w) / 2, w, first.left, first.right),
        y: placeSpan((first.top + first.bottom - h) / 2, h, first.top, first.bottom),
    };

    for (const area of areas) {
        const startY = placeSpan(centre.y, h, area.top, area.bottom);
        const column = (x) => placeSpan(x, w, area.left, area.right);
        const columns = [
            column(centre.x),
            column(area.left),
            column(area.right - w),
            // Then the columns just clear of each field's sides, so a gap
            // between fields on screen is found before the rest of the page.
            ...neighbours.flatMap((other) => [
                column(other.x + other.width + PLACEMENT_GAP_PCT),
                column(other.x - w - PLACEMENT_GAP_PCT),
            ]),
        ].filter((x, index, all) => all.indexOf(x) === index);
        for (const x of columns) {
            const spot = freeSpotInColumn(x, startY, w, h, area, neighbours);
            if (spot) return spot;
        }
    }
    return centre;
}
