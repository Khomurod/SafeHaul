/**
 * Percentage-based overlay geometry for the public signing room.
 * Matches EnvelopeCreator / digitalSealing coordinate system (top-left origin).
 */
import { COMFORTABLE_FIELD_PX } from '@features/signing/utils/fieldViewport';

/** @typedef {import('react').CSSProperties} CSSProperties */
/** @typedef {{ width: number, height: number }} PageSize */
/** @typedef {{ left: number, top: number, width: number, height: number }} PixelBox */
/** @typedef {{ top: number, right: number, bottom: number, left: number }} TouchMargin */

/**
 * Normalize a field from Firestore/API to canonical xPosition/yPosition.
 * @param {Record<string, unknown>} field
 */
export function normalizeSignerField(field) {
    if (!field || typeof field !== 'object') return field;
    return {
        ...field,
        pageNumber: Number(field.pageNumber) || 1,
        xPosition: field.xPosition ?? field.x ?? 10,
        yPosition: field.yPosition ?? field.y ?? 10,
    };
}

/**
 * Width/height stored as page percentages when value < 100; legacy envelopes may use px.
 * @param {Record<string, unknown>} field
 */
export function isPercentFieldSize(field) {
    const w = Number(field?.width);
    if (!Number.isFinite(w)) return true;
    return w < 100;
}

/** @param {Record<string, any>} field */
function storedGeometry(field) {
    const isPercent = isPercentFieldSize(field);
    return {
        isPercent,
        x: Number(field.xPosition ?? field.x ?? 10),
        y: Number(field.yPosition ?? field.y ?? 10),
        width: Number(field.width ?? (isPercent ? 25 : 160)),
        height: Number(field.height ?? (isPercent ? 5 : 40)),
    };
}

/**
 * Absolute positioning box (% of PDF page container). No min-width/height — layout matches editor.
 *
 * No z-index, so a field is no stacking context of its own: its touch margin
 * and its visible box take their layers in the page's field layer (`isolate`),
 * where every field's box sits above every field's margin (`SignerFieldOverlay`).
 * @param {Record<string, unknown>} field
 * @returns {CSSProperties}
 */
export function getSignerFieldBoxStyle(field) {
    const { isPercent, x, y, width, height } = storedGeometry(field);
    return {
        left: `${x}%`,
        top: `${y}%`,
        width: `${width}${isPercent ? '%' : 'px'}`,
        height: `${height}${isPercent ? '%' : 'px'}`,
        position: 'absolute',
    };
}

/**
 * The field's box in CSS px on a page drawn `pageSize` px large; null while the
 * page has no size.
 * @param {Record<string, unknown>} field
 * @param {PageSize | null | undefined} pageSize
 * @returns {PixelBox | null}
 */
export function fieldBoxPx(field, pageSize) {
    if (!(pageSize?.width > 0) || !(pageSize?.height > 0)) return null;
    const { isPercent, x, y, width, height } = storedGeometry(field);
    return {
        left: (x / 100) * pageSize.width,
        top: (y / 100) * pageSize.height,
        width: isPercent ? (width / 100) * pageSize.width : width,
        height: isPercent ? (height / 100) * pageSize.height : height,
    };
}

/** A finger's target: WCAG 2.5.5's 44px. */
export const TOUCH_TARGET_PX = 44;

/**
 * How far past its box each field on one page answers a tap, in px.
 *
 * A field smaller than a finger reaches out to `target` px where there is
 * room; between two fields whose reaches would meet, each stops at the midline
 * of the gap between them, so a tap beside a field goes to the nearer field and
 * a margin never covers another field's box. Two fields apart on both axes (one
 * diagonally below the other) split only the wider of their two gaps, which is
 * enough to keep them apart. Fields whose boxes already overlap leave each
 * other alone (the boxes themselves always sit above every margin).
 * @param {Array<Record<string, any>>} fields  the fields of one page
 * @param {PageSize | null | undefined} pageSize
 * @returns {Record<string, TouchMargin>}
 */
export function fieldTouchMargins(fields, pageSize, target = TOUCH_TARGET_PX) {
    const reach = (size) => Math.max(0, (target - size) / 2);
    const boxes = fields
        .map((field) => ({ id: field.id, box: fieldBoxPx(field, pageSize) }))
        .filter((entry) => entry.box)
        .map(({ id, box }) => {
            const rx = reach(box.width);
            const ry = reach(box.height);
            return {
                id,
                left: box.left,
                top: box.top,
                right: box.left + box.width,
                bottom: box.top + box.height,
                rx,
                ry,
            };
        });
    const margins = {};
    for (const a of boxes) {
        const m = { top: a.ry, right: a.rx, bottom: a.ry, left: a.rx };
        for (const b of boxes) {
            if (b === a) continue;
            const reachesMeet = a.left - a.rx < b.right + b.rx && b.left - b.rx < a.right + a.rx
                && a.top - a.ry < b.bottom + b.ry && b.top - b.ry < a.bottom + a.ry;
            if (!reachesMeet) continue;
            // The gap between the boxes on each axis; negative where they overlap on it.
            const gapX = Math.max(b.left - a.right, a.left - b.right);
            const gapY = Math.max(b.top - a.bottom, a.top - b.bottom);
            if (gapX < 0 && gapY < 0) continue; // the boxes overlap
            // Split one axis, the same one from both sides: the one they are
            // apart on, or the wider gap when they are apart on both.
            if (gapY >= 0 && (gapX < 0 || gapY >= gapX)) {
                if (b.bottom <= a.top) m.top = Math.min(m.top, gapY / 2);
                else m.bottom = Math.min(m.bottom, gapY / 2);
            } else if (b.right <= a.left) {
                m.left = Math.min(m.left, gapX / 2);
            } else {
                m.right = Math.min(m.right, gapX / 2);
            }
        }
        margins[a.id] = m;
    }
    return margins;
}

/**
 * Text sized to its box, so it reads like print on the document at any zoom:
 * a share of the box's height, no wider than the box allows for `ems` of text
 * (when given), between `min` and `max` px. Null without a box.
 * @param {PixelBox | null} box
 */
export function fittedFontPx(box, { ratio, ems = 0, min, max }) {
    if (!box || !(box.height > 0)) return null;
    const byHeight = box.height * ratio;
    const byWidth = ems > 0 ? box.width / ems : Infinity;
    return Math.round(Math.min(max, Math.max(min, Math.min(byHeight, byWidth))) * 10) / 10;
}

/**
 * The three text treatments of a signer field: a typed or prefilled value, the
 * Sign / Initial label with its glyph, the company signature's placeholder.
 * `ems` is about the label's width in ems, glyph and padding included. A value
 * stops at 16px, the size it types at (`fieldTextSize`).
 */
export const FIELD_TEXT = Object.freeze({
    value: Object.freeze({ ratio: 0.62, min: 6, max: 16 }),
    sign: Object.freeze({ ratio: 0.42, ems: 4.4, min: 6, max: 13 }),
    initial: Object.freeze({ ratio: 0.42, ems: 5.8, min: 6, max: 13 }),
    companyPlaceholder: Object.freeze({ ratio: 0.3, ems: 9.6, min: 6, max: 12 }),
});

/** About how wide a character of field text is, in ems: generous for Inter in mixed case (0.4-0.6). */
const CHAR_EMS = 0.6;
/** A text or date field's padding and border, side to side, in px (`px-1` and a 1px border). */
const LINE_INSET_PX = 10;

/**
 * The size of an empty text or date field's label at rest: sized to the box's
 * height like a value, and no wider than the box allows (`CHAR_EMS` a
 * character), down to the smallest size. A label still too wide there ends in
 * an ellipsis (the field's `text-ellipsis` / `truncate`), never cut mid-word.
 * Null without a box.
 * @param {PixelBox | null} box
 * @param {string} text
 */
export function fittedLinePx(box, text) {
    if (!box) return null;
    const ems = String(text ?? '').length * CHAR_EMS;
    const room = { width: Math.max(0, box.width - LINE_INSET_PX), height: box.height };
    return fittedFontPx(room, { ...FIELD_TEXT.value, ems });
}

/**
 * A text or date input that has the focus: the phone input size
 * (`text-ds-control-mobile`, 16px: iOS Safari zooms the page for less), in a
 * box at least `COMFORTABLE_FIELD_PX` tall so the typed line shows whole. The
 * focus zoom brings most fields to that height; one it cannot (a line wider
 * than about half the page, which may not grow wider than the screen) stands
 * taller than its box while it has the focus, centred on it, above its
 * neighbours (`SignerFieldOverlay`). No field moves; on blur it fits its box again.
 */
const TYPING = Object.freeze({
    className: 'text-ds-control-mobile relative top-1/2 -translate-y-1/2',
    style: Object.freeze({ minHeight: `${COMFORTABLE_FIELD_PX}px` }),
});

/**
 * The size of a field's text: `fittedPx` at rest; while a text or date input
 * has the focus, `TYPING`, whose 16px a fitted value never exceeds. Without a
 * fitted size (no page size known), the smallest interface step.
 * @param {number | null} fittedPx
 * @returns {{ className: string, style: CSSProperties | undefined }}
 */
export function fieldTextSize(fittedPx, { focused = false } = {}) {
    if (focused) return { className: TYPING.className, style: { ...TYPING.style } };
    if (fittedPx) return { className: '', style: { fontSize: `${fittedPx}px` } };
    return { className: 'text-ds-xs', style: undefined };
}

/** What an empty field shows: its own label, else a plain word for its type. */
export function signerFieldPlaceholder(field) {
    const label = typeof field?.label === 'string' ? field.label.trim() : '';
    if (label) return label;
    return field?.type === 'date' ? 'Date' : 'Text';
}

/** A stored `YYYY-MM-DD` date shown the US way (MM/DD/YYYY); any other value as it is. */
export function formatSignerDate(value) {
    const text = String(value ?? '');
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
    return match ? `${match[2]}/${match[3]}/${match[1]}` : text;
}
