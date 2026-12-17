import React, { useId, useRef, useState } from 'react';
import { Button, Card, FieldMessage, FormField, Input, Link } from '@/design-system/components';
import { Stack } from '@/design-system/layouts';
import { Modal } from '@design-system/patterns';

import { isReauthCancelled } from '../../services/aiIntegrations';
import { keyWord } from './aiProviderPresentation';

/**
 * Add / Replace dialog for one key kept in Secret Manager: an AI service's
 * (AI Integrations → Services) and, borrowed, a blog image source's (Blog
 * Posts → Image sources), so a change to its words reaches both.
 *
 * Follows the environment vault's dialog conventions for the same reasons:
 *
 *  1. **Nothing is preloaded.** The field opens empty. Loading the current value
 *     into an editable input would put a key on screen with no reveal, no timer
 *     and no audit record — the workflow this console exists to replace.
 *  2. **Success says what it did and nothing more.** No value in a toast.
 *  3. **It says which key it is.** The title names the service, and the line
 *     under it is the vendor's own description of what to paste ("Groq API key
 *     from console.groq.com/keys."); a service with more than one key field
 *     names the field instead of "key" (`keyWord`).
 *  4. **A dismissed password prompt says nothing.** The dialog stays open with
 *     the key still in it, as everywhere else a re-authentication is cancelled;
 *     any other failure shows in the dialog.
 *
 * Unlike the vault's dialog there is no deployment warning, because these keys
 * are read from Secret Manager at runtime: a saved key is live within the
 * platform's short cache window, with no redeploy.
 */
export function AiCredentialModal({ provider, field, mode, onSubmit, onCancel }) {
    const titleId = useId();
    const descriptionId = useId();
    const inputRef = useRef(null);
    const [value, setValue] = useState('');
    const [validationError, setValidationError] = useState(null);
    const [submitError, setSubmitError] = useState(null);
    const [saving, setSaving] = useState(false);

    const verb = mode === 'add' ? 'Add' : 'Replace';
    const word = keyWord(provider, field);

    const handleSubmit = async (event) => {
        event.preventDefault();
        if (saving) return;

        const trimmed = value.trim();
        if (trimmed === '') {
            setValidationError(`Paste the ${word}.`);
            return;
        }
        setValidationError(null);
        setSubmitError(null);
        setSaving(true);
        try {
            await onSubmit(trimmed);
        } catch (error) {
            if (!isReauthCancelled(error)) setSubmitError(error?.message || `The ${word} could not be saved.`);
        } finally {
            setSaving(false);
        }
    };

    return (
        <Modal
            onClose={saving ? undefined : onCancel}
            labelledBy={titleId}
            describedBy={descriptionId}
            initialFocusRef={inputRef}
            closeOnBackdrop={false}
            closeOnEscape={!saving}
        >
            <form onSubmit={handleSubmit}>
                <Stack gap="md" className="p-ds-6">
                    <div>
                        <h2 id={titleId} className="text-ds-heading-md font-bold text-ds-content">
                            {verb} the {provider.displayName} {word}
                        </h2>
                        <p id={descriptionId} className="mt-1 text-ds-sm text-ds-content-secondary">
                            {field.description}
                        </p>
                    </div>

                    <Card padding="sm">
                        <h3 className="text-ds-sm font-semibold text-ds-content">Where the {word} is kept</h3>
                        <p className="mt-1 text-ds-sm text-ds-content-secondary">
                            In Google Secret Manager, under a name SafeHaul works out itself. It is never
                            written to the database, and it works without a deployment.
                        </p>
                        {provider.docsUrl && (
                            <p className="mt-2 text-ds-sm">
                                {/*
                                  `Link external` rather than a hand-written
                                  `target="_blank"`. The primitive is the only form
                                  that ANNOUNCES the new tab — writing target and
                                  rel by hand gets the tab and the tabnabbing fix
                                  and silently drops the announcement, which is the
                                  WCAG 3.2.5 failure the primitive exists for.
                                */}
                                <Link href={provider.docsUrl} external tone="quiet">
                                    {provider.displayName} documentation
                                </Link>
                            </p>
                        )}
                    </Card>

                    <FormField
                        label={`New ${word}`}
                        description={`The current ${word} is never loaded into this field. Paste the new one in full.`}
                        error={validationError}
                        required
                    >
                        <Input
                            ref={inputRef}
                            type="password"
                            autoComplete="off"
                            spellCheck={false}
                            value={value}
                            onChange={(event) => setValue(event.target.value)}
                        />
                    </FormField>

                    {submitError && <FieldMessage tone="error">{submitError}</FieldMessage>}

                    <div className="flex flex-wrap justify-end gap-ds-2">
                        <Button variant="ghost" onClick={onCancel} disabled={saving}>Cancel</Button>
                        <Button type="submit" variant="primary" loading={saving}>
                            Save {word}
                        </Button>
                    </div>
                </Stack>
            </form>
        </Modal>
    );
}

export default AiCredentialModal;
