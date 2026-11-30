import React, { useId, useRef, useState } from 'react';
import { Button, FieldMessage, FormField, Input } from '@/design-system/components';
import { Stack } from '@/design-system/layouts';
import { Modal } from '@design-system/patterns';

import { isReauthCancelled } from '../../services/aiIntegrations';

/**
 * A service's settings that are not secret, reached from its "More" menu on
 * AI Integrations → Services: Cloudflare's account id, OpenRouter's and Hugging
 * Face's model names. The fields are the ones `listAiProviders` lists for the
 * service (`configFields`), with their own labels, descriptions and examples.
 *
 * Save sends only the fields that changed (`updateAiProviderConfig`), through
 * the page's recent sign-in guard; a field emptied clears that setting, as it
 * always has. The server checks each value against the registry (an account id
 * of the wrong shape is refused there) and its refusal is shown here, in its own
 * words, with the dialog still open. A sign-in prompt that is dismissed changes
 * nothing and says nothing.
 */
export function AiServiceSettingsDialog({ provider, onSubmit, onCancel }) {
    const titleId = useId();
    const descriptionId = useId();
    const firstField = useRef(null);
    const fields = provider.configFields || [];
    const [draft, setDraft] = useState(() => Object.fromEntries(fields.map((field) => [field.name, field.value || ''])));
    const [error, setError] = useState(null);
    const [saving, setSaving] = useState(false);

    const changed = fields.filter((field) => (draft[field.name] ?? '') !== (field.value || ''));

    const handleSubmit = async (event) => {
        event.preventDefault();
        if (saving || changed.length === 0) return;
        setError(null);
        setSaving(true);
        try {
            await onSubmit(Object.fromEntries(changed.map((field) => [field.name, draft[field.name]])));
        } catch (caught) {
            if (!isReauthCancelled(caught)) setError(caught?.message || 'Those settings could not be saved.');
            setSaving(false);
        }
    };

    return (
        <Modal
            onClose={saving ? undefined : onCancel}
            labelledBy={titleId}
            describedBy={descriptionId}
            initialFocusRef={firstField}
            closeOnBackdrop={false}
            closeOnEscape={!saving}
        >
            <form onSubmit={handleSubmit}>
                <Stack gap="md" className="p-ds-6">
                    <div>
                        <h2 id={titleId} className="text-ds-heading-md font-bold text-ds-content">
                            {provider.displayName} settings
                        </h2>
                        <p id={descriptionId} className="mt-1 text-ds-sm text-ds-content-secondary">
                            These are not secret. Saving them needs a recent sign-in, and every change is recorded.
                        </p>
                    </div>

                    {fields.map((field, index) => (
                        <FormField key={field.name} label={field.label} description={field.description}>
                            <Input
                                ref={index === 0 ? firstField : undefined}
                                value={draft[field.name] ?? ''}
                                placeholder={field.placeholder}
                                autoComplete="off"
                                spellCheck={false}
                                onChange={(event) => {
                                    const { value } = event.target;
                                    setDraft((current) => ({ ...current, [field.name]: value }));
                                }}
                            />
                        </FormField>
                    ))}

                    {error && <FieldMessage tone="error">{error}</FieldMessage>}

                    <div className="flex flex-wrap justify-end gap-ds-2">
                        <Button variant="ghost" onClick={onCancel} disabled={saving}>Cancel</Button>
                        <Button type="submit" variant="primary" loading={saving} disabled={changed.length === 0}>
                            Save settings
                        </Button>
                    </div>
                </Stack>
            </form>
        </Modal>
    );
}

export default AiServiceSettingsDialog;
