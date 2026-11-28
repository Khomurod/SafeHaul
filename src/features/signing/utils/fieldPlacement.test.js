// Where the compact editor puts a new field. Page percentages throughout; all
// fields are artificial.
import { describe, expect, it } from 'vitest';
import {
    PLACEMENT_GAP_PCT,
    mostVisiblePage,
    placeNewField,
    visiblePageRegion,
} from './fieldPlacement';

const box = (x, y, width, height) => ({ x, y, width, height });

const overlaps = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width
    && a.y < b.y + b.height && b.y < a.y + a.height;

const inside = (field, region) => field.x >= region.left - 1e-9
    && field.x + field.width <= region.right + 1e-9
    && field.y >= region.top - 1e-9
    && field.y + field.height <= region.bottom + 1e-9;

const onPage = (field) => inside(field, { left: 0, top: 0, right: 100, bottom: 100 });

/** Adds fields one after another, as the editor does, and returns them all. */
function addInTurn(sizes, region) {
    const placed = [];
    for (const [width, height] of sizes) {
        const { x, y } = placeNewField({ width, height, region, others: placed });
        placed.push({ x, y, width, height });
    }
    return placed;
}

describe('mostVisiblePage', () => {
    const frame = { left: 0, top: 100, right: 400, bottom: 700 };
    const pageAt = (page, top, height) => ({ page, box: { left: 0, top, right: 400, bottom: top + height } });

    it('is the page with the most area on screen', () => {
        // Page 1 shows 100px of itself, page 2 shows 500px.
        expect(mostVisiblePage([pageAt(1, -800, 1000), pageAt(2, 200, 1000)], frame)).toBe(2);
    });

    it('is null when no page is on screen, and ignores pages that are not rendered', () => {
        expect(mostVisiblePage([pageAt(1, 800, 400), { page: 2, box: null }], frame)).toBeNull();
        expect(mostVisiblePage([], frame)).toBeNull();
        expect(mostVisiblePage([pageAt(1, 0, 400)], null)).toBeNull();
    });

    it('keeps the earlier page on a tie', () => {
        expect(mostVisiblePage([pageAt(1, 0, 400), pageAt(2, 400, 400)], frame)).toBe(1);
    });
});

describe('visiblePageRegion', () => {
    const page = { left: 100, top: 200, right: 500, bottom: 700 }; // 400 x 500

    it('is the whole page when the page is entirely on screen', () => {
        expect(visiblePageRegion(page, { left: 0, top: 0, right: 1000, bottom: 1000 }))
            .toEqual({ left: 0, top: 0, right: 100, bottom: 100 });
    });

    it('is the on-screen part of the page, in percent of the page', () => {
        // The frame shows x 200..400 and y 450..700 of the page.
        const region = visiblePageRegion(page, { left: 200, top: 450, right: 400, bottom: 900 });
        expect(region).toEqual({ left: 25, top: 50, right: 75, bottom: 100 });
    });

    it('is null when the page is off screen or has no size', () => {
        expect(visiblePageRegion(page, { left: 0, top: 800, right: 1000, bottom: 1200 })).toBeNull();
        expect(visiblePageRegion({ left: 0, top: 0, right: 0, bottom: 0 }, page)).toBeNull();
        expect(visiblePageRegion(null, page)).toBeNull();
    });
});

describe('placeNewField', () => {
    it('puts the first field near the centre of what is on screen', () => {
        const region = { left: 0, top: 40, right: 100, bottom: 80 };
        const { x, y } = placeNewField({ width: 30, height: 5, region, others: [] });
        expect(x).toBeCloseTo(35);
        expect(y).toBeCloseTo(57.5);
    });

    it('steps each new field clear of the ones already there, all on screen', () => {
        const region = { left: 0, top: 30, right: 100, bottom: 90 };
        // Text, Date Signed, Checkbox, Signature and Initial at their default sizes.
        const placed = addInTurn([[30, 5], [20, 5], [4, 3], [25, 5], [15, 4]], region);

        for (let a = 0; a < placed.length; a += 1) {
            expect(inside(placed[a], region)).toBe(true);
            for (let b = a + 1; b < placed.length; b += 1) {
                expect(overlaps(placed[a], placed[b])).toBe(false);
            }
        }
        // Stacked down from the centre, with the gap between them.
        expect(placed[1].y).toBeCloseTo(placed[0].y + 5 + PLACEMENT_GAP_PCT);
    });

    it('goes above the centre once the space below it is taken', () => {
        const region = { left: 0, top: 0, right: 100, bottom: 30 };
        const placed = addInTurn([[90, 5], [90, 5], [90, 5], [90, 5]], region);
        expect(placed.every((field) => inside(field, region))).toBe(true);
        // Two fit below the first; the third goes above it.
        expect(placed[1].y).toBeGreaterThan(placed[0].y);
        expect(placed[2].y).toBeLessThan(placed[0].y);
    });

    it('moves to the side, then elsewhere on the page, when the visible column is full', () => {
        const region = { left: 0, top: 0, right: 100, bottom: 12 };
        const wall = [box(0, 0, 100, 12)];
        const spot = { ...placeNewField({ width: 20, height: 5, region, others: wall }), width: 20, height: 5 };
        expect(overlaps(spot, wall[0])).toBe(false);
        expect(onPage(spot)).toBe(true);
    });

    it('steers round a field placed by hand, not only the ones it placed', () => {
        const region = { left: 0, top: 0, right: 100, bottom: 100 };
        const existing = [box(30, 45, 40, 10)];
        const spot = { ...placeNewField({ width: 30, height: 5, region, others: existing }), width: 30, height: 5 };
        expect(overlaps(spot, existing[0])).toBe(false);
    });

    it('keeps the field on the page even when the visible part is tiny or at an edge', () => {
        const spot = placeNewField({ width: 30, height: 8, region: { left: 95, top: 97, right: 100, bottom: 100 }, others: [] });
        expect(onPage({ ...spot, width: 30, height: 8 })).toBe(true);
    });

    it('uses the whole page when nothing says what is on screen', () => {
        const { x, y } = placeNewField({ width: 20, height: 4, region: null, others: [] });
        expect(x).toBeCloseTo(40);
        expect(y).toBeCloseTo(48);
    });

    it('still places the field, overlapping, when the page has no free spot', () => {
        const full = [box(0, 0, 100, 100)];
        const spot = { ...placeNewField({ width: 25, height: 5, region: null, others: full }), width: 25, height: 5 };
        expect(onPage(spot)).toBe(true);
    });
});

describe('placeNewField — beside the fields in the way', () => {
    // A strip of the page on screen: inset, it is x 2..98 and y 47..53.
    const strip = { left: 0, top: 45, right: 100, bottom: 55 };
    const place = (width, height, region, others) => ({ ...placeNewField({ width, height, region, others }), width, height });

    it('finds a clear spot on screen before it tries the rest of the page', () => {
        // The centre (x 35), left edge (x 2) and right edge (x 68) columns are all
        // blocked, and the page below the strip is free.
        const others = [box(0, 46, 6, 8), box(40, 46, 4, 8), box(90, 46, 4, 8)];
        const spot = place(30, 5, strip, others);
        expect(spot.x).toBeCloseTo(6 + PLACEMENT_GAP_PCT);
        expect(spot.y).toBeCloseTo(47.5);
        expect(inside(spot, strip)).toBe(true);
        others.forEach((other) => expect(overlaps(spot, other)).toBe(false));
    });

    it.each([
        ['what is on screen', strip],
        ['the whole page', null],
    ])('passes between fields the height of the page instead of overlapping the centre, in %s', (_, region) => {
        const others = [box(0, 0, 5, 100), box(40, 0, 20, 100), box(95, 0, 5, 100)];
        const spot = place(30, 5, region, others);
        expect(spot.x).toBeCloseTo(5 + PLACEMENT_GAP_PCT);
        expect(spot.y).toBeCloseTo(47.5);
        others.forEach((other) => expect(overlaps(spot, other)).toBe(false));
    });

    it('keeps every placement the centre and edge columns already find', () => {
        const at = (spot) => [spot.x, spot.y];
        const inTurn = (sizes, region) => addInTurn(sizes, region).map(at);
        const defaults = [[30, 5], [20, 5], [4, 3], [25, 5], [15, 4]];

        expect(inTurn(defaults, { left: 0, top: 30, right: 100, bottom: 90 }))
            .toEqual([[35, 57.5], [40, 63.5], [48, 69.5], [37.5, 73.5], [42.5, 79.5]]);
        expect(inTurn([...defaults, ...defaults], { left: 0, top: 20, right: 100, bottom: 50 }))
            .toEqual([[35, 32.5], [40, 38.5], [48, 44.5], [37.5, 26.5], [2, 33], [2, 38], [2, 27], [48, 22.5], [73, 32.5], [2, 44]]);
        expect(inTurn([[90, 5], [90, 5], [90, 5], [90, 5]], { left: 0, top: 0, right: 100, bottom: 30 }))
            .toEqual([[5, 12.5], [5, 18.5], [5, 6.5], [5, 24.5]]);
        // The edge columns still come before the columns beside a field.
        expect(at(place(20, 5, strip, [box(30, 40, 40, 20)]))).toEqual([2, 47.5]);
        expect(at(place(20, 5, strip, [box(0, 40, 70, 20)]))).toEqual([78, 47.5]);
        // Nothing on screen is free, so the rest of the page, as before.
        expect(at(place(20, 5, { left: 0, top: 0, right: 100, bottom: 12 }, [box(0, 0, 100, 12)]))).toEqual([40, 13]);
        expect(at(place(30, 5, { left: 0, top: 0, right: 100, bottom: 100 }, [box(30, 45, 40, 10)]))).toEqual([35, 56]);
        expect(at(place(30, 8, { left: 95, top: 97, right: 100, bottom: 100 }, []))).toEqual([70, 92]);
        expect(at(place(20, 4, null, []))).toEqual([40, 48]);
        expect(at(place(25, 5, null, [box(0, 0, 100, 100)]))).toEqual([37.5, 47.5]);
    });
});
