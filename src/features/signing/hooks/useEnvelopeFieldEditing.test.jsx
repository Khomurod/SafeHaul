/**
 * Field property changes and new-field placement in the envelope editor,
 * through the real undo history.
 *
 * Read Only and Prefill Behavior each change two properties. Written one at a
 * time they were two undo steps, so one Undo left a field read-only but
 * editable when prefilled. All fields are artificial.
 */
import { useRef, useState } from 'react';
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useEditorHistoryState } from './useEditorHistoryState';
import { useEnvelopeFieldEditing } from './useEnvelopeFieldEditing';

const FIELD = { id: 'f1', type: 'text', label: 'Trailer number', page: 1, x: 10, y: 10, width: 30, height: 5, readOnly: false, prefillPolicy: 'editable' };

function useEditor() {
    const [selectedFieldIds, setSelectedFieldIds] = useState([FIELD.id]);
    const selectedFieldIdsRef = useRef(selectedFieldIds);
    const history = useEditorHistoryState({ setSelectedFieldIds });
    const editing = useEnvelopeFieldEditing({
        commitFields: history.commitFields,
        fieldsRef: history.fieldsRef,
        selectedFieldIdsRef,
        setSelectedFieldIds,
        file: null,
        activePage: 1,
        selectedFieldId: selectedFieldIds[0],
    });
    return { history, editing };
}

const lockOf = (field) => ({ readOnly: field.readOnly, prefillPolicy: field.prefillPolicy });

describe('updateActiveField', () => {
    it('changes Read Only and its prefill policy as one step, so one Undo reverses both', () => {
        const { result } = renderHook(() => useEditor());
        act(() => result.current.history.resetEditorHistory([FIELD]));

        act(() => result.current.editing.updateActiveField({ readOnly: true, prefillPolicy: 'locked' }));
        expect(lockOf(result.current.history.fields[0])).toEqual({ readOnly: true, prefillPolicy: 'locked' });

        act(() => result.current.history.handleUndo());
        expect(lockOf(result.current.history.fields[0])).toEqual({ readOnly: false, prefillPolicy: 'editable' });
    });

    it('still changes one property by name', () => {
        const { result } = renderHook(() => useEditor());
        act(() => result.current.history.resetEditorHistory([FIELD]));

        act(() => result.current.editing.updateActiveField('label', 'Unit number'));
        expect(result.current.history.fields[0].label).toBe('Unit number');

        act(() => result.current.history.handleUndo());
        expect(result.current.history.fields[0].label).toBe('Trailer number');
    });
});

/**
 * Where a new field lands. The desktop keeps 10%, 10% of the active page; the
 * compact (phone) editor puts it inside the part of a page on screen, clear of
 * the fields and the AI suggestions awaiting review already there.
 */
describe('addField', () => {
    const ARTIFICIAL_PDF = new File(['%PDF-1.4 artificial'], 'artificial.pdf', { type: 'application/pdf' });

    function useAdding({ isCompact, getPlacementTarget, setActivePage, aiSuggestions, activePage = 1 }) {
        const [, setSelectedFieldIds] = useState([]);
        const selectedFieldIdsRef = useRef([]);
        const history = useEditorHistoryState({ setSelectedFieldIds });
        const editing = useEnvelopeFieldEditing({
            commitFields: history.commitFields,
            fieldsRef: history.fieldsRef,
            selectedFieldIdsRef,
            setSelectedFieldIds,
            file: ARTIFICIAL_PDF,
            activePage,
            selectedFieldId: null,
            isCompact,
            getPlacementTarget,
            setActivePage,
            aiSuggestions,
        });
        return { history, editing };
    }

    const PALETTE = ['text', 'date_signed', 'checkbox', 'signature', 'initial'];
    const overlap = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width
        && a.y < b.y + b.height && b.y < a.y + a.height;
    const inside = (field, region) => field.x >= region.left && field.x + field.width <= region.right
        && field.y >= region.top && field.y + field.height <= region.bottom;

    it('keeps every new field at 10%, 10% of the active page on a computer', () => {
        const getPlacementTarget = vi.fn(() => ({ page: 2, region: { left: 0, top: 50, right: 100, bottom: 90 } }));
        const setActivePage = vi.fn();
        const aiSuggestions = [{ suggestionId: 's1', page: 1, x: 5, y: 5, width: 30, height: 10 }];
        const { result } = renderHook(() => useAdding({ isCompact: false, getPlacementTarget, setActivePage, aiSuggestions }));

        act(() => result.current.editing.addField('text'));
        act(() => result.current.editing.addField('signature'));

        expect(result.current.history.fields.map(({ page, x, y }) => ({ page, x, y })))
            .toEqual([{ page: 1, x: 10, y: 10 }, { page: 1, x: 10, y: 10 }]);
        expect(getPlacementTarget).not.toHaveBeenCalled();
        expect(setActivePage).not.toHaveBeenCalled();
    });

    it('places each field on a phone inside what is on screen, without covering another', () => {
        const region = { left: 0, top: 30, right: 100, bottom: 95 };
        const getPlacementTarget = vi.fn((page) => ({ page, region }));
        const setActivePage = vi.fn();
        const { result } = renderHook(() => useAdding({ isCompact: true, getPlacementTarget, setActivePage, activePage: 2 }));
        act(() => result.current.history.resetEditorHistory([
            // A field on another page does not get in the way.
            { id: 'other-page', type: 'text', page: 1, x: 35, y: 60, width: 30, height: 5 },
        ]));

        PALETTE.forEach((templateId) => act(() => result.current.editing.addField(templateId)));

        expect(getPlacementTarget).toHaveBeenCalledWith(2);
        expect(setActivePage).not.toHaveBeenCalled();
        const placed = result.current.history.fields.filter((field) => field.page === 2);
        expect(placed).toHaveLength(PALETTE.length);
        for (const field of placed) {
            expect(field.x).toBeGreaterThanOrEqual(region.left);
            expect(field.x + field.width).toBeLessThanOrEqual(region.right);
            expect(field.y).toBeGreaterThanOrEqual(region.top);
            expect(field.y + field.height).toBeLessThanOrEqual(region.bottom);
        }
        placed.forEach((a, i) => placed.slice(i + 1).forEach((b) => expect(overlap(a, b)).toBe(false)));
    });

    it('places a field on the page on screen when the active page is not, and the active page follows', () => {
        // Zoomed in: the active page (2) is out of view, page 1 fills the screen.
        const region = { left: 10, top: 40, right: 90, bottom: 60 };
        const getPlacementTarget = vi.fn(() => ({ page: 1, region }));
        const setActivePage = vi.fn();
        const { result } = renderHook(() => useAdding({ isCompact: true, getPlacementTarget, setActivePage, activePage: 2 }));

        act(() => result.current.editing.addField('text'));

        const [field] = result.current.history.fields;
        expect(field.page).toBe(1);
        expect(inside(field, region)).toBe(true);
        expect(setActivePage).toHaveBeenCalledWith(1);
    });

    it('keeps a new field on a phone clear of the AI suggestions awaiting review on that page', () => {
        const region = { left: 0, top: 0, right: 100, bottom: 100 };
        const getPlacementTarget = vi.fn((page) => ({ page, region }));
        // One suggestion sits on the centre, where a field would land; one is on another page.
        const aiSuggestions = [
            { suggestionId: 's-centre', page: 1, x: 30, y: 40, width: 40, height: 20, status: 'pending' },
            { suggestionId: 's-accepted', page: 1, x: 30, y: 61, width: 40, height: 10, status: 'accepted' },
            { suggestionId: 's-other', page: 2, x: 0, y: 0, width: 100, height: 100, status: 'pending' },
        ];
        const { result } = renderHook(() => useAdding({ isCompact: true, getPlacementTarget, aiSuggestions }));

        PALETTE.forEach((templateId) => act(() => result.current.editing.addField(templateId)));

        const placed = result.current.history.fields;
        expect(placed).toHaveLength(PALETTE.length);
        for (const field of placed) {
            expect(field.page).toBe(1);
            expect(overlap(field, aiSuggestions[0])).toBe(false);
            expect(overlap(field, aiSuggestions[1])).toBe(false);
        }
    });

    it('adds one undo step per field on a phone, as on a computer', () => {
        const { result } = renderHook(() => useAdding({ isCompact: true, getPlacementTarget: (page) => ({ page, region: null }) }));
        act(() => result.current.editing.addField('text'));
        act(() => result.current.editing.addField('checkbox'));
        expect(result.current.history.fields).toHaveLength(2);

        act(() => result.current.history.handleUndo());
        expect(result.current.history.fields.map((field) => field.type)).toEqual(['text']);
    });
});
