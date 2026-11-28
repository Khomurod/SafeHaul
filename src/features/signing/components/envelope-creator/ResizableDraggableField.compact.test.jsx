// The placed-field overlay in the compact (phone) editor: a label shows whole
// or not at all, and a box too small for its glyph shows its tone alone. The
// desktop chip is pinned unchanged beside it.
//
// jsdom has no layout, so text and input widths are stated through a
// `getBoundingClientRect` stand-in: the hidden measuring copy of the label is
// 8px a character, the label input `inputWidth` px. All fixtures are artificial.
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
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

beforeEach(() => {
    resetHarness();
    inputWidth = 120;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function rect() {
        let width = 0;
        if (this.dataset?.labelMeasure) width = this.textContent.length * 8;
        else if (this.classList.contains('label-input')) width = inputWidth;
        return { x: 0, y: 0, left: 0, top: 0, width, height: 16, right: width, bottom: 16, toJSON: () => ({}) };
    });
});

afterEach(() => {
    vi.restoreAllMocks();
});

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
