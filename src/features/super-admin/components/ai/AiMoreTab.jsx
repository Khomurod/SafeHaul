import React, { useId } from 'react';
import { Icon, Image } from '@design-system/icons';

import { Badge, Button, Card } from '@/design-system/components';
import { ResponsiveGrid, Stack } from '@/design-system/layouts';
import { useIsMobile } from '@shared/hooks/useIsMobile';

import { SUPER_ADMIN_VIEWS } from '../../config/views';
import { ScreenLink } from '../ScreenLink';
import { AiKeyHandlingCard } from './AiKeyHandlingCard';
import {
    describeKeyAccess,
    describeKeyAccessRun,
    describeModelNames,
    describeModelNamesRun,
    missingModelNames,
} from './aiChecksPresentation';
import { formatMoment } from './aiProviderPresentation';

/** A check's card: what it asks, its button, and its last answer under it. */
function CheckCard({ title, description, action, running, onRun, size, children }) {
    const headingId = useId();
    return (
        <Card padding="md" aria-labelledby={headingId}>
            <Stack gap="sm">
                <h3 id={headingId} className="text-ds-heading-sm font-semibold text-ds-content">{title}</h3>
                <p className="text-ds-body text-ds-content-secondary">{description}</p>
                <div>
                    <Button
                        variant="secondary"
                        size={size}
                        className="max-md:w-full"
                        aria-disabled={running || undefined}
                        onClick={onRun}
                    >
                        {running ? 'Checking…' : action}
                    </Button>
                </div>
                {children}
            </Stack>
        </Card>
    );
}

/** What the last run found, then when it ran: the page does not poll, so "just now" would soon be untrue. */
function RunLine({ at, text }) {
    const when = formatMoment(at);
    return (
        <p className="text-ds-sm text-ds-content">
            {text}
            {when && <span className="text-ds-content-secondary">{` Checked at ${when}.`}</span>}
        </p>
    );
}

/** Each service's answer to Check model names, with the names it no longer offers. */
function ModelNamesAnswer({ answer }) {
    return (
        <>
            <RunLine at={answer.at} text={describeModelNamesRun(answer.result).text} />
            <ul className="flex flex-col gap-ds-2">
                {(answer.result?.providers || []).map((entry) => {
                    const state = describeModelNames(entry);
                    return (
                        <li key={entry.providerId} className="flex flex-col gap-ds-1 text-ds-sm">
                            <span className="flex flex-wrap items-center gap-ds-2">
                                <span className="font-semibold text-ds-content">{entry.displayName}</span>
                                <Badge tone={state.tone}>{state.label}</Badge>
                            </span>
                            {missingModelNames(entry).map(({ model, use }) => (
                                <span key={model} className="text-ds-xs text-ds-content-secondary">
                                    <span className="break-all font-mono">{model}</span>
                                    {use ? ` (${use})` : ''}
                                </span>
                            ))}
                        </li>
                    );
                })}
            </ul>
        </>
    );
}

/** Each generation's answer to Check key access, the 1st first: the account it runs as, and each key it could not read. */
function KeyAccessAnswer({ answer }) {
    const generations = [...(answer.result?.generations || [])]
        .sort((a, b) => String(a.generation).localeCompare(String(b.generation)));
    return (
        <>
            <RunLine at={answer.at} text={describeKeyAccessRun(answer.result).text} />
            <ul className="flex flex-col gap-ds-3">
                {generations.map((entry) => {
                    const state = describeKeyAccess(entry);
                    return (
                        <li key={entry.generation} className="flex flex-col gap-ds-1 text-ds-sm">
                            <span className="flex flex-wrap items-center gap-ds-2">
                                <span className="font-semibold text-ds-content">{state.label}</span>
                                <Badge tone={state.tone}>{state.badge}</Badge>
                            </span>
                            <span className="text-ds-xs text-ds-content-secondary">{state.summary}</span>
                            {state.account && (
                                <span className="text-ds-xs text-ds-content-secondary">
                                    Running as <span className="break-all">{state.account}</span>
                                </span>
                            )}
                            {state.unreadable.map((key) => (
                                <span key={key.key} className="text-ds-xs text-ds-content-secondary">
                                    {key.name}: <span className="break-all font-mono">{key.secretId}</span>, {key.reason}
                                </span>
                            ))}
                        </li>
                    );
                })}
            </ul>
        </>
    );
}

/**
 * AI Integrations → More: the two checks a person runs by hand, how keys are
 * protected, and where the blog's image sources went.
 *
 *  - **Check model names** asks each service whether the model names SafeHaul
 *    uses still exist (`diagnoseAiModelPins`): a name is only a string until a
 *    request is made with it, so nothing else notices a service retiring one.
 *  - **Check key access** asks both generations of SafeHaul's server functions
 *    whether they can read every saved key, and names the account each runs as
 *    (`diagnoseAiCredentialAccess`). They run as different Google accounts, so
 *    a grant made to one leaves the other refused; one answer proves nothing.
 *    CDL auto-fill is 1st generation; this console, the E-Doc assistant and the
 *    blog are 2nd.
 *
 * The checks and their last answers are the page's (`useAiChecks`), so a look at
 * another tab keeps them. On a phone each card is a row of its own and each
 * button a 44px target across it.
 *
 * @param {object} props
 * @param {ReturnType<import('../../hooks/useAiChecks').useAiChecks>} props.checks
 */
export function AiMoreTab({ checks }) {
    const size = useIsMobile() ? 'md' : 'sm';
    return (
        <Stack gap="lg">
            <ResponsiveGrid minItemWidth="18rem">
                <CheckCard
                    title="Check model names"
                    description="Asks each service whether the models SafeHaul uses still exist. Handy after a service renames or retires a model."
                    action="Check model names"
                    running={checks.checkingModelNames}
                    onRun={checks.checkModelNames}
                    size={size}
                >
                    {checks.modelNames && <ModelNamesAnswer answer={checks.modelNames} />}
                </CheckCard>

                <CheckCard
                    title="Check key access"
                    description="Makes sure SafeHaul can still read every saved key, without showing any of them. Both generations of SafeHaul's server functions are asked: each runs as its own Google account."
                    action="Check key access"
                    running={checks.checkingKeyAccess}
                    onRun={checks.checkKeyAccess}
                    size={size}
                >
                    {checks.keyAccess && <KeyAccessAnswer answer={checks.keyAccess} />}
                </CheckCard>

                <AiKeyHandlingCard />
            </ResponsiveGrid>

            <Card padding="sm">
                <p className="flex flex-wrap items-center gap-ds-2 text-ds-body text-ds-content">
                    <Icon icon={Image} size="lg" className="text-ds-content-secondary" />
                    <span>Image sources for the blog are now in Blog Posts.</span>
                    <ScreenLink view={SUPER_ADMIN_VIEWS.BLOG_POSTS}>Open Blog Posts</ScreenLink>
                </p>
            </Card>
        </Stack>
    );
}

export default AiMoreTab;
