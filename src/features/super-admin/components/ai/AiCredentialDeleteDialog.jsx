import React, { useState } from 'react';
import { FormField, Input } from '@/design-system/components';
import { ConfirmDialog } from '@design-system/patterns';

import { keyWord } from './aiProviderPresentation';

/**
 * Typed-confirmation delete for one AI service's key, from the service's
 * "More" menu on AI Integrations → Services.
 *
 * Built on the approved `ConfirmDialog`, so focus trapping, focus restoration,
 * Escape handling and the double-activation guard are the ones the rest of the
 * application already uses.
 *
 * The operator must type the service's name. The server re-checks that string,
 * so the guard is not merely a UI affordance — a scripted call without it is
 * refused too.
 */
export function AiCredentialDeleteDialog({ provider, field, onConfirm, onCancel, loading, error }) {
    const [typed, setTyped] = useState('');
    const matches = typed.trim() === provider.displayName;
    const word = keyWord(provider, field);

    return (
        <ConfirmDialog
            title={`Delete the ${provider.displayName} ${word}?`}
            description={
                `Every saved copy of the ${word} is destroyed, and jobs skip ${provider.displayName} until `
                + `a new ${word} is added. The change is recorded, without the ${word}.`
            }
            tone="danger"
            confirmLabel={matches ? `Delete ${word}` : 'Type the service name to continue'}
            cancelLabel={`Keep ${word}`}
            loading={loading}
            error={error}
            onConfirm={matches ? () => onConfirm(typed.trim()) : () => {}}
            onCancel={onCancel}
        >
            <FormField
                label={`Type "${provider.displayName}" to confirm`}
                description="The server checks this too, so it cannot be skipped."
                required
            >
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

export default AiCredentialDeleteDialog;
