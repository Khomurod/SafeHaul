import React, { useState } from 'react';
import { FormField, Input } from '@/design-system/components';
import { ConfirmDialog } from '@design-system/patterns';

/**
 * What deleting one image source's key changes, in the operator's words.
 *
 * Pexels and Unsplash are skipped without a key (`findLicensedImage`), so the
 * next article takes its picture further down the list or gets the approved
 * illustration. Openverse answers without one, at its lower anonymous limit.
 * A published article keeps its picture either way: the page shows the
 * picture's own address, which needs no key.
 */
function consequence(provider) {
    const kept = 'Articles already published keep their pictures. The deletion is recorded in the '
        + 'audit history, without the key.';
    if (!provider.requiresCredential) {
        return `Every stored version of this key is destroyed. ${provider.displayName} keeps working `
            + `without it, with a lower limit on requests. ${kept}`;
    }
    return `Every stored version of this key is destroyed, and new articles stop taking pictures from `
        + `${provider.displayName}: they take one from the next image source, or use an approved SafeHaul `
        + `illustration. ${kept}`;
}

/**
 * Typed-confirmation delete for one image source's key (Blog Posts → Image
 * sources).
 *
 * The shape of the AI keys' dialog (`../ai/AiCredentialDeleteDialog.jsx`), in
 * its own words, because the facts differ. Deleting this key changes where
 * pictures come from, not which AI answers; and `deleteMediaCredential` takes
 * no typed name, so nothing here says the server checks one. Typing the name
 * guards against deleting the wrong key from three rows that look alike.
 *
 * Built on the approved `ConfirmDialog`: its focus trap, focus restoration,
 * Escape handling and double-activation guard.
 */
export function ImageSourceKeyDeleteDialog({ provider, onConfirm, onCancel, loading, error }) {
    const [typed, setTyped] = useState('');
    const matches = typed.trim() === provider.displayName;

    return (
        <ConfirmDialog
            title={`Delete the ${provider.displayName} key?`}
            description={consequence(provider)}
            tone="danger"
            confirmLabel={matches ? 'Delete key' : 'Type the source name to continue'}
            cancelLabel="Keep key"
            loading={loading}
            error={error}
            onConfirm={matches ? onConfirm : () => {}}
            onCancel={onCancel}
        >
            <FormField label={`Type "${provider.displayName}" to confirm`} required>
                <Input
                    value={typed}
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(event) => setTyped(event.target.value)}
                />
            </FormField>
        </ConfirmDialog>
    );
}

export default ImageSourceKeyDeleteDialog;
