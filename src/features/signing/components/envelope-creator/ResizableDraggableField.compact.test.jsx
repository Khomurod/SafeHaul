// The placed-field overlay in the compact (phone) editor: a label shows whole
// or not at all, and a box too small for its glyph shows its tone alone. The
// desktop chip is pinned unchanged beside it.
//
// jsdom has no layout, so text and input widths are stated through a
// `getBoundingClientRect` stand-in: the hidden measuring copy of the label is
// `charWidth` px a character (8 unless a test changes the type), the label
// input `inputWidth` px. The copy's characters are counted as a browser lays
// them out: every space under `whitespace-pre`, as the input shows them, and
// each run of spaces as one under any other setting. jsdom has neither
// ResizeObserver nor `document.fonts`; the tests that need them install
// stand-ins. All fixtures are artificial.
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-draggable', async () => (await import('./ResizableDraggableField.support')).reactDraggableMock());

import { ResizableDraggableField } from './ResizableDraggableField';
import {
    PAGE_HEIGHT,
    PAGE_WIDTH,
    handlers,
    icon,
    makeField,
    makeRenderField,
    resetHarness,
} from './ResizableDraggableField.support';

const renderField = makeRenderField(ResizableDraggableField);

/** A compact field element, for the tests that re-render it. */
const compactField = (overrides = {}) => (
    <ResizableDraggableField
        field={makeField(overrides)}
        pageNum={1}
        pageWidth={PAGE_WIDTH}
        pageHeight={PAGE_HEIGHT}
        getIcon={icon}
        isSelected={false}
        {...handlers}
        compact
    />
);

const DESKTOP_LABEL_CLASSES = 'label-input w-full cursor-text truncate border-none bg-transparent p-0 text-ds-xs font-bold uppercase text-ds-content focus:ring-0';

let inputWidth;
let charWidth;

/** The measuring copy's text as a browser lays it out on one line. */
const laidOutText = (element) => (element.classList.contains('whitespace-pre')
    ? element.textContent
    : element.textContent.replace(/\s+/g, ' ').trim());

beforeEach(() => {
    resetHarness();
    inputWidth = 120;
    charWidth = 8;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function rect() {
        let width = 0;
        if (this.dataset?.labelMeasure) width = laidOutText(this).length * charWidth;
        else if (this.classList.contains('label-input')) width = inputWidth;
        return { x: 0, y: 0, left: 0, top: 0, width, height: 16, right: width, bottom: 16, toJSON: () => ({}) };
    });
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    delete document.fonts;
});

/** A ResizeObserver stand-in: `resizeAll()` reports a size change on every observed element. */
function installResizeObserver() {
    const observers = new Set();
    class FakeResizeObserver {
        constructor(callback) {
            this.callback = callback;
            this.targets = new Set();
        }

        observe(target) {
            this.targets.add(target);
            observers.add(this);
        }

        disconnect() {
            this.targets.clear();
            observers.delete(this);
        }
    }
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    return {
        resizeAll: () => act(() => {
            [...observers].forEach((observer) => observer.callback([...observer.targets].map((target) => ({ target }))));
        }),
        count: () => observers.size,
    };
}

const labelInput = (container) => container.querySelector('.label-input');

describe('ResizableDraggableField — compact label', () => {
    it('shows a label that fits its box in full', () => {
        // "Full Name" is 72px against 120px.
        const { container } = renderField({}, { compact: true });
        expect(labelInput(container).className).not.toContain('invisible');
        expect(screen.getByTestId('icon-text')).toBeInTheDocument();
    });

    it('shows the glyph alone, never a cut word, when the label does not fit', () => {
        inputWidth = 40;
        const { container } = renderField({ type: 'signature', label: 'Signature' }, { compact: true });
        expect(labelInput(container).className).toContain('invisible');
        expect(screen.getByTestId('icon-signature')).toBeInTheDocument();
        // The full name is still announced, and Properties still edits it.
        expect(container.querySelector('[data-draggable]'))
            .toHaveAccessibleName('Signature, signature field on page 1');
    });

    it('measures every space the label shows, not a run of them as one', () => {
        // "A", thirty spaces and "B" is 32 characters (256px) in the input,
        // against 120px; collapsed to "A B" it would measure 24px and show cut.
        const { container } = renderField({ label: `A${' '.repeat(30)}B` }, { compact: true });
        expect(labelInput(container).className).toContain('invisible');
        expect(screen.getByTestId('icon-text')).toBeInTheDocument();
    });

    it('measures again when the box grows or shrinks', () => {
        inputWidth = 40;
        const { container, rerender } = render(compactField());
        expect(labelInput(container).className).toContain('invisible');

        inputWidth = 120;
        rerender(compactField({ width: 40 }));
        expect(labelInput(container).className).not.toContain('invisible');
    });

    it('never hides a label while it is being typed, and checks it again after', () => {
        const { container, rerender } = render(compactField());
        fireEvent.focus(labelInput(container));

        inputWidth = 40;
        rerender(compactField({ label: 'Full Name As Written' }));
        expect(labelInput(container).className).not.toContain('invisible');

        fireEvent.blur(labelInput(container));
        expect(labelInput(container).className).toContain('invisible');
    });

    it('measures again when the typeface arrives after the label was measured', () => {
        // Measured in the fallback font: "Full Name" is 72px against 60px, so it is hidden.
        const resize = installResizeObserver();
        inputWidth = 60;
        const { container } = render(compactField());
        expect(labelInput(container).className).toContain('invisible');

        // Inter is narrower: 54px now fits, and the measuring copy changes size.
        charWidth = 6;
        resize.resizeAll();
        expect(labelInput(container).className).not.toContain('invisible');

        // And a wider face cuts it again.
        charWidth = 8;
        resize.resizeAll();
        expect(labelInput(container).className).toContain('invisible');
    });

    it('measures again when fonts finish loading, without a ResizeObserver', () => {
        document.fonts = new EventTarget();
        inputWidth = 60;
        const { container } = render(compactField());
        expect(labelInput(container).className).toContain('invisible');

        charWidth = 6;
        act(() => { document.fonts.dispatchEvent(new Event('loadingdone')); });
        expect(labelInput(container).className).not.toContain('invisible');
    });

    it('stops watching when the label goes away or is being typed', () => {
        const resize = installResizeObserver();
        const { container, rerender, unmount } = render(compactField());
        expect(resize.count()).toBe(1);

        act(() => { labelInput(container).focus(); });
        expect(resize.count()).toBe(0);
        act(() => { labelInput(container).blur(); });
        expect(resize.count()).toBe(1);

        rerender(compactField({ width: 4 }));
        expect(resize.count()).toBe(0);
        unmount();
        expect(resize.count()).toBe(0);
    });

    it('forgets a label being typed when the input goes away while focused', () => {
        const { container, rerender } = render(compactField());
        act(() => { labelInput(container).focus(); });

        // The box shrinks under the label input while it has focus: 4% of 800px is too
        // narrow for an input, so it unmounts and never blurs.
        rerender(compactField({ width: 4 }));
        expect(labelInput(container)).toBeNull();

        inputWidth = 40;
        rerender(compactField({ label: 'Full Name As Written' }));
        expect(labelInput(container).className).toContain('invisible');
    });

    it('follows the focus across the breakpoint', () => {
        const atWidth = (isCompact, overrides = {}) => (
            <ResizableDraggableField
                field={makeField(overrides)}
                pageNum={1}
                pageWidth={PAGE_WIDTH}
                pageHeight={PAGE_HEIGHT}
                getIcon={icon}
                isSelected={false}
                {...handlers}
                compact={isCompact}
            />
        );
        const { container, rerender } = render(atWidth(true));
        act(() => { labelInput(container).focus(); });

        // The window widens to the desktop layout and the label loses focus there.
        rerender(atWidth(false));
        act(() => { labelInput(container).blur(); });

        inputWidth = 40;
        rerender(atWidth(true, { label: 'Full Name As Written' }));
        expect(labelInput(container).className).toContain('invisible');
    });

    it('shows the tone alone in a box too small for the glyph', () => {
        // 2% of 800px = 16px wide; the glyph needs 22.
        const { container } = renderField({ type: 'checkbox', label: 'Checkbox', width: 2, height: 2 }, { compact: true });
        expect(screen.queryByTestId('icon-checkbox')).toBeNull();
        expect(labelInput(container)).toBeNull();
        expect(container.querySelector('[data-field-fill]')).not.toBeNull();
        expect(container.querySelector('[data-draggable]'))
            .toHaveAccessibleName('Checkbox, checkbox field on page 1');
    });
});

describe('ResizableDraggableField — desktop label, unchanged', () => {
    it('keeps the label input and its classes exactly, whatever it measures', () => {
        inputWidth = 10;
        const { container } = renderField({ label: 'A Label Far Too Long For Its Box' });
        expect(labelInput(container).className).toBe(DESKTOP_LABEL_CLASSES);
        expect(container.querySelector('[data-label-measure]')).toBeNull();
    });

    it('keeps the glyph in a small box', () => {
        renderField({ type: 'checkbox', label: 'Checkbox', width: 2, height: 2 });
        expect(screen.getByTestId('icon-checkbox')).toBeInTheDocument();
    });
});
