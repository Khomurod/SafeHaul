import { useCallback, useRef, useState } from 'react';
import { useToast } from '@shared/components/feedback';

import {
    describeAiError,
    diagnoseAiCredentialAccess,
    diagnoseAiModelPins,
} from '../services/aiIntegrations';
import { describeKeyAccessRun, describeModelNamesRun } from '../components/ai/aiChecksPresentation';

/**
 * The two checks on AI Integrations → More: Check model names
 * (`diagnoseAiModelPins`) and Check key access (both generations'
 * `diagnoseAiCredentialAccess`).
 *
 * Each runs only when pressed, never on a timer, and is no change, so it needs
 * no recent sign-in. Its last answer belongs to the page, not the tab, so a look
 * at another tab keeps it. A toast says how it went, and the answer stays in its
 * card with the moment it arrived (`at`). A check that is running refuses a
 * second press rather than becoming `disabled`, which would drop the focus of
 * the person who pressed it.
 */
export function useAiChecks() {
    const { showSuccess, showError, showInfo } = useToast();
    const [modelNames, setModelNames] = useState(null);
    const [keyAccess, setKeyAccess] = useState(null);
    const [running, setRunning] = useState({ modelNames: false, keyAccess: false });
    const busy = useRef(new Set());

    const run = useCallback(async (name, { start, call, save, describe, failure }) => {
        if (busy.current.has(name)) return;
        busy.current.add(name);
        setRunning((current) => ({ ...current, [name]: true }));
        showInfo(start);
        try {
            const result = await call();
            save({ result, at: Date.now() });
            const outcome = describe(result);
            if (outcome.tone === 'success') showSuccess(outcome.text);
            else if (outcome.tone === 'danger') showError(outcome.text);
            else showInfo(outcome.text);
        } catch (error) {
            showError(describeAiError(error, failure));
        } finally {
            busy.current.delete(name);
            setRunning((current) => ({ ...current, [name]: false }));
        }
    }, [showError, showInfo, showSuccess]);

    const checkModelNames = useCallback(() => run('modelNames', {
        start: 'Asking each service whether the model names SafeHaul uses still exist…',
        call: diagnoseAiModelPins,
        save: setModelNames,
        describe: describeModelNamesRun,
        failure: 'The model names could not be checked.',
    }), [run]);

    const checkKeyAccess = useCallback(() => run('keyAccess', {
        start: 'Asking both generations of the server whether they can read every saved key…',
        call: diagnoseAiCredentialAccess,
        save: setKeyAccess,
        describe: describeKeyAccessRun,
        failure: 'Key access could not be checked.',
    }), [run]);

    return {
        modelNames,
        keyAccess,
        checkingModelNames: running.modelNames,
        checkingKeyAccess: running.keyAccess,
        checkModelNames,
        checkKeyAccess,
    };
}

export default useAiChecks;
