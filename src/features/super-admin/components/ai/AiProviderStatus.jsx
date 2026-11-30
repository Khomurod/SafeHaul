import React from 'react';
import { AlertTriangle, Icon, Image, Type } from '@design-system/icons';
import { Badge } from '@/design-system/components';
import { describeProviderState, serviceAbilities } from './aiProviderPresentation';

/**
 * A service's name on the Services tab and, as chips, the kinds of SafeHaul's
 * work it can do (`serviceAbilities`): the row's header, and a phone card's
 * title.
 */
export function AiServiceName({ provider, jobs }) {
    const { photos, text } = serviceAbilities(provider, jobs);
    return (
        <div className="flex min-w-0 flex-col items-start gap-ds-1">
            <span className="font-semibold text-ds-content [overflow-wrap:anywhere] max-md:text-ds-heading-sm">
                {provider.displayName}
            </span>
            {(photos || text) && (
                <span className="flex flex-wrap gap-ds-1">
                    <span className="sr-only">Can do:</span>
                    {photos && <Badge tone="neutral" icon={Image}>Photos</Badge>}
                    {text && <Badge tone="neutral" icon={Type}>Text</Badge>}
                </span>
            )}
        </div>
    );
}

/**
 * A service's status on the Services tab: one badge and one plain line under
 * it, side by side on a phone card. A line that is a problem to act on (a key
 * that cannot be read, photos failing while text works) leads with the warning
 * glyph and takes the danger text colour, so it is never colour alone.
 *
 * The words come from `describeProviderState` (`./aiProviderPresentation.js`),
 * which keeps this file to components only: Fast Refresh can then swap it
 * without remounting the page and losing a shown key's countdown.
 */
export function AiProviderStatus({ provider, jobs, testing }) {
    const state = describeProviderState(provider, { jobs, testing });

    return (
        <div className="flex min-w-0 flex-col items-start gap-ds-1 max-md:flex-row max-md:flex-wrap max-md:items-center max-md:gap-x-ds-2">
            <Badge tone={state.tone}>{state.label}</Badge>
            {state.alert ? (
                <span className="flex min-w-0 items-start gap-ds-1 text-ds-sm text-ds-status-danger-fg">
                    <Icon icon={AlertTriangle} size="sm" className="mt-0.5 shrink-0" />
                    <span className="min-w-0">{state.detail}</span>
                </span>
            ) : (
                <span className="min-w-0 text-ds-sm text-ds-content-secondary">{state.detail}</span>
            )}
        </div>
    );
}

/**
 * A test's result per kind of work, as one sentence: the row detail under the
 * service (`DataTable`'s `getRowDetail`), whose tone and glyph the table draws.
 * `run` is `describeTestRun`'s answer; `message` stands in when the test tried
 * nothing it could report on.
 */
export function AiTestResult({ lead, run, message }) {
    return (
        <span>
            <span className="font-semibold">{lead}</span>
            {' '}
            {run ? run.lines.map((line, index) => (
                <React.Fragment key={line.id}>
                    {index > 0 && '; '}
                    {line.name} {line.word}
                    {line.detail && ` (${line.detail})`}
                </React.Fragment>
            )) : message}
            {run && '.'}
        </span>
    );
}

export default AiProviderStatus;
