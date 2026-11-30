import { useCallback, useEffect, useRef, useState } from 'react';
import { useUnsavedChanges } from '@design-system/patterns';
import { useToast } from '@shared/components/feedback';

import {
    describeAiError,
    describeJobOrderError,
    isReauthCancelled,
    setAiJobProviderOrder,
    setAiProviderPriority,
} from '../services/aiIntegrations';
import {
    checkOwnOrder,
    defaultIdsForJob,
    defaultOrderIds,
    defaultOrderPayload,
    ownOrderOf,
} from '../components/ai/aiJobsPresentation';

/** The editor of the default order; any other target is a job's id. */
export const DEFAULT_ORDER = 'default';

const sameIds = (a, b) => a.length === b.length && a.every((id, index) => id === b[index]);

/** Whether an editor holds a change that is not saved. */
export function isEditorDirty(editor) {
    if (!editor) return false;
    if (editor.target === DEFAULT_ORDER) return !sameIds(editor.ids, editor.savedIds);
    return editor.mode !== editor.savedMode || (editor.mode === 'own' && !sameIds(editor.ids, editor.savedIds));
}

/** An editor as it opens: what is saved now, and a draft equal to it. */
function openEditor(target, jobsView) {
    const { index, jobs } = jobsView;
    if (target === DEFAULT_ORDER) {
        const ids = defaultOrderIds(index);
        return { target, savedMode: 'own', mode: 'own', savedIds: ids, ids, error: null, announcement: '' };
    }
    const job = jobs.find((entry) => entry.id === target);
    if (!job) return null;
    const own = ownOrderOf(job);
    const mode = own ? 'own' : 'default';
    // A job on the default order starts its own from the services the default
    // order would try for it.
    return {
        target, savedMode: mode, mode, savedIds: own || [], ids: own || defaultIdsForJob(job, index),
        error: null, announcement: '',
    };
}

const nameIn = (jobsView, id) => jobsView.index.byId.get(id)?.displayName || id;

/**
 * The one order editor open on the Jobs tab: the default order's, or one job's.
 *
 * Held by the page rather than by the tab, so a draft survives a look at
 * another tab; closing or reloading the browser tab with a change unsaved asks
 * first (`useUnsavedChanges`). Opening another editor while this one holds a
 * change asks first too (`pending`, answered by `discardAndOpen` or
 * `keepEditing`).
 *
 * Saving goes through the page's `runGuarded`, so a stale sign-in gets the
 * page's one re-authentication prompt, and a cancelled prompt reports nothing.
 * The default order is saved through `setAiProviderPriority` with the list of
 * ids it has always taken; a job's through `setAiJobProviderOrder` with its ids,
 * or `null` for the default order. A refused save keeps the draft and says why
 * (`editor.error`); a saved one closes the editor once the page has read the
 * new order back, and focus returns to the button that opened it.
 *
 * @param {{ runGuarded: Function, reload: () => Promise<boolean>, jobsView: object }} options
 *   `jobsView` is `buildJobsView`'s answer for the data on screen.
 */
export function useAiOrderEditor({ runGuarded, reload, jobsView }) {
    const { showSuccess } = useToast();
    const [editor, setEditor] = useState(null);
    const [saving, setSaving] = useState(false);
    const [pending, setPending] = useState(null);

    const dirty = isEditorDirty(editor);
    useUnsavedChanges(dirty);

    // The buttons that open each editor, and where focus goes when one closes.
    const triggers = useRef(new Map());
    const returnTo = useRef(null);
    const focusOnOpen = useRef(false);

    const open = useCallback((target) => {
        const next = openEditor(target, jobsView);
        if (!next) return;
        focusOnOpen.current = true;
        setEditor(next);
    }, [jobsView]);

    const close = useCallback((target) => {
        returnTo.current = target;
        setEditor(null);
    }, []);

    // Back to the button that opened the editor, unless focus has gone
    // somewhere else since: it was in the editor, which is gone.
    useEffect(() => {
        if (editor || !returnTo.current) return;
        const trigger = triggers.current.get(returnTo.current);
        returnTo.current = null;
        if (trigger && (!document.activeElement || document.activeElement === document.body)) trigger.focus();
    }, [editor]);

    // One callback per button, so React does not detach and re-attach it on
    // every render.
    const triggerRefs = useRef(new Map());
    /** The callback ref for the button that opens `target`'s editor. */
    const triggerRef = useCallback((target) => {
        if (!triggerRefs.current.has(target)) {
            triggerRefs.current.set(target, (node) => {
                if (node) triggers.current.set(target, node);
                else triggers.current.delete(target);
            });
        }
        return triggerRefs.current.get(target);
    }, []);

    /** The callback ref for an editor's first control, which takes focus as it opens. */
    const entryRef = useCallback((node) => {
        if (!node || !focusOnOpen.current) return;
        focusOnOpen.current = false;
        node.focus();
    }, []);

    // Only the commit that opened the editor may move focus: a ref attached
    // later (coming back from another tab) must not take it.
    useEffect(() => { focusOnOpen.current = false; }, [editor?.target]);

    const request = useCallback((target) => {
        if (saving || editor?.target === target) return;
        if (dirty) {
            setPending(target);
            return;
        }
        open(target);
    }, [dirty, editor, open, saving]);

    const discardAndOpen = useCallback(() => {
        const target = pending;
        setPending(null);
        if (target) open(target);
    }, [open, pending]);

    const keepEditing = useCallback(() => setPending(null), []);

    const cancel = useCallback(() => {
        if (editor && !saving) close(editor.target);
    }, [close, editor, saving]);

    // While an order is being saved its editor's controls are disabled, and a
    // change that still arrives is dropped: the editor closes on what was sent.
    const edit = useCallback((change) => {
        if (saving) return;
        setEditor((current) => (current ? { ...current, ...change(current), error: null } : current));
    }, [saving]);

    const setMode = useCallback((mode) => edit(() => ({ mode, announcement: '' })), [edit]);

    const move = useCallback((from, to) => edit((current) => {
        if (to < 0 || to >= current.ids.length || to === from) return {};
        const ids = current.ids.slice();
        const [id] = ids.splice(from, 1);
        ids.splice(to, 0, id);
        return { ids, announcement: `${nameIn(jobsView, id)} moved to position ${to + 1} of ${ids.length}. Not saved yet.` };
    }), [edit, jobsView]);

    const remove = useCallback((at) => edit((current) => {
        const id = current.ids[at];
        if (id === undefined) return {};
        return {
            ids: current.ids.filter((_, index) => index !== at),
            announcement: `${nameIn(jobsView, id)} removed. Not saved yet.`,
        };
    }), [edit, jobsView]);

    const add = useCallback((id) => edit((current) => {
        if (!id || current.ids.includes(id)) return {};
        const ids = [...current.ids, id];
        return { ids, announcement: `${nameIn(jobsView, id)} added at position ${ids.length}. Not saved yet.` };
    }), [edit, jobsView]);

    /**
     * Saves the open editor. Resolves `'invalid'` when the draft was refused
     * here, before anything was sent, so the editor can move focus to what
     * needs changing.
     */
    const save = useCallback(async () => {
        if (!editor || saving) return 'busy';
        const { target } = editor;
        if (!isEditorDirty(editor)) {
            close(target);
            return 'unchanged';
        }

        const job = target === DEFAULT_ORDER ? null : jobsView.jobs.find((entry) => entry.id === target);
        if (target !== DEFAULT_ORDER && !job) return 'busy';
        const ownIds = editor.mode === 'own' ? editor.ids : null;
        if (job && ownIds) {
            const problem = checkOwnOrder(job, ownIds, jobsView.index);
            if (problem) {
                setEditor((current) => (current ? { ...current, error: problem } : current));
                return 'invalid';
            }
        }

        setSaving(true);
        setEditor((current) => (current ? { ...current, error: null } : current));
        try {
            if (job) {
                await runGuarded(() => setAiJobProviderOrder(job.id, ownIds));
            } else {
                await runGuarded(() => setAiProviderPriority(defaultOrderPayload(editor.ids, jobsView.index)));
            }
        } catch (error) {
            setSaving(false);
            if (isReauthCancelled(error)) return 'cancelled';
            const message = job
                ? describeJobOrderError(error, 'The order could not be saved.')
                : describeAiError(error, 'The default order could not be saved.');
            setEditor((current) => (current?.target === target ? { ...current, error: message } : current));
            return 'failed';
        }

        let saved = 'Default order saved. It applies to the next AI request.';
        if (job) {
            saved = ownIds
                ? `Saved. "${job.label}" now follows its own order.`
                : `Saved. "${job.label}" now follows the default order.`;
        }
        showSuccess(saved);
        // The editor closes on what the server now holds, read back.
        await reload();
        setSaving(false);
        close(target);
        return 'saved';
    }, [close, editor, jobsView, reload, runGuarded, saving, showSuccess]);

    return {
        editor,
        dirty,
        saving,
        pending,
        request,
        discardAndOpen,
        keepEditing,
        cancel,
        setMode,
        move,
        remove,
        add,
        save,
        triggerRef,
        entryRef,
    };
}

export default useAiOrderEditor;
