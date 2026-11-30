/**
 * The dialogs of the AI Integrations screen: a key's Add and Replace, the
 * typed-back key deletion, a service's Settings, and the re-authentication
 * prompt that `useReauthGuard` builds. Their state is the page's
 * (`useAiServices`), so each opens over whichever tab asked for it.
 */

import React from 'react';
import { AiCredentialModal } from './AiCredentialModal';
import { AiCredentialDeleteDialog } from './AiCredentialDeleteDialog';
import { AiServiceSettingsDialog } from './AiServiceSettingsDialog';

export function AiIntegrationsModals({ services, reauthPrompt }) {
    const { credentialModal, deleteTarget, settingsTarget } = services;
    return (
        <>
            {credentialModal && (
                <AiCredentialModal
                    provider={credentialModal.provider}
                    field={credentialModal.field}
                    mode={credentialModal.mode}
                    onSubmit={services.handleSaveCredential}
                    onCancel={services.closeKey}
                />
            )}

            {deleteTarget && (
                <AiCredentialDeleteDialog
                    provider={deleteTarget.provider}
                    field={deleteTarget.field}
                    loading={services.deleting}
                    error={services.deleteError}
                    onConfirm={services.handleDelete}
                    onCancel={services.closeDelete}
                />
            )}

            {settingsTarget && (
                <AiServiceSettingsDialog
                    provider={settingsTarget}
                    onSubmit={services.handleSaveSettings}
                    onCancel={services.closeSettings}
                />
            )}

            {reauthPrompt}
        </>
    );
}
