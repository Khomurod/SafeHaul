import React, { useEffect, useId, useRef, useState } from 'react';
import { AlertTriangle, ArrowDown, ArrowUp, ChevronRight, Icon, Plus, Trash2 } from '@design-system/icons';

import { Badge, Button, FieldMessage, IconButton, Label, Select } from '@/design-system/components';

import { addOptionLabel } from './aiJobsPresentation';

/**
 * The pieces the Jobs tab's two kinds of card share: an order shown as a chain
 * of numbered services, an order being edited (rows that move up and down and,
 * in a job's own order, can be removed), "Add a service", and the editor's
 * footer.
 *
 * `size` is the control step: `sm` (36px) on a desktop, `md` (44px) on a phone,
 * where every control in an editor is a 44px target.
 */

/** An order as numbered services, the first that can answer first. */
export function AiOrderChain({ label, services, emptyText }) {
    if (services.length === 0) {
        return <p className="text-ds-body text-ds-content-secondary">{emptyText}</p>;
    }
    return (
        // `role="list"`: Safari reads a list drawn without markers as no list.
        <ol role="list" aria-label={label} className="flex flex-wrap items-center gap-ds-2">
            {services.map((service, index) => (
                <li key={service.id} className="flex min-w-0 items-center gap-ds-2">
                    {/* On a phone the numbers carry the order alone; arrows
                        that wrap to the start of a line point at nothing. */}
                    {index > 0 && <Icon icon={ChevronRight} size="sm" className="hidden text-ds-content-muted sm:block" />}
                    <span className="inline-flex min-w-0 flex-wrap items-center gap-ds-2 rounded-ds-full border border-ds-border bg-ds-surface py-ds-1 pl-ds-1 pr-ds-3 text-ds-body font-medium text-ds-content">
                        <Badge tone="neutral">{index + 1}</Badge>
                        <span className="min-w-0">{service.name}</span>
                        {service.state.note && <Badge tone={service.state.tone}>{service.state.note}</Badge>}
                    </span>
                </li>
            ))}
        </ol>
    );
}

/**
 * An order being edited: each service with its state, moved up or down, and
 * removed where `onRemove` is given. Every control is named for its service.
 *
 * The first row's "up" and the last row's "down" stay in place and in the tab
 * order, `aria-disabled`, refusing the press: a row that reaches an end keeps
 * the focus of the button that moved it there, and nothing shifts. Focus
 * follows a moved row's button, and after a removal goes to the next row's
 * Remove (or the previous one's, or `fallbackFocus` once no row is left, when
 * `emptyText` shows instead). While `disabled` (the order is being saved),
 * every control is.
 */
export function AiOrderRows({
    label, rows, size, onMove, onRemove, entryRef, fallbackFocus, emptyText, disabled = false,
}) {
    const buttons = useRef(new Map());
    const refocus = useRef(null);

    useEffect(() => {
        if (!refocus.current) return;
        const key = refocus.current;
        refocus.current = null;
        const node = key === 'fallback' ? fallbackFocus?.current : buttons.current.get(key);
        node?.focus();
    });

    const register = (key) => (node) => {
        if (node) buttons.current.set(key, node);
        else buttons.current.delete(key);
    };

    const press = (index, delta, direction) => {
        const target = index + delta;
        if (target < 0 || target >= rows.length) return;
        refocus.current = `${rows[index].id}:${direction}`;
        onMove(index, target);
    };

    const removeAt = (index) => {
        const next = rows[index + 1] || rows[index - 1];
        refocus.current = next ? `${next.id}:remove` : 'fallback';
        onRemove(index);
    };

    // Still this component with no rows, so the focus move above runs after
    // the last one is removed.
    if (rows.length === 0) return <p className="text-ds-body text-ds-content-secondary">{emptyText}</p>;

    return (
        <ol role="list" aria-label={label} className="divide-y divide-ds-border rounded-ds-md border border-ds-border bg-ds-surface">
            {rows.map((row, index) => {
                const first = index === 0;
                const last = index === rows.length - 1;
                return (
                    <li key={row.id} className="flex flex-wrap items-center gap-x-ds-3 gap-y-ds-2 px-ds-3 py-ds-2">
                        <span className="flex min-w-0 flex-1 basis-full items-center gap-ds-2 sm:basis-48">
                            <Badge tone="neutral">{index + 1}</Badge>
                            <span className="min-w-0 font-medium text-ds-content">{row.name}</span>
                        </span>
                        <Badge tone={row.state.tone}>{row.state.label}</Badge>
                        <span className="ml-auto flex items-center gap-ds-1">
                            <IconButton
                                size={size}
                                variant="secondary"
                                label={`Move ${row.name} up`}
                                aria-disabled={first || undefined}
                                disabled={disabled}
                                ref={register(`${row.id}:up`)}
                                onClick={() => press(index, -1, 'up')}
                            >
                                <Icon icon={ArrowUp} />
                            </IconButton>
                            <IconButton
                                size={size}
                                variant="secondary"
                                label={`Move ${row.name} down`}
                                aria-disabled={last || undefined}
                                disabled={disabled}
                                ref={(node) => {
                                    register(`${row.id}:down`)(node);
                                    if (first && entryRef) entryRef(node);
                                }}
                                onClick={() => press(index, 1, 'down')}
                            >
                                <Icon icon={ArrowDown} />
                            </IconButton>
                            {onRemove && (
                                <IconButton
                                    size={size}
                                    variant="ghost"
                                    label={`Remove ${row.name}`}
                                    disabled={disabled}
                                    ref={register(`${row.id}:remove`)}
                                    onClick={() => removeAt(index)}
                                >
                                    <Icon icon={Trash2} className="text-ds-status-danger-fg" />
                                </IconButton>
                            )}
                        </span>
                    </li>
                );
            })}
        </ol>
    );
}

/**
 * "Add a service": a list of the services that may still join the order, and
 * Add. Pressing Add with none chosen says so and returns to the list. When no
 * service is left to add, only `emptyText` is shown; after the last add it
 * takes the focus that Add had. While `disabled` (the order is being saved),
 * the list and Add are.
 */
export function AiAddService({ options, size, onAdd, hint, emptyText, selectRef, disabled = false }) {
    const selectId = useId();
    const hintId = useId();
    const problemId = useId();
    const [choice, setChoice] = useState('');
    const [problem, setProblem] = useState(null);
    const emptyRef = useRef(null);
    const lastAdded = useRef(false);

    // The last add takes the list and Add away with it. Focus on <body> means
    // it went with them, so it moves to the text in their place.
    useEffect(() => {
        const moveFocus = lastAdded.current && options.length === 0;
        lastAdded.current = false;
        if (moveFocus && (!document.activeElement || document.activeElement === document.body)) {
            emptyRef.current?.focus();
        }
    }, [options.length]);

    if (options.length === 0) {
        return (
            <div className="flex flex-col gap-ds-1">
                <p ref={emptyRef} tabIndex={-1} className="text-ds-sm text-ds-content-secondary">{emptyText}</p>
                {hint && <FieldMessage>{hint}</FieldMessage>}
            </div>
        );
    }

    const chosen = options.some((option) => option.id === choice) ? choice : '';
    const add = () => {
        if (!chosen) {
            setProblem('Choose a service to add.');
            selectRef?.current?.focus();
            return;
        }
        setProblem(null);
        setChoice('');
        lastAdded.current = options.length === 1;
        onAdd(chosen);
    };

    return (
        <div className="flex flex-col gap-ds-1">
            <Label htmlFor={selectId}>Add a service</Label>
            <div className="flex max-w-md gap-ds-2">
                <Select
                    ref={selectRef}
                    id={selectId}
                    size={size}
                    className="min-w-0 flex-1"
                    value={chosen}
                    disabled={disabled}
                    aria-describedby={[problem && problemId, hint && hintId].filter(Boolean).join(' ') || undefined}
                    aria-invalid={problem ? true : undefined}
                    onChange={(event) => {
                        setChoice(event.target.value);
                        setProblem(null);
                    }}
                >
                    <option value="">Choose a service</option>
                    {options.map((option) => (
                        <option key={option.id} value={option.id}>{addOptionLabel(option)}</option>
                    ))}
                </Select>
                <Button size={size} variant="secondary" disabled={disabled} onClick={add}>
                    <Icon icon={Plus} /> Add
                </Button>
            </div>
            {problem && <FieldMessage id={problemId} tone="error">{problem}</FieldMessage>}
            {hint && <FieldMessage id={hintId}>{hint}</FieldMessage>}
        </div>
    );
}

/**
 * The end of an editor: why a save was refused, "Unsaved changes" while there
 * are some, Cancel and Save. The polite region says what each move did, since
 * a list that reorders itself is silent.
 */
export function AiEditorFooter({ editor, dirty, saving, size, saveLabel, onCancel, onSave }) {
    return (
        <>
            {editor.error && <FieldMessage tone="error">{editor.error}</FieldMessage>}
            <div className="flex flex-wrap items-center justify-end gap-ds-3 border-t border-ds-border pt-ds-3">
                {dirty && <Badge tone="warning" icon={AlertTriangle}>Unsaved changes</Badge>}
                <Button size={size} variant="secondary" disabled={saving} onClick={onCancel}>Cancel</Button>
                <Button size={size} variant="primary" loading={saving} onClick={onSave}>{saveLabel}</Button>
            </div>
            <p role="status" className="sr-only">{editor.announcement}</p>
        </>
    );
}
