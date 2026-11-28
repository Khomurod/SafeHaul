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
 * Where a new field lands. The desktop keeps 10%, 10% of the visible page; the
 * compact (phone) editor puts it inside the part of the page on screen, clear
 * of the fields already there.
 */
describe('addField', () => {
    const ARTIFICIAL_PDF = new File(['%PDF-1.4 artificial'], 'artificial.pdf', { type: 'application/pdf' });

    function useAdding({ isCompact, getVisiblePageRegion, activePage = 1 }) {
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
            getVisiblePageRegion,
        });
        return { history, editing };
    }

    const PALETTE = ['text', 'date_signed', 'checkbox', 'signature', 'initial'];
    const overlap = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width
        && a.y < b.y + b.height && b.y < a.y + a.height;

    it('keeps every new field at 10%, 10% on a computer', () => {
        const getVisiblePageRegion = vi.fn(() => ({ left: 0, top: 50, right: 100, bottom: 90 }));
        const { result } = renderHook(() => useAdding({ isCompact: false, getVisiblePageRegion }));

        act(() => result.current.editing.addField('text'));
        act(() => result.current.editing.addField('signature'));

        expect(result.current.history.fields.map(({ x, y }) => ({ x, y }))).toEqual([{ x: 10, y: 10 }, { x: 10, y: 10 }]);
        expect(getVisiblePageRegion).not.toHaveBeenCalled();
    });

    it('places each field on a phone inside what is on screen, without covering another', () => {
        const region = { left: 0, top: 30, right: 100, bottom: 95 };
        const getVisiblePageRegion = vi.fn(() => region);
        const { result } = renderHook(() => useAdding({ isCompact: true, getVisiblePageRegion, activePage: 2 }));
        act(() => result.current.history.resetEditorHistory([
            // A field on another page does not get in the way.
            { id: 'other-page', type: 'text', page: 1, x: 35, y: 60, width: 30, height: 5 },
        ]));

        PALETTE.forEach((templateId) => act(() => result.current.editing.addField(templateId)));

        expect(getVisiblePageRegion).toHaveBeenCalledWith(2);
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

    it('adds one undo step per field on a phone, as on a computer', () => {
        const { result } = renderHook(() => useAdding({ isCompact: true, getVisiblePageRegion: () => null }));
        act(() => result.current.editing.addField('text'));
        act(() => result.current.editing.addField('checkbox'));
        expect(result.current.history.fields).toHaveLength(2);

        act(() => result.current.history.handleUndo());
        expect(result.current.history.fields.map((field) => field.type)).toEqual(['text']);
    });
});
