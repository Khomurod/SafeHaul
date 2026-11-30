import React, { useId } from 'react';
import { Icon, ArrowRight } from '@design-system/icons';

import { Badge, Button, FieldDisplay } from '@/design-system/components';
import { Stack } from '@/design-system/layouts';
import { Modal } from '@design-system/patterns';

import { describeAttempt, describeNeeds, describeNextStep, formatDuration } from './aiLogPresentation';

/**
 * One AI request of the Log, opened: its result, the service that answered, and
 * every service tried, in order, with why each one did not answer.
 *
 * The log once kept one line per request, so "the licence read failed" was the
 * whole story: which services were tried, in what order, and why each declined
 * existed only inside an error string nobody saw. Each request now carries that
 * timeline, and this is where it is read.
 *
 * Built on the approved `Modal`, which owns focus trapping, focus restoration
 * and Escape: a log's details are easy to get wrong for keyboard users, and this
 * borrows a solution already proven here. `scroll="body"` keeps the header and
 * Close in view while a long timeline scrolls between them.
 *
 * Everything shown is metadata. A request record holds no prompt, answer, image
 * or extracted field to show, by construction in
 * `functions/ai/telemetry/record.js`, not by omission here.
 *
 * @param {object} props
 * @param {object} props.row the request as the Log describes it (`describeLogEntry`)
 * @param {(id: string) => string} props.nameOf a service's name from its id
 * @param {() => void} props.onClose
 */
export function AiTransactionModal({ row, nameOf, onClose }) {
    const headingId = useId();
    const timelineId = useId();
    const { entry, work, result } = row;
    const attempts = Array.isArray(entry.attempts) ? entry.attempts : [];
    const answeredBy = entry.outcome === 'success' && entry.providerId
        ? `${nameOf(entry.providerId)}${entry.model ? ` · ${entry.model}` : ''}`
        : 'No service answered';

    return (
        <Modal labelledBy={headingId} onClose={onClose} size="2xl" scroll="body">
            <header className="shrink-0 border-b border-ds-border-subtle p-ds-5">
                <h2 id={headingId} className="text-ds-heading-sm font-bold text-ds-content">{work.job}</h2>
                <p className="mt-ds-1 text-ds-sm text-ds-content-secondary">
                    {[work.step, row.time || 'Time unknown', `Took\u00a0${row.took}`].filter(Boolean).join(' · ')}
                </p>
            </header>

            {/* The part that scrolls, between a header and a footer that
                stay put: named, and a Tab stop, so a keyboard can scroll it. */}
            <div
                role="region"
                aria-label="Request details"
                tabIndex={0}
                className="min-h-0 flex-1 overflow-y-auto p-ds-5 focus-visible:outline-none focus-visible:shadow-ds-focus"
            >
                <Stack gap="md">
                    <div className="grid grid-cols-1 gap-ds-3 sm:grid-cols-2">
                        <FieldDisplay label="Result">
                            <span className="flex flex-col items-start gap-ds-1">
                                <Badge tone={result.tone}>{result.label}</Badge>
                                {result.note && <span className="text-ds-sm text-ds-content-secondary">{result.note}</span>}
                            </span>
                        </FieldDisplay>
                        <FieldDisplay label="Answered by">{answeredBy}</FieldDisplay>
                        <FieldDisplay label="Needed">{describeNeeds(entry.requiredCapabilities) || '—'}</FieldDisplay>
                        <FieldDisplay label="What was sent">
                            {/* Its shape, never its content: `describeTaskInput` on the server. */}
                            {entry.inputSummary || '—'}
                        </FieldDisplay>
                    </div>

                    <section aria-labelledby={timelineId}>
                        <h3 id={timelineId} className="mb-ds-2 text-ds-sm font-bold text-ds-content">
                            Services tried, in order
                        </h3>

                        {attempts.length === 0 ? (
                            <p className="text-ds-sm text-ds-content-secondary">No service was tried for this request.</p>
                        ) : (
                            <ol className="space-y-ds-2">
                                {attempts.map((attempt, index) => {
                                    const state = describeAttempt(attempt);
                                    return (
                                        <li
                                            key={`${attempt.providerId}-${attempt.attemptNumber ?? index}`}
                                            className="rounded-ds-md border border-ds-border-subtle bg-ds-surface-subtle p-ds-3"
                                        >
                                            <div className="flex flex-wrap items-center gap-ds-2">
                                                <span className="text-ds-sm font-bold text-ds-content">
                                                    {index + 1}. {nameOf(attempt.providerId)}
                                                </span>
                                                <Badge tone={state.tone}>{state.label}</Badge>
                                                {state.detail && (
                                                    <span className="text-ds-sm text-ds-content-secondary">{state.detail}</span>
                                                )}
                                            </div>

                                            <dl className="mt-ds-2 flex flex-wrap gap-x-ds-4 gap-y-ds-1 text-ds-xs text-ds-content-secondary">
                                                {attempt.probe && <MetaItem term="Check" value={attempt.probe} />}
                                                {attempt.model && <MetaItem term="Model" value={attempt.model} />}
                                                {Number.isFinite(attempt.latencyMs) && (
                                                    <MetaItem term="Took" value={formatDuration(attempt.latencyMs)} />
                                                )}
                                                {Number.isFinite(attempt.httpStatus) && (
                                                    <MetaItem term="HTTP" value={String(attempt.httpStatus)} />
                                                )}
                                                {attempt.vendorCode && <MetaItem term="Error code" value={attempt.vendorCode} />}
                                                {Number.isFinite(attempt.retryAfterMs) && (
                                                    <MetaItem term="Asked to wait" value={formatDuration(attempt.retryAfterMs)} />
                                                )}
                                                {typeof attempt.schemaValid === 'boolean' && (
                                                    <MetaItem term="SafeHaul's checks" value={attempt.schemaValid ? 'passed' : 'failed'} />
                                                )}
                                                {Number.isFinite(attempt.inputTokens) && (
                                                    <MetaItem
                                                        term="Tokens"
                                                        value={`${attempt.inputTokens} in / ${attempt.outputTokens ?? '—'} out`}
                                                    />
                                                )}
                                            </dl>

                                            {attempt.nextProviderId && (
                                                <p className="mt-ds-2 flex items-center gap-ds-1 text-ds-xs text-ds-content-secondary">
                                                    <Icon icon={ArrowRight} size="xs" />
                                                    {describeNextStep(attempts, index, nameOf)}
                                                </p>
                                            )}
                                        </li>
                                    );
                                })}
                            </ol>
                        )}
                    </section>

                    {/* So a Cloud Logging line and this request can be matched up by an engineer. */}
                    {entry.transactionId && (
                        <FieldDisplay label="Request ID">
                            <code className="text-ds-xs">{entry.transactionId}</code>
                        </FieldDisplay>
                    )}
                </Stack>
            </div>

            <footer className="flex shrink-0 justify-end border-t border-ds-border-subtle p-ds-4">
                <Button variant="secondary" onClick={onClose}>Close</Button>
            </footer>
        </Modal>
    );
}

/** One term and its value; a `<div>` is the one wrapper a `<dl>` allows around them. */
function MetaItem({ term, value }) {
    return (
        <div className="flex gap-ds-1">
            <dt className="font-bold">{term}:</dt>
            <dd>{value}</dd>
        </div>
    );
}

export default AiTransactionModal;
