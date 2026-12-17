import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useToast } from '@shared/components/feedback';

import {
    deleteAiCredential,
    describeAiError,
    isReauthCancelled,
    revealAiCredential,
    saveAiCredential,
    setAiProviderEnabled,
    testAiProvider,
    updateAiProviderConfig,
} from '../services/aiIntegrations';
import { describeTestRun, keyWord, savedKeyFields } from '../components/ai/aiProviderPresentation';
import { credentialSlotId, useRevealedCredential } from './useRevealedCredential';

const without = (record, id) => {
    const next = { ...record };
    delete next[id];
    return next;
};

/**
 * What the controls of AI Integrations → Services do: Show a key, the Use
 * switch, Test, Add or Replace a key, Delete a key and a service's Settings.
 *
 * It belongs to the page, not the tab, so a shown key's countdown, a test under
 * way and its result outlast a look at another tab. Every change goes through
 * the page's recent sign-in guard (`runGuarded`) and reads the list again
 * (`reload`) once saved; a dismissed sign-in prompt changes nothing and says
 * nothing. The Test is not a change, so it needs no recent sign-in.
 *
 * Controls that are working keep their focus: a running Test or a switch being
 * saved refuses another press rather than becoming `disabled`, which would drop
 * the focus of the person who pressed it. When a reload takes away the control
 * that had the focus (a deleted key's "More", or a row that moved up once its
 * key was added), the service's key button takes it (`registerControl`).
 *
 * @param {object} params
 * @param {object[]} params.providers the page's list, to know when it was read again
 * @param {(operation: () => Promise<any>) => Promise<any>} params.runGuarded
 * @param {() => Promise<boolean>} params.reload reads the list again; false when that failed
 */
export function useAiServices({ providers, runGuarded, reload }) {
    const { showSuccess, showError, showInfo, showWarning } = useToast();
    const [testing, setTesting] = useState(() => new Set());
    const [testResults, setTestResults] = useState({});
    const [switching, setSwitching] = useState({});
    const [credentialModal, setCredentialModal] = useState(null);
    const [deleteTarget, setDeleteTarget] = useState(null);
    const [deleting, setDeleting] = useState(false);
    const [deleteError, setDeleteError] = useState(null);
    const [settingsTarget, setSettingsTarget] = useState(null);
    // Each key added, replaced or deleted, so what reads per key (Models) reads again.
    const [keysChanged, setKeysChanged] = useState(0);

    const busySwitches = useRef(new Set());
    const controls = useRef(new Map());
    const focusAfterReload = useRef(null);

    const revealed = useRevealedCredential({
        request: useCallback(
            (providerId, field) => runGuarded(() => revealAiCredential(providerId, field)),
            [runGuarded],
        ),
    });

    useEffect(() => {
        if (revealed.error) showError(describeAiError(revealed.error.error, 'That key could not be shown.'));
    }, [revealed.error, showError]);

    // A key shown before it was replaced or deleted is no longer the key: it
    // goes at once, not when its 30 seconds end. Another service's stays.
    const { hide: hideShownKey, revealedSlot: shownSlot } = revealed;
    const forgetShownKey = useCallback((provider, field) => {
        if (shownSlot === credentialSlotId(provider.id, field.name)) hideShownKey();
    }, [hideShownKey, shownSlot]);

    // Once the list is read again: focus that went with its control (on
    // <body> now, or on a node no longer in the page) goes to the control asked
    // for. Focus anywhere else stays where the person put it.
    useEffect(() => {
        const key = focusAfterReload.current;
        if (!key) return;
        focusAfterReload.current = null;
        const active = document.activeElement;
        if (!active || active === document.body || !active.isConnected) controls.current.get(key)?.focus();
    }, [providers]);

    /** A ref callback that keeps a row's control where a reload can find it: `${serviceId}:key`. */
    const registerControl = useCallback((key) => (node) => {
        if (node) controls.current.set(key, node);
        else controls.current.delete(key);
    }, []);

    /** Reads the list again and, if that worked, gives `${serviceId}:key` the focus that went with a control. */
    const reloadFocusing = useCallback(async (serviceId) => {
        focusAfterReload.current = `${serviceId}:key`;
        if (!(await reload())) focusAfterReload.current = null;
    }, [reload]);

    const handleTest = useCallback(async (provider) => {
        setTesting((current) => new Set(current).add(provider.id));
        showInfo(`Testing ${provider.displayName}…`);
        try {
            const result = await testAiProvider(provider.id);
            // Kept per service, so its row says which kinds of work passed. One
            // verdict hid what mattered: text working while every structured
            // answer was rejected.
            setTestResults((current) => ({
                ...current,
                [provider.id]: {
                    probes: result.capabilities || [],
                    success: Boolean(result.success),
                    message: result.message || '',
                    at: Date.now(),
                },
            }));
            // The detail is the line the test leaves under the service. The
            // server's own sentence was written for the old screen, in its
            // words ("capability", "vendor"), so the toast only says how it went.
            const name = provider.displayName;
            if (result.success) showSuccess(`${name} passed its test.`);
            else if (describeTestRun(result.capabilities)?.tone === 'warning') {
                showWarning(`${name}: part of the test could not be checked. The line under it says why.`);
            } else showError(`${name} did not pass its test. The line under it says why.`);
            await reload();
        } catch (error) {
            showError(describeAiError(error, 'The connection test could not be run.'));
        } finally {
            setTesting((current) => {
                const next = new Set(current);
                next.delete(provider.id);
                return next;
            });
        }
    }, [reload, showError, showInfo, showSuccess, showWarning]);

    const handleToggleEnabled = useCallback(async (provider, enabled) => {
        if (busySwitches.current.has(provider.id)) return;
        busySwitches.current.add(provider.id);
        setSwitching((current) => ({ ...current, [provider.id]: enabled }));
        try {
            await runGuarded(() => setAiProviderEnabled(provider.id, enabled));
            showSuccess(`${provider.displayName} turned ${enabled ? 'on' : 'off'}.`);
            await reload();
        } catch (error) {
            if (!isReauthCancelled(error)) {
                showError(describeAiError(error, 'That service could not be turned on or off.'));
            }
        } finally {
            busySwitches.current.delete(provider.id);
            setSwitching((current) => without(current, provider.id));
        }
    }, [reload, runGuarded, showError, showSuccess]);

    const openKey = useCallback((provider, field) => {
        const saved = savedKeyFields(provider).some((entry) => entry.name === field.name);
        setCredentialModal({ provider, field, mode: saved ? 'replace' : 'add' });
    }, []);

    // Not caught: the dialog shows the failure and stays open.
    const handleSaveCredential = useCallback(async (value) => {
        const { provider, field, mode } = credentialModal;
        await runGuarded(() => saveAiCredential(provider.id, field.name, value));
        forgetShownKey(provider, field);
        setCredentialModal(null);
        showSuccess(`${provider.displayName} ${keyWord(provider, field)} ${mode === 'add' ? 'added' : 'replaced'}.`);
        setKeysChanged((count) => count + 1);
        await reloadFocusing(provider.id);
    }, [credentialModal, forgetShownKey, reloadFocusing, runGuarded, showSuccess]);

    const openDelete = useCallback((provider) => {
        const field = savedKeyFields(provider)[0] || provider.credentialFields?.[0];
        if (!field) return;
        setDeleteError(null);
        setDeleteTarget({ provider, field });
    }, []);

    const closeDelete = useCallback(() => {
        setDeleteTarget(null);
        setDeleteError(null);
    }, []);

    const handleDelete = useCallback(async (confirmation) => {
        setDeleting(true);
        setDeleteError(null);
        try {
            const { provider, field } = deleteTarget;
            await runGuarded(() => deleteAiCredential(provider.id, field.name, confirmation));
            forgetShownKey(provider, field);
            setDeleteTarget(null);
            showSuccess(`${provider.displayName} ${keyWord(provider, field)} deleted.`);
            setKeysChanged((count) => count + 1);
            await reloadFocusing(provider.id);
        } catch (error) {
            if (isReauthCancelled(error)) return;
            setDeleteError(describeAiError(error, 'That key could not be deleted.'));
        } finally {
            setDeleting(false);
        }
    }, [deleteTarget, forgetShownKey, reloadFocusing, runGuarded, showSuccess]);

    const openSettings = useCallback((provider) => setSettingsTarget(provider), []);
    const closeSettings = useCallback(() => setSettingsTarget(null), []);

    // Thrown on, in words, for the dialog to show; a dismissed prompt as it is.
    const handleSaveSettings = useCallback(async (changes) => {
        const provider = settingsTarget;
        try {
            await runGuarded(() => updateAiProviderConfig(provider.id, changes));
        } catch (error) {
            if (isReauthCancelled(error)) throw error;
            throw new Error(describeAiError(error, 'Those settings could not be saved.'), { cause: error });
        }
        setSettingsTarget(null);
        showSuccess(`${provider.displayName} settings saved.`);
        await reload();
    }, [reload, runGuarded, settingsTarget, showSuccess]);

    return useMemo(() => ({
        revealed,
        keysChanged,
        testing,
        testResults,
        switching,
        credentialModal,
        closeKey: () => setCredentialModal(null),
        deleteTarget,
        deleting,
        deleteError,
        settingsTarget,
        registerControl,
        handleTest,
        handleToggleEnabled,
        openKey,
        handleSaveCredential,
        openDelete,
        closeDelete,
        handleDelete,
        openSettings,
        closeSettings,
        handleSaveSettings,
    }), [
        revealed, keysChanged, testing, testResults, switching, credentialModal, deleteTarget, deleting, deleteError,
        settingsTarget, registerControl, handleTest, handleToggleEnabled, openKey, handleSaveCredential,
        openDelete, closeDelete, handleDelete, openSettings, closeSettings, handleSaveSettings,
    ]);
}

export default useAiServices;
