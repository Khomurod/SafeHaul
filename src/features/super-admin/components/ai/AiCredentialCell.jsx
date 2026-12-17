import React from 'react';
import { Icon, Eye, EyeOff, Loader2, ShieldAlert } from '@design-system/icons';
import { IconButton } from '@/design-system/components';
import { credentialSlotId } from '../../hooks/useRevealedCredential';
import { MASKED_PLACEHOLDER, keyWord, savedKeyFields } from './aiProviderPresentation';

/**
 * A service's key on the Services tab: masked, with Show beside it.
 *
 * The mask is a literal `********` with no relationship to the real value — not
 * its length, not its shape. Show reveals one key at a time, for 30 seconds,
 * after a recent sign-in (`useRevealedCredential`, through the page's
 * re-authentication guard); the value is ordinary text content, and nothing
 * about it is written to a `data-` attribute, a `title`, the URL or any storage.
 * A screen reader hears once that it is shown and for how long; the seconds
 * counting down are for the eye.
 *
 * Show is named for its service ("Show Groq key"), because a page of identical
 * "Show" buttons is unusable with a screen reader. While a reveal is in flight
 * the button refuses presses with `aria-disabled`, not `disabled`, so it keeps
 * the focus of the person who pressed it. A key that is saved and cannot be read
 * here has no Show: the server could not read it either.
 *
 * Without a key the cell says so on a desktop, and is left out of a phone card,
 * whose status line already says it.
 */
function KeyField({ provider, field, revealed, size }) {
    const slot = credentialSlotId(provider.id, field.name);
    const isRevealed = revealed.revealedSlot === slot;
    const isPending = revealed.pendingSlot === slot;
    const name = `${provider.displayName} ${keyWord(provider, field)}`;
    const shown = isRevealed && revealed.revealedValue !== null;

    // Inline, so a phone card's "Key" label, the key and Show share one line.
    return (
        <div className="inline-flex max-w-full items-center gap-ds-2 align-middle">
            <div className="min-w-0">
                {!isRevealed && (
                    <span className="font-mono text-ds-sm text-ds-content">{MASKED_PLACEHOLDER}</span>
                )}

                {shown && (
                    <>
                        <span className="block break-all font-mono text-ds-sm text-ds-content">
                            {revealed.revealedValue}
                        </span>
                        <span className="block text-ds-xs text-ds-content-secondary" aria-hidden="true">
                            Hides in {revealed.secondsRemaining} s
                        </span>
                    </>
                )}

                {/* Present before it speaks, so the reveal is announced once. */}
                <span role="status" className="sr-only">
                    {shown ? `${name} shown. It hides again in 30 seconds.` : ''}
                </span>

                {isRevealed && revealed.revealedValue === null && (
                    <span className="flex items-center gap-ds-1 text-ds-sm text-ds-content-secondary">
                        <Icon icon={ShieldAlert} size="sm" />
                        {revealed.unavailableReason}
                    </span>
                )}
            </div>

            {field.configured && (
                <IconButton
                    label={`${isRevealed ? 'Hide' : 'Show'} ${name}`}
                    variant="ghost"
                    size={size}
                    aria-disabled={isPending || undefined}
                    onClick={() => { if (!isPending) revealed.reveal(provider.id, field.name); }}
                >
                    {isPending && <Icon icon={Loader2} className="animate-spin" />}
                    {!isPending && <Icon icon={isRevealed ? EyeOff : Eye} />}
                </IconButton>
            )}
        </div>
    );
}

export function AiCredentialCell({ provider, revealed, size, isPhone }) {
    const fields = savedKeyFields(provider);
    if (fields.length === 0 && provider.credentialAccess !== 'unreadable') {
        return isPhone ? null : <span className="text-ds-sm text-ds-content-secondary">No key</span>;
    }
    if (fields.length === 0) {
        return <span className="font-mono text-ds-sm text-ds-content">{MASKED_PLACEHOLDER}</span>;
    }

    return (
        <div className="inline-flex min-w-0 max-w-full flex-col gap-ds-1 align-middle">
            {fields.map((field) => (
                <KeyField key={field.name} provider={provider} field={field} revealed={revealed} size={size} />
            ))}
        </div>
    );
}

export default AiCredentialCell;
