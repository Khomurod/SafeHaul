import { describe, expect, it } from 'vitest';
import {
    COMFORTABLE_FIELD_PX,
    comfortableFieldZoom,
    computeHorizontalAdjustment,
    computeScrollAdjustment,
    fieldCentreAfterZoom,
} from './fieldViewport';
import { SIGNER_ZOOM_MAX } from './envelopePdfZoom';

describe('computeScrollAdjustment', () => {
    const viewport = { viewportTop: 0, viewportHeight: 600, headerOffset: 60 };

    it('returns 0 when the field is already in the comfort band', () => {
        expect(computeScrollAdjustment({ fieldTop: 100, fieldBottom: 140, ...viewport })).toBe(0);
    });

    it('scrolls down when the field would sit under the keyboard', () => {
        // Comfort bottom = 55% of 600 = 330; a field ending at 500 must move up 170px.
        const delta = computeScrollAdjustment({ fieldTop: 460, fieldBottom: 500, ...viewport });
        expect(delta).toBe(170);
    });

    it('scrolls up (negative) when the field is hidden behind the sticky header', () => {
        const delta = computeScrollAdjustment({ fieldTop: 20, fieldBottom: 50, ...viewport });
        expect(delta).toBe(-40);
    });

    it('respects visualViewport offsetTop (iOS keyboard pushes viewport down)', () => {
        // Keyboard open: visual viewport is 300px tall starting at offsetTop 0.
        const delta = computeScrollAdjustment({
            fieldTop: 280,
            fieldBottom: 310,
            viewportTop: 0,
            viewportHeight: 300,
            headerOffset: 0,
        });
        // Comfort bottom = 165 → field bottom 310 must scroll down by 145.
        expect(delta).toBe(145);
    });

    it('is a no-op for degenerate viewport heights', () => {
        expect(computeScrollAdjustment({ fieldTop: 0, fieldBottom: 10, viewportHeight: 0 })).toBe(0);
        expect(computeScrollAdjustment({ fieldTop: 0, fieldBottom: 10, viewportHeight: NaN })).toBe(0);
    });
});

describe('computeHorizontalAdjustment', () => {
    const view = { viewLeft: 0, viewRight: 390, margin: 12 };

    it('returns 0 when the field is already inside the margins', () => {
        expect(computeHorizontalAdjustment({ fieldLeft: 20, fieldRight: 300, ...view })).toBe(0);
    });

    it('scrolls left (negative) when the field starts off the left edge', () => {
        expect(computeHorizontalAdjustment({ fieldLeft: -40, fieldRight: 200, ...view })).toBe(-52);
    });

    it('scrolls right when the field runs off the right edge', () => {
        expect(computeHorizontalAdjustment({ fieldLeft: 200, fieldRight: 420, ...view })).toBe(42);
    });

    it('aligns a field wider than the view on its left edge', () => {
        expect(computeHorizontalAdjustment({ fieldLeft: 30, fieldRight: 500, ...view })).toBe(18);
    });

    it('is a no-op without measurements', () => {
        expect(computeHorizontalAdjustment({ fieldLeft: NaN, fieldRight: 10, viewLeft: 0, viewRight: 390 })).toBe(0);
    });
});

// Measured on a phone at fit-width (390px wide): the agreement's name field is
// 158.9 x 10.4 px and its start date 79 x 10.4 px.
describe('comfortableFieldZoom', () => {
    it('zooms a short field to about 28px tall', () => {
        const zoom = comfortableFieldZoom({ zoom: 1, fieldWidth: 79, fieldHeight: 10.4, viewWidth: 390 });
        expect(zoom).toBeCloseTo(COMFORTABLE_FIELD_PX / 10.4, 5);
        expect(10.4 * zoom).toBeCloseTo(28, 5);
    });

    it('never makes a field wider than the view less a margin each side', () => {
        const zoom = comfortableFieldZoom({ zoom: 1, fieldWidth: 158.9, fieldHeight: 10.4, viewWidth: 390 });
        expect(158.9 * zoom).toBeCloseTo(390 - 24, 5);
        expect(zoom).toBeLessThan(COMFORTABLE_FIELD_PX / 10.4);
    });

    it('never zooms out to reach a comfortable size', () => {
        expect(comfortableFieldZoom({ zoom: 2, fieldWidth: 500, fieldHeight: 30, viewWidth: 390 })).toBe(2);
        expect(comfortableFieldZoom({ zoom: 1.5, fieldWidth: 100, fieldHeight: 40, viewWidth: 390 })).toBe(1.5);
    });

    it('stays within the room\'s zoom range', () => {
        expect(comfortableFieldZoom({ zoom: 1, fieldWidth: 20, fieldHeight: 3, viewWidth: 390 })).toBe(SIGNER_ZOOM_MAX);
    });

    it('leaves the zoom alone for a field with no size', () => {
        expect(comfortableFieldZoom({ zoom: 1.5, fieldWidth: 0, fieldHeight: 0, viewWidth: 390 })).toBe(1.5);
    });
});

describe('fieldCentreAfterZoom', () => {
    const view = { viewWidth: 390, viewHeight: 700, margin: 12 };

    it('keeps the centre where the grown field still fits around it', () => {
        expect(fieldCentreAfterZoom({ left: 160, top: 300, width: 40, height: 10, scale: 2, ...view })).toEqual({ x: 180, y: 305 });
    });

    it('moves a field near an edge in, so it stays wholly on screen', () => {
        // 158.9px wide at the centre-right of the page, grown 2.3x to 365.5px.
        const { x } = fieldCentreAfterZoom({ left: 128, top: 300, width: 158.9, height: 10.4, scale: 2.3, ...view });
        const grown = 158.9 * 2.3;
        expect(x - grown / 2).toBeGreaterThanOrEqual(12);
        expect(x + grown / 2).toBeLessThanOrEqual(390 - 12 + 1e-9);
    });

    it('puts a field too large for the view at the margin', () => {
        expect(fieldCentreAfterZoom({ left: 50, top: 300, width: 200, height: 10, scale: 3, ...view }).x).toBe(12 + 300);
    });
});
