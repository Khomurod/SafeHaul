import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Icon, RefreshCw, Trash2 } from '@design-system/icons';

import { Badge, Button, Card, FieldMessage, IconButton } from '@/design-system/components';
import { Stack } from '@/design-system/layouts';
import { EmptyState, ErrorState, LoadingState } from '@design-system/patterns';
import { useToast } from '@shared/components/feedback';

import {
    deleteMediaCredential,
    describeImageSourceError,
    isReauthCancelled,
    listMediaProviders,
    saveMediaCredential,
} from '../../services/blogPosts';
import { AiCredentialModal } from '../ai/AiCredentialModal';
import { ImageSourceKeyDeleteDialog } from './ImageSourceKeyDeleteDialog';

const keyId = (provider, field) => `${provider.id}.${field.name}`;

/**
 * Blog Posts → Image sources: where each article's picture comes from (Pexels,
 * Unsplash, Openverse, in the order they are tried) and the keys they need.
 * They are not AI providers, so they live with the blog, not on AI Integrations.
 *
 * The card owns its state, as `AiModelVersionsCard` does on AI Integrations: it
 * loads its own list, once when the page opens and again after a key changes,
 * and never on a timer. Saving and deleting a key go through the view's
 * `runGuarded`, so a stale session gets the page's one re-authentication prompt.
 *
 * Keys are never shown: the list carries `********` for a stored key, and there
 * is no reveal for these keys. Add and Replace use the AI keys' dialog
 * (`../ai/AiCredentialModal`), whose words fit any key kept in Secret Manager —
 * a change to it reaches this card too. Delete has its own dialog
 * (`./ImageSourceKeyDeleteDialog`), because the AI dialog's words are about the
 * AI router and a server-checked name, neither of which is true here.
 *
 * `onKeysChanged`, when given, hears of each key added, replaced or deleted:
 * Pictures of older articles, below it, says whether a key is set.
 */
export function BlogImageSourcesCard({ runGuarded, onKeysChanged }) {
    const { showSuccess } = useToast();
    const headingId = useId();

    // `null` until the first answer, so a failed reload keeps the rows already
    // on screen instead of replacing them with an error.
    const [sources, setSources] = useState(null);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState(null);
    const [keyModal, setKeyModal] = useState(null);
    const [deleteTarget, setDeleteTarget] = useState(null);
    const [deleting, setDeleting] = useState(false);
    const [deleteError, setDeleteError] = useState(null);

    /** Each key's Add/Replace button, by `keyId`. */
    const keyButtons = useRef(new Map());
    /** The key whose Delete went with the reload; its button takes focus if nothing has it. */
    const focusAfterReload = useRef(null);

    /**
     * The newest list request. A save's reload and a delete's reload can overlap,
     * and the older one may answer last: its rows, error and loading state are
     * then dropped, so it cannot bring back a key that was just deleted.
     */
    const latestLoad = useRef(0);

    const load = useCallback(async () => {
        const request = ++latestLoad.current;
        setLoading(true);
        setLoadError(null);
        try {
            const result = await listMediaProviders();
            if (request !== latestLoad.current) return true;
            setSources(result.providers || []);
            return true;
        } catch (error) {
            if (request !== latestLoad.current) return false;
            setLoadError(describeImageSourceError(error, 'The image sources could not be loaded.'));
            return false;
        } finally {
            if (request === latestLoad.current) setLoading(false);
        }
    }, []);

    useEffect(() => { load(); }, [load]);

    // After the commit that removed a deleted key's Delete button: focus on
    // <body> means it went with that button, so it moves to the key's own
    // button, which now reads Add. Focus anywhere else is left where it is.
    useEffect(() => {
        const key = focusAfterReload.current;
        if (!key) return;
        focusAfterReload.current = null;
        if (!document.activeElement || document.activeElement === document.body) {
            keyButtons.current.get(key)?.focus();
        }
    }, [sources]);

    // Not caught: the dialog shows the failure and stays open, as on AI Integrations.
    const handleSaveKey = useCallback(async (value) => {
        const { provider, field, mode } = keyModal;
        await runGuarded(() => saveMediaCredential(provider.id, field.name, value));
        setKeyModal(null);
        showSuccess(`${provider.displayName} ${field.label.toLowerCase()} ${mode === 'add' ? 'added' : 'replaced'}.`);
        onKeysChanged?.();
        await load();
    }, [keyModal, load, onKeysChanged, runGuarded, showSuccess]);

    const handleDelete = useCallback(async () => {
        setDeleting(true);
        setDeleteError(null);
        try {
            const { provider, field } = deleteTarget;
            await runGuarded(() => deleteMediaCredential(provider.id, field.name));
            setDeleteTarget(null);
            showSuccess(`${provider.displayName} ${field.label.toLowerCase()} deleted.`);
            onKeysChanged?.();
            focusAfterReload.current = keyId(provider, field);
            // A failed reload keeps the old rows, Delete included: nothing to move.
            if (!await load()) focusAfterReload.current = null;
        } catch (error) {
            if (isReauthCancelled(error)) return;
            setDeleteError(describeImageSourceError(error, 'That key could not be deleted.'));
        } finally {
            setDeleting(false);
        }
    }, [deleteTarget, load, onKeysChanged, runGuarded, showSuccess]);

    const retry = (
        <Button variant="secondary" onClick={load} loading={loading}>
            <Icon icon={RefreshCw} size="sm" /> Try again
        </Button>
    );

    let content;
    if (sources === null && loading) {
        content = <LoadingState surface="bare" headingLevel={4} title="Loading image sources" />;
    } else if (sources === null) {
        content = (
            <ErrorState surface="bare" headingLevel={4} title={loadError} actions={retry} />
        );
    } else if (sources.length === 0) {
        content = (
            <EmptyState
                surface="bare"
                headingLevel={4}
                title="No image sources are listed."
                description="Articles use an approved SafeHaul illustration."
                actions={retry}
            />
        );
    } else {
        content = (
            <>
                {loadError && (
                    <div className="flex flex-wrap items-center gap-ds-2">
                        <FieldMessage tone="error">{loadError}</FieldMessage>
                        {retry}
                    </div>
                )}
                <ul aria-label="Image sources" className="space-y-ds-3">
                    {sources.map((provider) => (
                        <li key={provider.id} className="border-t border-ds-border pt-ds-3 first:border-0 first:pt-0">
                            <Stack gap="sm">
                                <div className="flex items-start justify-between gap-ds-2">
                                    <div>
                                        <h4 className="font-semibold text-ds-content">{provider.displayName}</h4>
                                        <span className="text-ds-xs text-ds-content-secondary">
                                            Priority {provider.priority}
                                        </span>
                                    </div>
                                    <Badge tone={provider.configured ? 'success' : 'warning'}>
                                        {provider.configured ? 'Available' : 'Not configured'}
                                    </Badge>
                                </div>

                                <p className="text-ds-xs text-ds-content-secondary">
                                    {provider.requiresCredential
                                        ? 'Requires an API credential.'
                                        : 'Works without a credential; a token raises the rate limit.'}
                                    {' '}
                                    {provider.allowsHosting
                                        ? 'Images may be hosted by SafeHaul.'
                                        : 'Images must be hotlinked, per the provider terms.'}
                                </p>

                                {provider.credentialFields.map((field) => (
                                    <div key={field.name} className="flex flex-wrap items-center justify-between gap-ds-2">
                                        <span className="text-ds-sm text-ds-content-secondary">
                                            {field.label}: <span className="font-mono">{field.configured ? field.maskedValue : 'none'}</span>
                                        </span>
                                        {/* `ml-auto`: on its own line, on a phone, it stays at the right. */}
                                        <div className="ml-auto flex gap-ds-1">
                                            <Button
                                                ref={(node) => {
                                                    if (node) keyButtons.current.set(keyId(provider, field), node);
                                                    else keyButtons.current.delete(keyId(provider, field));
                                                }}
                                                size="sm"
                                                variant="secondary"
                                                onClick={() => setKeyModal({
                                                    provider,
                                                    field,
                                                    mode: field.configured ? 'replace' : 'add',
                                                })}
                                            >
                                                {field.configured ? 'Replace' : 'Add'}
                                                {/* Three rows of "Add" are one name to a screen reader. */}
                                                <span className="ds-visually-hidden"> {provider.displayName} {field.label}</span>
                                            </Button>
                                            {/* The one look of a row delete, named for the key. */}
                                            {field.configured && (
                                                <IconButton
                                                    size="sm"
                                                    variant="ghost"
                                                    label={`Delete ${provider.displayName} ${field.label}`}
                                                    onClick={() => {
                                                        setDeleteError(null);
                                                        setDeleteTarget({ provider, field });
                                                    }}
                                                >
                                                    <Icon icon={Trash2} className="text-ds-status-danger-fg" />
                                                </IconButton>
                                            )}
                                        </div>
                                    </div>
                                ))}
                            </Stack>
                        </li>
                    ))}
                </ul>
            </>
        );
    }

    return (
        <>
            <Card padding="md" aria-labelledby={headingId}>
                <Stack gap="md">
                    <div>
                        <h3 id={headingId} className="text-ds-sm font-semibold text-ds-content">Image sources</h3>
                        <p className="mt-1 text-ds-sm text-ds-content-secondary">
                            Where each article&rsquo;s picture comes from. The sources below are tried in
                            order, and every picture keeps its source, creator, licence and attribution. When
                            no source has a usable picture, the article uses an approved SafeHaul illustration
                            rather than an unlicensed image.
                        </p>
                    </div>
                    {content}
                </Stack>
            </Card>

            {keyModal && (
                <AiCredentialModal
                    provider={keyModal.provider}
                    field={keyModal.field}
                    mode={keyModal.mode}
                    onSubmit={handleSaveKey}
                    onCancel={() => setKeyModal(null)}
                />
            )}

            {deleteTarget && (
                <ImageSourceKeyDeleteDialog
                    provider={deleteTarget.provider}
                    loading={deleting}
                    error={deleteError}
                    onConfirm={handleDelete}
                    onCancel={() => { setDeleteTarget(null); setDeleteError(null); }}
                />
            )}
        </>
    );
}

export default BlogImageSourcesCard;
