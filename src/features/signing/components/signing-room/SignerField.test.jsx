// Focused coverage for the signer-facing field overlays. The accessible naming is
// the point of this suite: these controls sit absolutely positioned over a PDF
// with no room for a visible label, and a signer must be able to tell which
// control they are operating on a legally binding document. All fixtures are
// artificial.
import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { SignerField } from './SignerField';

let handlers;

function makeField(overrides = {}) {
    return { id: 'f-1', type: 'text', label: 'Full Name', pageNumber: 1, x: 10, y: 10, width: 25, height: 5, ...overrides };
}

function renderField(fieldOverrides = {}, props = {}) {
    const field = makeField(fieldOverrides);
    return {
        field,
        ...render(
            <SignerField
                field={field}
                signed={false}
                fieldValues={props.fieldValues || {}}
                {...handlers}
                {...props}
            />,
        ),
    };
}

beforeEach(() => {
    handlers = {
        handleFieldChange: vi.fn(),
        handleFieldFocus: vi.fn(),
        handleEnterAdvance: vi.fn(() => vi.fn()),
        handleSignatureTap: vi.fn(),
    };
});

describe('SignerField — accessible naming (P1 from review on PR #112)', () => {
    it('distinguishes two identically labelled checkboxes by position', () => {
        const first = renderField({ id: 'c1', type: 'checkbox', label: 'Checkbox' }, { fieldPosition: 2, fieldTotal: 5 });
        expect(screen.getByRole('checkbox', { name: 'Checkbox, field 2 of 5 on page 1' })).toBeInTheDocument();
        first.unmount();

        renderField({ id: 'c2', type: 'checkbox', label: 'Checkbox' }, { fieldPosition: 4, fieldTotal: 5 });
        expect(screen.getByRole('checkbox', { name: 'Checkbox, field 4 of 5 on page 1' })).toBeInTheDocument();
    });

    it('falls back to the field type when the author supplied no label', () => {
        renderField({ type: 'checkbox', label: '' }, { fieldPosition: 1, fieldTotal: 3 });
        expect(screen.getByRole('checkbox', { name: 'checkbox field, field 1 of 3 on page 1' })).toBeInTheDocument();
    });

    it('names the date control with its position and page', () => {
        renderField({ type: 'date', label: 'Date Signed', pageNumber: 2 }, { fieldPosition: 3, fieldTotal: 3 });
        expect(screen.getByLabelText('Date Signed, field 3 of 3 on page 2')).toHaveAttribute('type', 'date');
    });

    it('names the text control with its position and page', () => {
        renderField({}, { fieldPosition: 1, fieldTotal: 2 });
        expect(screen.getByRole('textbox', { name: 'Full Name, field 1 of 2 on page 1' })).toBeInTheDocument();
    });

    it('still names a control when no position is supplied', () => {
        renderField({ type: 'checkbox', label: 'Consent' });
        expect(screen.getByRole('checkbox', { name: 'Consent, page 1' })).toBeInTheDocument();
    });

    it('trims a whitespace-only label rather than producing a blank name', () => {
        renderField({ type: 'checkbox', label: '   ' }, { fieldPosition: 1, fieldTotal: 1 });
        expect(screen.getByRole('checkbox', { name: 'checkbox field, field 1 of 1 on page 1' })).toBeInTheDocument();
    });
});

describe('SignerField — frozen behaviour', () => {
    it('renders nothing once the document is signed', () => {
        const { container } = render(
            <SignerField field={makeField()} signed fieldValues={{}} {...handlers} />,
        );
        expect(container).toBeEmptyDOMElement();
    });

    it('reports text edits by field id', () => {
        renderField({}, { fieldPosition: 1, fieldTotal: 1 });
        fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Pat Example' } });
        expect(handlers.handleFieldChange).toHaveBeenCalledWith('f-1', 'Pat Example');
    });

    it('reports checkbox state as a boolean', () => {
        renderField({ type: 'checkbox' }, { fieldPosition: 1, fieldTotal: 1 });
        fireEvent.click(screen.getByRole('checkbox'));
        expect(handlers.handleFieldChange).toHaveBeenCalledWith('f-1', true);
    });

    it('keeps the data-signer-input hook the E2E specs drive', () => {
        const { container } = renderField({}, { fieldPosition: 1, fieldTotal: 1 });
        expect(container.querySelector('[data-signer-input="f-1"]')).not.toBeNull();
    });

    it('renders a locked field as static text with no control', () => {
        renderField({ readOnly: true, prefillPolicy: 'locked', defaultValue: 'Cedar Line Carriers' });
        expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
        expect(screen.getByText('Cedar Line Carriers')).toBeInTheDocument();
    });

    it('shows a locked date the way it shows an editable one, MM/DD/YYYY', () => {
        const { container } = renderField({ readOnly: true, prefillPolicy: 'locked', defaultValue: '2026-01-01', type: 'date' });
        expect(container.querySelector('input')).toBeNull();
        expect(screen.getByText('01/01/2026')).toBeInTheDocument();
        expect(screen.queryByText('2026-01-01')).not.toBeInTheDocument();
    });

    it('leaves a locked text value that looks like a date as it is', () => {
        renderField({ readOnly: true, prefillPolicy: 'locked', defaultValue: '2026-01-01' });
        expect(screen.getByText('2026-01-01')).toBeInTheDocument();
    });

    it('shows the stamped signing date as text, even on a date field saved unlocked', () => {
        renderField({
            type: 'date',
            label: 'Date signed',
            bindingKey: 'current_date',
            prefillPolicy: 'editable',
            readOnly: false,
            defaultValue: 'October 12, 2026',
        });
        expect(screen.getByText('October 12, 2026')).toBeInTheDocument();
        expect(document.querySelector('input[type="date"]')).toBeNull();
    });

    it('opens the signature sheet from the signature placeholder', () => {
        renderField({ type: 'signature', label: 'Signature' }, { fieldPosition: 1, fieldTotal: 1 });
        fireEvent.click(screen.getByRole('button', { name: 'Tap to sign' }));
        expect(handlers.handleSignatureTap).toHaveBeenCalledTimes(1);
    });

    it('keeps the redraw wording once ink exists', () => {
        renderField({ type: 'initial' }, { fieldValues: { 'f-1': 'data:image/png;base64,artificial' }, fieldPosition: 1, fieldTotal: 1 });
        expect(screen.getByRole('button', { name: 'Initials added — tap to redraw' })).toBeInTheDocument();
        expect(screen.getByRole('img', { name: 'Your initials' })).toBeInTheDocument();
    });
});

describe('SignerField — presentation', () => {
    it('uses no legacy palette classes, raw hex or unsupported small text', () => {
        for (const type of ['text', 'date', 'checkbox', 'signature', 'initial']) {
            const view = renderField({ type }, { fieldPosition: 1, fieldTotal: 1 });
            expect(view.container.innerHTML).not.toMatch(/(bg|text|border|accent)-(gray|blue|green|orange|yellow|purple)-\d{2,3}/);
            expect(view.container.innerHTML).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
            expect(view.container.innerHTML).not.toMatch(/text-\[(9|10|11)px\]/);
            view.unmount();
        }
    });

    it('pulses nowhere', () => {
        for (const type of ['text', 'date', 'checkbox', 'signature', 'initial', 'company_signature']) {
            const view = renderField({ type }, { fieldPosition: 1, fieldTotal: 1 });
            expect(view.container.innerHTML).not.toMatch(/animate-/);
            view.unmount();
        }
    });

    it('rings a text or date input in the focus colour while the signer types in it', () => {
        for (const type of ['text', 'date']) {
            const view = renderField({ type }, { fieldPosition: 1, fieldTotal: 1 });
            expect(view.container.querySelector('input').className).toContain('focus:ring-ds-focus');
            view.unmount();
        }
    });

    it('gives the signature placeholder a visible focus treatment', () => {
        renderField({ type: 'signature' }, { fieldPosition: 1, fieldTotal: 1 });
        expect(screen.getByRole('button', { name: 'Tap to sign' }).className).toContain('focus-visible:ring-ds-focus');
    });

    it('rings a button or checkbox for the keyboard only, so a tap or click leaves no ring', () => {
        const signed = { 'f-1': 'data:image/png;base64,artificial' };
        const cases = [['checkbox', {}], ['signature', {}], ['initial', {}], ['signature', signed], ['initial', signed]];
        for (const [type, fieldValues] of cases) {
            const view = renderField({ type }, { fieldValues, fieldPosition: 1, fieldTotal: 1 });
            const control = view.container.querySelector('input, button');
            expect(control.className).toContain('focus-visible:ring-2');
            expect(control.className).toContain('focus-visible:ring-ds-focus');
            expect(control.className).not.toMatch(/(^|\s)focus:/);
            view.unmount();
        }
    });

    it('has no accessibility violations for any field type', async () => {
        for (const type of ['text', 'date', 'checkbox', 'signature', 'initial']) {
            const view = renderField({ type }, { fieldPosition: 1, fieldTotal: 1 });
            expect((await axe(view.container)).violations).toEqual([]);
            view.unmount();
        }
    });
});

// A page drawn 374 x 484 px: a phone at fit-width. A line-height field (2.15%
// of the page) is a 10.4px box there.
const PHONE_PAGE = { width: 374, height: 484 };
const lineField = (overrides = {}) => ({ xPosition: 30, yPosition: 30, width: 40, height: 2.15, ...overrides });
const visibleTint = (node) => node.className.includes('bg-ds-status-warning-bg');

describe('SignerField — the document look', () => {
    it('shows an empty text field\'s own label in one soft amber tint, never "Type here"', () => {
        renderField(lineField({ label: 'Driver full legal name' }), { fieldPosition: 1, fieldTotal: 1 });
        const input = screen.getByRole('textbox');
        expect(input).toHaveAttribute('placeholder', 'Driver full legal name');
        expect(visibleTint(input)).toBe(true);
        expect(input.className).toContain('border-ds-status-warning-border');
        expect(document.body.innerHTML).not.toMatch(/Type here/i);
    });

    it('names an unlabelled field by its type', () => {
        const text = renderField({ label: '' }, { fieldPosition: 1, fieldTotal: 1 });
        expect(screen.getByRole('textbox')).toHaveAttribute('placeholder', 'Text');
        text.unmount();
        const date = renderField({ type: 'date', label: '' }, { fieldPosition: 1, fieldTotal: 1 });
        expect(date.container.querySelector('[data-field-id] span[aria-hidden="true"]')).toHaveTextContent('Date');
    });

    it('reads a filled field as part of the document: no tint, a dashed neutral outline', () => {
        renderField({}, { fieldValues: { 'f-1': 'Pat Example' }, fieldPosition: 1, fieldTotal: 1 });
        const input = screen.getByRole('textbox');
        expect(visibleTint(input)).toBe(false);
        expect(input.className).toContain('border-dashed');
        expect(input.className).toContain('border-ds-border');
        expect(input.className).toContain('text-ds-content');
    });

    it('draws a locked prefilled value the way it draws a filled one', () => {
        const { container } = renderField({ readOnly: true, prefillPolicy: 'locked', defaultValue: 'Cedar Line Carriers' });
        const shown = screen.getByText('Cedar Line Carriers').parentElement;
        expect(shown.className).toContain('border-dashed');
        expect(visibleTint(shown)).toBe(false);
        expect(container.querySelector('[data-touch-margin]')).toBeNull();
    });

    it('shows a date as MM/DD/YYYY and keeps storing YYYY-MM-DD', () => {
        const { container } = renderField(
            { type: 'date', label: 'Start date' },
            { fieldValues: { 'f-1': '2026-12-01' }, fieldPosition: 1, fieldTotal: 1 },
        );
        expect(container.querySelector('[data-field-id]')).toHaveTextContent('12/01/2026');
        const input = screen.getByLabelText('Start date, field 1 of 1 on page 1');
        expect(input).toHaveValue('2026-12-01');
        fireEvent.change(input, { target: { value: '2026-12-05' } });
        expect(handlers.handleFieldChange).toHaveBeenCalledWith('f-1', '2026-12-05');
    });

    it('shows an empty date\'s label, and the date input itself only while it has the focus', () => {
        const { container } = renderField({ type: 'date', label: 'Start date' }, { fieldPosition: 1, fieldTotal: 1 });
        const shown = container.querySelector('span[aria-hidden="true"]');
        const input = container.querySelector('input[type="date"]');
        expect(shown).toHaveTextContent('Start date');
        expect(visibleTint(shown)).toBe(true);
        expect(input.className).toContain('opacity-0');

        act(() => { input.focus(); });
        expect(input.className).not.toContain('opacity-0');
        expect(shown).not.toBeVisible();
        // By its class too: a display class would otherwise outrank `hidden`
        // and lay the label over what the signer types.
        expect(shown.classList.contains('hidden')).toBe(true);
        expect(shown.classList.contains('flex')).toBe(false);
        expect(handlers.handleFieldFocus).toHaveBeenCalledTimes(1);

        act(() => { input.blur(); });
        expect(input.className).toContain('opacity-0');
        expect(shown).toBeVisible();
        expect(shown.classList.contains('hidden')).toBe(false);
    });

    it('draws the checkbox as a square that fills its box, keeping a real checkbox', () => {
        const unchecked = renderField({ type: 'checkbox', label: 'Policy' }, { fieldPosition: 1, fieldTotal: 1 });
        const box = screen.getByRole('checkbox', { name: 'Policy, field 1 of 1 on page 1' });
        expect(box.className).toMatch(/\bappearance-none\b/);
        expect(box.className).toMatch(/\bw-full\b/);
        expect(box.className).toMatch(/\bh-full\b/);
        expect(box.className).toContain('border-ds-content-muted');
        expect(box.className).toContain('bg-ds-surface');
        expect(unchecked.container.querySelector('svg')).toBeNull();
        unchecked.unmount();

        const checked = renderField({ type: 'checkbox', label: 'Policy' }, { fieldValues: { 'f-1': true }, fieldPosition: 1, fieldTotal: 1 });
        const ticked = screen.getByRole('checkbox');
        expect(ticked).toBeChecked();
        expect(ticked.className).toContain('checked:bg-ds-action-primary');
        const mark = checked.container.querySelector('svg');
        expect(mark).not.toBeNull();
        expect(mark.getAttribute('class')).toContain('text-ds-content-inverse');
        expect(mark).toHaveAttribute('aria-hidden', 'true');
    });

    it('unticks a ticked checkbox', () => {
        renderField({ type: 'checkbox' }, { fieldValues: { 'f-1': true }, fieldPosition: 1, fieldTotal: 1 });
        fireEvent.click(screen.getByRole('checkbox'));
        expect(handlers.handleFieldChange).toHaveBeenCalledWith('f-1', false);
    });

    it('shows Sign and Initial with their glyph in the to-fill tint, and the ink once signed', () => {
        const sign = renderField({ type: 'signature' }, { fieldPosition: 1, fieldTotal: 1 });
        const button = screen.getByRole('button', { name: 'Tap to sign' });
        expect(button).toHaveTextContent('Sign');
        expect(button.querySelector('svg')).not.toBeNull();
        expect(visibleTint(button)).toBe(true);
        sign.unmount();

        renderField({ type: 'initial' }, { fieldPosition: 1, fieldTotal: 1 });
        expect(screen.getByRole('button', { name: 'Tap to add initials' })).toHaveTextContent('Initial');
    });

    it('marks the company signature\'s place quietly when it has no image', () => {
        const { container } = renderField({ type: 'company_signature', readOnly: true, prefillPolicy: 'locked' });
        const place = screen.getByText('Company signs here');
        expect(place.className).toContain('border-dotted');
        expect(place.className).toContain('border-ds-border-strong');
        expect(container.querySelector('button, input, [tabindex], [data-touch-margin]')).toBeNull();
    });
});

describe('SignerField — text sized to its box', () => {
    it('sizes a text field\'s text to its box at rest, and types at 16px', () => {
        renderField(lineField(), { pageSize: PHONE_PAGE, fieldPosition: 1, fieldTotal: 1 });
        const input = screen.getByRole('textbox');
        // 2.15% of 484px is 10.41px; 0.62 of that is 6.45px.
        expect(input.style.fontSize).toBe('6.5px');
        expect(input.className).not.toContain('text-ds-control-mobile');

        act(() => { input.focus(); });
        expect(input.style.fontSize).toBe('');
        expect(input.className).toContain('text-ds-control-mobile');

        act(() => { input.blur(); });
        expect(input.style.fontSize).toBe('6.5px');
    });

    it('follows the page as it zooms', () => {
        const view = renderField(lineField(), { pageSize: PHONE_PAGE, fieldPosition: 1, fieldTotal: 1 });
        view.rerender(
            <SignerField
                field={makeField(lineField())}
                signed={false}
                fieldValues={{}}
                {...handlers}
                pageSize={{ width: PHONE_PAGE.width * 2, height: PHONE_PAGE.height * 2 }}
            />,
        );
        expect(screen.getByRole('textbox').style.fontSize).toBe('12.9px');
    });

    it('lets a focused input stand taller than a short box, above its neighbours, and moves no field', () => {
        // 40% x 2.15% of the page: a 150 x 10.4px line.
        const { container } = renderField(lineField(), { pageSize: PHONE_PAGE, fieldPosition: 1, fieldTotal: 1 });
        const input = screen.getByRole('textbox');
        const overlay = container.querySelector('[data-field-id]');
        const place = { ...overlay.style };
        expect(input.style.minHeight).toBe('');

        act(() => { input.focus(); });
        expect(input.style.minHeight).toBe('28px');
        expect(input.className).toContain('-translate-y-1/2');
        // Its field's layer rises over every other field's while it has the focus.
        expect(input.closest('.z-ds-layer-2').className).toContain('focus-within:z-ds-layer-3');
        expect({ ...overlay.style }).toEqual(place);

        act(() => { input.blur(); });
        expect(input.style.minHeight).toBe('');
        expect(input.className).not.toContain('-translate-y-1/2');
    });

    it('keeps a filled input opaque while it is typed in, since it may stand over the document\'s text', () => {
        renderField(lineField(), { fieldValues: { 'f-1': 'Pat Example' }, pageSize: PHONE_PAGE, fieldPosition: 1, fieldTotal: 1 });
        const input = screen.getByRole('textbox');
        expect(input.className).toContain('bg-transparent');
        act(() => { input.focus(); });
        expect(input.className).toContain('bg-ds-surface');
        expect(input.className).not.toContain('bg-transparent');
        act(() => { input.blur(); });
        expect(input.className).toContain('bg-transparent');
    });

    it('does the same for a focused date input', () => {
        const { container } = renderField(lineField({ type: 'date' }), { pageSize: PHONE_PAGE, fieldPosition: 1, fieldTotal: 1 });
        const input = container.querySelector('input[type="date"]');
        act(() => { input.focus(); });
        expect(input.style.minHeight).toBe('28px');
        expect(input.className).toContain('text-ds-control-mobile');
    });

    it('fits a long label into a narrow field by its width, ending it in an ellipsis at the smallest size', () => {
        // 13.1% x 2.15% of the page: a 49 x 10.4px box, as on a 375px phone.
        const label = 'Emergency contact phone number';
        renderField(lineField({ label, width: 13.1 }), { pageSize: PHONE_PAGE, fieldPosition: 1, fieldTotal: 1 });
        const input = screen.getByRole('textbox');
        expect(input).toHaveAttribute('placeholder', label);
        expect(input.style.fontSize).toBe('6px');
        expect(input.className.split(' ')).toContain('text-ellipsis');
        // Typing is never cut short.
        act(() => { input.focus(); });
        expect(input.className.split(' ')).not.toContain('text-ellipsis');
    });

    it('shrinks a long label to the width of a box that holds it', () => {
        // 32% x 4.13% of the page: a 120 x 20px box. Its height alone would allow 12.4px.
        renderField(lineField({ label: 'Emergency contact phone number', width: 32.09, height: 4.13 }), { pageSize: PHONE_PAGE, fieldPosition: 1, fieldTotal: 1 });
        expect(screen.getByRole('textbox').style.fontSize).toBe('6.1px');
    });

    it('fits an empty date\'s label the same way, and keeps a typed value at the line\'s size', () => {
        const label = 'Emergency contact phone number';
        const date = renderField(lineField({ type: 'date', label, width: 13.1 }), { pageSize: PHONE_PAGE, fieldPosition: 1, fieldTotal: 1 });
        const shown = date.container.querySelector('span[aria-hidden="true"]');
        expect(shown.style.fontSize).toBe('6px');
        expect(shown.querySelector('.truncate')).toHaveTextContent(label);
        date.unmount();

        // A value reads at the size of the line it sits on, whatever its length;
        // one longer than its box ends in an ellipsis until the signer types.
        renderField(lineField({ label, width: 13.1 }), { fieldValues: { 'f-1': 'Pat Example of Springfield' }, pageSize: PHONE_PAGE, fieldPosition: 1, fieldTotal: 1 });
        expect(screen.getByRole('textbox').style.fontSize).toBe('6.5px');
        expect(screen.getByRole('textbox').className.split(' ')).toContain('text-ellipsis');
    });

    it('sizes a date, a locked value, Sign and the company placeholder to their boxes', () => {
        const date = renderField(lineField({ type: 'date', label: 'Start date' }), { pageSize: PHONE_PAGE, fieldPosition: 1, fieldTotal: 1 });
        expect(date.container.querySelector('span[aria-hidden="true"]').style.fontSize).toBe('6.5px');
        act(() => { date.container.querySelector('input[type="date"]').focus(); });
        expect(date.container.querySelector('input[type="date"]').className).toContain('text-ds-control-mobile');
        date.unmount();

        renderField(lineField({ prefillPolicy: 'locked', readOnly: true, defaultValue: 'Fixed' }), { pageSize: PHONE_PAGE });
        expect(screen.getByText('Fixed').parentElement.style.fontSize).toBe('6.5px');

        // A 140 x 21px signature box: Sign at 0.42 of its height.
        renderField(lineField({ id: 's', type: 'signature', width: 37.58, height: 4.29 }), { pageSize: PHONE_PAGE });
        expect(screen.getByRole('button', { name: 'Tap to sign' }).style.fontSize).toBe('8.7px');

        renderField(lineField({ id: 'c', type: 'company_signature', width: 37.58, height: 4.29 }), { pageSize: PHONE_PAGE });
        expect(screen.getByText('Company signs here').style.fontSize).toBe('6.2px');
    });

    it('keeps the Initial label inside a narrow box', () => {
        // 9.8% x 3.03% of the page: 36.7 x 14.7px.
        renderField(lineField({ type: 'initial', width: 9.8, height: 3.03 }), { pageSize: PHONE_PAGE });
        const px = parseFloat(screen.getByRole('button', { name: 'Tap to add initials' }).style.fontSize);
        expect(px).toBeGreaterThanOrEqual(6);
        expect(px * 5.8).toBeLessThanOrEqual(36.7);
    });
});

describe('SignerField — taps beside a small field', () => {
    const margin = { top: 10, right: 12, bottom: 3, left: 12 };
    const marginOf = (container) => container.querySelector('[data-touch-margin]');

    it('puts the touch margin beneath the field box, in the page\'s field layer', () => {
        const { container } = renderField({ type: 'checkbox' }, { touchMargin: margin, fieldPosition: 1, fieldTotal: 1 });
        const overlay = container.querySelector('[data-field-id]');
        const span = marginOf(container);
        expect(span).toHaveAttribute('aria-hidden', 'true');
        expect(span.className).toContain('z-ds-layer-1');
        expect(span.style.top).toBe('-10px');
        expect(span.style.right).toBe('-12px');
        expect(span.style.bottom).toBe('-3px');
        expect(span.style.left).toBe('-12px');
        expect(screen.getByRole('checkbox').closest('.z-ds-layer-2')).not.toBeNull();
        // No layer of its own: a later field's margin cannot rise above this box.
        expect(overlay.style.zIndex).toBe('');
    });

    it('focuses the text field', () => {
        const { container } = renderField({}, { touchMargin: margin, fieldPosition: 1, fieldTotal: 1 });
        fireEvent.click(marginOf(container));
        expect(screen.getByRole('textbox')).toHaveFocus();
        expect(handlers.handleFieldFocus).toHaveBeenCalledTimes(1);
    });

    it('focuses the date field and asks for its picker', () => {
        const showPicker = vi.fn();
        const { container } = renderField({ type: 'date' }, { touchMargin: margin, fieldPosition: 1, fieldTotal: 1 });
        const input = container.querySelector('input[type="date"]');
        input.showPicker = showPicker;
        fireEvent.click(marginOf(container));
        expect(input).toHaveFocus();
        expect(showPicker).toHaveBeenCalledTimes(1);
    });

    it('still focuses a date field whose picker cannot open', () => {
        const { container } = renderField({ type: 'date' }, { touchMargin: margin, fieldPosition: 1, fieldTotal: 1 });
        const input = container.querySelector('input[type="date"]');
        input.showPicker = () => { throw new Error('NotAllowedError'); };
        fireEvent.click(marginOf(container));
        expect(input).toHaveFocus();
    });

    it('ticks the checkbox', () => {
        const { container } = renderField({ type: 'checkbox' }, { touchMargin: margin, fieldPosition: 1, fieldTotal: 1 });
        fireEvent.click(marginOf(container));
        expect(handlers.handleFieldChange).toHaveBeenCalledWith('f-1', true);
    });

    it('opens the signature sheet', () => {
        const { container } = renderField({ type: 'initial' }, { touchMargin: margin, fieldPosition: 1, fieldTotal: 1 });
        fireEvent.click(marginOf(container));
        expect(handlers.handleSignatureTap).toHaveBeenCalledWith(expect.objectContaining({ id: 'f-1', type: 'initial' }));
    });

    it('does nothing while the page is still painting', () => {
        const box = renderField({ type: 'checkbox' }, { ready: false, touchMargin: margin, fieldPosition: 1, fieldTotal: 1 });
        fireEvent.click(marginOf(box.container));
        expect(handlers.handleFieldChange).not.toHaveBeenCalled();
        box.unmount();
        const sign = renderField({ type: 'signature' }, { ready: false, touchMargin: margin, fieldPosition: 1, fieldTotal: 1 });
        fireEvent.click(marginOf(sign.container));
        expect(handlers.handleSignatureTap).not.toHaveBeenCalled();
    });

    it('adds no margin where there is no room for one', () => {
        const { container } = renderField({}, { touchMargin: { top: 0, right: 0, bottom: 0, left: 0 }, fieldPosition: 1, fieldTotal: 1 });
        expect(marginOf(container)).toBeNull();
    });
});
