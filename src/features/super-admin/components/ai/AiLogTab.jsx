import React, { useCallback, useMemo, useState } from 'react';
import { Icon, Inbox, RefreshCw } from '@design-system/icons';

import {
    Badge,
    Button,
    Card,
    DataTable,
    FieldMessage,
    FormField,
    Input,
    Select,
    defineTableColumns,
} from '@/design-system/components';
import { ListToolbar } from '@/design-system/patterns';

import { useAiLog } from '../../hooks/useAiLog';
import { AiTransactionModal } from './AiTransactionModal';
import { describeLogEntry, indexJobsByTask } from './aiLogPresentation';
import { LOG_RESULTS, countFilters, isNarrowed, jobChoices } from './aiLogQuery';

const NO_JOBS = Object.freeze([]);

/**
 * The table's columns, the job first: it names the request, so on a tablet,
 * where the table is wider than the space beside the menu and scrolls
 * sideways, it is the column that stays pinned. On a phone each request is a
 * card: its job, then its time, service and duration, then its result.
 */
const COLUMNS = defineTableColumns([
    {
        key: 'job',
        header: 'Job',
        width: '2xl',
        rowHeader: true,
        render: (row) => (
            <span className="flex flex-col">
                <span className="font-medium text-ds-content">{row.work.job}</span>
                {row.work.step && <span className="text-ds-xs text-ds-content-secondary">{row.work.step}</span>}
            </span>
        ),
    },
    {
        key: 'time',
        header: 'Time',
        width: 'md',
        mobileRole: 'meta',
        render: (row) => <span className="text-ds-sm">{row.time || 'Time unknown'}</span>,
    },
    {
        key: 'service',
        header: 'Service',
        width: 'lg',
        mobileRole: 'meta',
        render: (row) => row.services,
    },
    {
        key: 'result',
        header: 'Result',
        // `xl`: the badge does not wrap ("Done by backup"), and the line under it
        // should not be squeezed into a word a line.
        width: 'xl',
        mobileRole: 'line',
        render: (row) => (
            <span className="flex flex-col items-start gap-ds-1">
                <Badge tone={row.result.tone}>{row.result.label}</Badge>
                {row.result.note && <span className="text-ds-xs text-ds-content-secondary">{row.result.note}</span>}
            </span>
        ),
    },
    {
        key: 'took',
        header: 'Took',
        align: 'end',
        width: 'xs',
        mobileRole: 'meta',
        mobileLabel: 'Took',
        render: (row) => row.took,
    },
]);

/**
 * AI Integrations → Log: every AI request SafeHaul made in the last 30 days, one
 * row each: when, for which job, which service answered or was tried, the
 * result (Done, Done by backup, Failed) and how long it took. Activating a row
 * opens its details: each service tried, in order, and why it did not answer.
 *
 * A list page in its tab (`ListToolbar` in the card's top strip): the result as
 * segments, a search, and behind Filters the job, the service and the dates
 * (`aiLogQuery.js` says which the server applies and which narrow its answer
 * here). The jobs' names come from the page's list (`routing.jobs`); while it
 * is missing, each request says what it was in its own words.
 *
 * `ai_telemetry` is server-only in the security rules, so every read goes
 * through the `listAiTelemetry` callable (`useAiLog`); none is made until this
 * tab opens.
 *
 * @param {object} props
 * @param {Array<{id: string, displayName: string}>} [props.providers] the services, for their names and the Service filter
 * @param {object|null} [props.routing] the page's routing, whose `jobs` name each request's job
 */
export function AiLogTab({ providers = [], routing = null }) {
    const jobs = routing?.jobs || NO_JOBS;
    const log = useAiLog(jobs);
    const [filtersOpen, setFiltersOpen] = useState(false);
    const [selected, setSelected] = useState(null);

    const names = useMemo(() => new Map(providers.map((provider) => [provider.id, provider.displayName])), [providers]);
    const nameOf = useCallback((id) => names.get(id) || id, [names]);
    const jobsByTask = useMemo(() => indexJobsByTask(jobs), [jobs]);
    const rows = useMemo(
        () => log.rows.map((entry) => describeLogEntry(entry, { jobsByTask, nameOf })),
        [log.rows, jobsByTask, nameOf],
    );
    const services = useMemo(
        () => [...providers].sort((a, b) => nameOf(a.id).localeCompare(nameOf(b.id))),
        [providers, nameOf],
    );

    const { filters, update } = log;
    const narrowed = isNarrowed(filters);

    return (
        <Card padding="none">
            <ListToolbar
                segments={{
                    ariaLabel: 'Result',
                    items: LOG_RESULTS,
                    value: filters.result,
                    onChange: (result) => update({ result }),
                }}
                search={{
                    label: 'Search the log',
                    placeholder: 'Model, error code or request ID',
                    value: filters.search,
                    onChange: (search) => update({ search }),
                }}
                filters={{
                    open: filtersOpen,
                    onOpenChange: setFiltersOpen,
                    activeCount: countFilters(filters),
                    onClear: log.clearFilters,
                    children: (
                        <>
                            <FormField label="Job">
                                <Select value={filters.jobId} onChange={(event) => update({ jobId: event.target.value })}>
                                    <option value="">Any job</option>
                                    {jobChoices(jobs).map(({ value, label }) => (
                                        <option key={value} value={value}>{label}</option>
                                    ))}
                                </Select>
                            </FormField>

                            <FormField label="Service">
                                <Select value={filters.providerId} onChange={(event) => update({ providerId: event.target.value })}>
                                    <option value="">Any service</option>
                                    {services.map((service) => (
                                        <option key={service.id} value={service.id}>{service.displayName}</option>
                                    ))}
                                </Select>
                            </FormField>

                            {/* No DatePicker exists in the design system; `type="date"`
                                inside a FormField is the shipped precedent. */}
                            <FormField label="From">
                                <Input type="date" value={filters.from} onChange={(event) => update({ from: event.target.value })} />
                            </FormField>

                            <FormField label="To">
                                <Input type="date" value={filters.to} onChange={(event) => update({ to: event.target.value })} />
                            </FormField>
                        </>
                    ),
                }}
                actions={(
                    // Not `loading`, which disables the button and drops the
                    // focus of the person who pressed it: it refuses a press
                    // while a read runs, and the table shows the read.
                    <Button
                        variant="secondary"
                        aria-disabled={log.loading || undefined}
                        onClick={() => { if (!log.loading) log.refresh(); }}
                    >
                        <Icon icon={RefreshCw} size="sm" /> Refresh
                    </Button>
                )}
            />

            {log.truncated && (
                // Said out loud rather than implied: the server reads one window
                // of the newest matches, and some filters narrow it here, so
                // matches can exist beyond it.
                <div className="px-ds-4 pb-ds-3">
                    <FieldMessage tone="help">
                        Only the newest matching requests are shown. Narrow the dates to see older ones.
                    </FieldMessage>
                </div>
            )}

            <DataTable
                embedded
                ariaLabel="AI requests"
                data={rows}
                columns={COLUMNS}
                getRowId={(row) => row.id}
                getRowLabel={(row) => row.label}
                onRowActivate={setSelected}
                density="compact"
                minWidth="standard"
                mobilePresentation="cards"
                isLoading={log.loading}
                loadingLabel="Loading the AI log"
                error={log.error ? { title: 'The AI log could not be loaded.', message: log.error, onRetry: log.refresh } : undefined}
                empty={{
                    title: narrowed ? 'No requests match.' : 'No AI requests in the last 30 days.',
                    description: narrowed
                        ? 'Choose All, or clear the search and the filters, to see more.'
                        : 'Each request a job makes to an AI service shows here, and is kept for 30 days.',
                    icon: Inbox,
                }}
            />

            {selected && (
                <AiTransactionModal row={selected} nameOf={nameOf} onClose={() => setSelected(null)} />
            )}
        </Card>
    );
}

export default AiLogTab;
