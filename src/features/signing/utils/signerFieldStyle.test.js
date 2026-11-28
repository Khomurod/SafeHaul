import { describe, it, expect } from 'vitest';
import {
    normalizeSignerField,
    getSignerFieldBoxStyle,
    isPercentFieldSize,
    fieldBoxPx,
    fieldTouchMargins,
    fittedFontPx,
    fittedLinePx,
    fieldTextSize,
    FIELD_TEXT,
    signerFieldPlaceholder,
    formatSignerDate,
    TOUCH_TARGET_PX,
} from './signerFieldStyle';
import { COMFORTABLE_FIELD_PX } from './fieldViewport';
import { buildE2EDocumentEnvelope } from '../hooks/e2eSigningDocument';

describe('signerFieldStyle', () => {
    it('normalizeSignerField maps legacy x/y to xPosition/yPosition', () => {
        const out = normalizeSignerField({
            id: 'a',
            x: 12,
            y: 34,
            pageNumber: '2',
        });
        expect(out.xPosition).toBe(12);
        expect(out.yPosition).toBe(34);
        expect(out.pageNumber).toBe(2);
    });

    it('getSignerFieldBoxStyle uses percent units when width < 100', () => {
        const style = getSignerFieldBoxStyle({
            xPosition: 5,
            yPosition: 10,
            width: 4,
            height: 3,
        });
        expect(style.left).toBe('5%');
        expect(style.top).toBe('10%');
        expect(style.width).toBe('4%');
        expect(style.height).toBe('3%');
        expect(style.minWidth).toBeUndefined();
        expect(style.minHeight).toBeUndefined();
    });

    it('isPercentFieldSize treats width >= 100 as legacy pixels', () => {
        expect(isPercentFieldSize({ width: 30 })).toBe(true);
        expect(isPercentFieldSize({ width: 160 })).toBe(false);
    });

    // A z-index would make each field its own stacking context, and a later
    // field's touch margin would cover an earlier neighbour's box.
    it('gives a field no stacking layer of its own', () => {
        expect(getSignerFieldBoxStyle({ xPosition: 5, yPosition: 10, width: 4, height: 3 }).zIndex).toBeUndefined();
    });
});

describe('fieldBoxPx', () => {
    it('measures a percent field on the page as drawn', () => {
        expect(fieldBoxPx({ xPosition: 10, yPosition: 50, width: 20, height: 2 }, { width: 400, height: 500 }))
            .toEqual({ left: 40, top: 250, width: 80, height: 10 });
    });

    it('keeps a legacy pixel size as it is', () => {
        expect(fieldBoxPx({ xPosition: 10, yPosition: 10, width: 160, height: 40 }, { width: 400, height: 500 }))
            .toEqual({ left: 40, top: 50, width: 160, height: 40 });
    });

    it('has no box before the page has a size', () => {
        expect(fieldBoxPx({ width: 20, height: 2 }, null)).toBeNull();
        expect(fieldBoxPx({ width: 20, height: 2 }, { width: 0, height: 0 })).toBeNull();
    });
});

describe('fieldTouchMargins', () => {
    const page = { width: 1000, height: 1000 };
    const at = (id, x, y, w, h) => ({ id, xPosition: x / 10, yPosition: y / 10, width: w / 10, height: h / 10 });

    it('reaches a lone small field out to a finger-sized target', () => {
        const margins = fieldTouchMargins([at('box', 100, 100, 8, 10)], page);
        expect(margins.box).toEqual({ top: 17, right: 18, bottom: 17, left: 18 });
    });

    it('gives a field as large as a finger no margin', () => {
        expect(fieldTouchMargins([at('sig', 100, 100, 200, 50)], page).sig).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
    });

    it('splits the gap between two stacked checkboxes at its midline', () => {
        const margins = fieldTouchMargins([at('first', 100, 100, 8, 8), at('second', 100, 114, 8, 8)], page);
        expect(margins.first.bottom).toBe(3);
        expect(margins.second.top).toBe(3);
        // The sides and the far edges keep their full reach.
        expect(margins.first.top).toBe(18);
        expect(margins.second.bottom).toBe(18);
        expect(margins.first.left).toBe(18);
    });

    it('splits the gap between two fields side by side', () => {
        const margins = fieldTouchMargins([at('left', 100, 100, 20, 10), at('right', 130, 100, 20, 10)], page);
        expect(margins.left.right).toBe(5);
        expect(margins.right.left).toBe(5);
        expect(margins.left.left).toBe(12);
    });

    it('leaves fields whose reaches never meet at full reach', () => {
        const margins = fieldTouchMargins([at('a', 100, 100, 8, 8), at('b', 400, 400, 8, 8)], page);
        expect(margins.a).toEqual({ top: 18, right: 18, bottom: 18, left: 18 });
    });

    it('has nothing to give before the page has a size', () => {
        expect(fieldTouchMargins([at('a', 100, 100, 8, 8)], null)).toEqual({});
    });

    // The reviewer's document, at the fit-width of three phones: no field's
    // margin reaches another field's box, and no two margins overlap.
    it.each([375, 390, 412])('never covers another field on a real form at %ipx', (screenWidth) => {
        const { fields } = buildE2EDocumentEnvelope();
        const width = screenWidth - 16;
        const size = { width, height: Math.round(width * 792 / 612) };
        const margins = fieldTouchMargins(fields, size);
        const rect = (field, m = { top: 0, right: 0, bottom: 0, left: 0 }) => {
            const b = fieldBoxPx(field, size);
            return { l: b.left - m.left, t: b.top - m.top, r: b.left + b.width + m.right, b: b.top + b.height + m.bottom };
        };
        const meet = (p, q) => p.l < q.r && q.l < p.r && p.t < q.b && q.t < p.b;
        for (const a of fields) {
            for (const b of fields) {
                if (a === b) continue;
                expect(meet(rect(a, margins[a.id]), rect(b)), `${a.id}'s margin over ${b.id}`).toBe(false);
                expect(meet(rect(a, margins[a.id]), rect(b, margins[b.id])), `${a.id} and ${b.id}'s margins`).toBe(false);
            }
        }
        // The checkboxes still reach a finger's width sideways.
        const ack = fieldBoxPx(fields.find((f) => f.id === 'ack1'), size);
        expect(ack.width + margins.ack1.left + margins.ack1.right).toBeCloseTo(TOUCH_TARGET_PX, 5);
    });
});

describe('field text sizing', () => {
    it('sizes a value to about 0.62 of its box', () => {
        expect(fittedFontPx({ width: 160, height: 10.4 }, FIELD_TEXT.value)).toBe(6.4);
        expect(fittedFontPx({ width: 160, height: 20 }, FIELD_TEXT.value)).toBe(12.4);
    });

    it('keeps a small minimum and stops at the typing size', () => {
        expect(fittedFontPx({ width: 160, height: 5 }, FIELD_TEXT.value)).toBe(6);
        expect(fittedFontPx({ width: 400, height: 60 }, FIELD_TEXT.value)).toBe(16);
    });

    it('fits a label into a narrow box by its width', () => {
        // 36px wide and 15px tall: the height would allow 6.3px, the width 6.2px.
        expect(fittedFontPx({ width: 36, height: 15 }, FIELD_TEXT.initial)).toBe(6.2);
        expect(fittedFontPx({ width: 200, height: 15 }, FIELD_TEXT.initial)).toBe(6.3);
    });

    it('has no size without a box', () => {
        expect(fittedFontPx(null, FIELD_TEXT.value)).toBeNull();
    });

    it('types at the phone input size while focused, and at the fitted size otherwise', () => {
        expect(fieldTextSize(6.4)).toEqual({ className: '', style: { fontSize: '6.4px' } });
        expect(fieldTextSize(6.4, { focused: true }).className).toContain('text-ds-control-mobile');
        expect(fieldTextSize(6.4, { focused: true }).style.fontSize).toBeUndefined();
        expect(fieldTextSize(null)).toEqual({ className: 'text-ds-xs', style: undefined });
        // A fitted value never outgrows the 16px it types at.
        expect(FIELD_TEXT.value.max).toBe(16);
    });

    it('lets a focused input stand taller than a short box, centred on it, to show its 16px line whole', () => {
        const typing = fieldTextSize(6.2, { focused: true });
        expect(typing.style).toEqual({ minHeight: `${COMFORTABLE_FIELD_PX}px` });
        // Centred on its box, whichever is taller: half the box down, half itself up.
        expect(typing.className.split(' ')).toEqual(expect.arrayContaining(['relative', 'top-1/2', '-translate-y-1/2']));
        // 16px text at its line height, inside a 1px border, fits the minimum.
        expect(COMFORTABLE_FIELD_PX - 2).toBeGreaterThanOrEqual(16 * 1.5);
        expect(fieldTextSize(6.2).style).not.toHaveProperty('minHeight');
    });
});

describe('a line of field text fitted to its box', () => {
    it('sizes a short line by the box\'s height, like a value', () => {
        expect(fittedLinePx({ width: 152, height: 10 }, 'Driver full legal name')).toBe(6.2);
        expect(fittedLinePx({ width: 152, height: 10 }, '')).toBe(6.2);
    });

    it('shrinks a long line to the box\'s width', () => {
        // 30 characters at 0.6em in 120px less 10px of padding and border: 6.1px,
        // where the height alone would allow 12.4px.
        expect(fittedLinePx({ width: 120, height: 20 }, 'Emergency contact phone number')).toBe(6.1);
        expect(fittedLinePx({ width: 300, height: 20 }, 'Emergency contact phone number')).toBe(12.4);
    });

    it('stops at the smallest size, where the field ends the line in an ellipsis', () => {
        // The 49px box the label gets on a 375px phone.
        expect(fittedLinePx({ width: 49, height: 10 }, 'Emergency contact phone number')).toBe(FIELD_TEXT.value.min);
    });

    it('has no size without a box', () => {
        expect(fittedLinePx(null, 'Start date')).toBeNull();
    });
});

describe('what a field shows', () => {
    it('uses the field label as its placeholder, else a plain word for its type', () => {
        expect(signerFieldPlaceholder({ type: 'text', label: '  Driver full legal name ' })).toBe('Driver full legal name');
        expect(signerFieldPlaceholder({ type: 'text', label: '' })).toBe('Text');
        expect(signerFieldPlaceholder({ type: 'date' })).toBe('Date');
    });

    it('shows a stored date the US way and leaves any other value as it is', () => {
        expect(formatSignerDate('2026-12-01')).toBe('12/01/2026');
        expect(formatSignerDate('October 12, 2026')).toBe('October 12, 2026');
        expect(formatSignerDate('')).toBe('');
        expect(formatSignerDate(undefined)).toBe('');
    });
});
