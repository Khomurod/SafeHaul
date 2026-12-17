import React, { useId, useRef } from 'react';
import {
    CreditCard, FileSignature, FileText, Files, Icon, Image, Newspaper, Pencil, Sparkles,
} from '@design-system/icons';

import { Badge, Button, Card, ChoiceGroup, Radio } from '@/design-system/components';

import { DEFAULT_ORDER } from '../../hooks/useAiOrderEditor';
import {
    addableForJob,
    defaultChain,
    describeCannotDo,
    describeDefaultForJob,
    jobRows,
} from './aiJobsPresentation';
import { AiAddService, AiEditorFooter, AiOrderChain, AiOrderRows } from './AiOrderParts';

/** Each job's glyph, by the server's job id; a job added later takes the last. */
const JOB_ICONS = Object.freeze({
    licence_photo: CreditCard,
    reports: FileText,
    company_documents: Files,
    edoc_fields: FileSignature,
    blog: Newspaper,
    article_photos: Image,
});

const NEEDS = Object.freeze({ photos: 'Needs: Photos', text: 'Needs: Text' });

/**
 * The title row and the button that opens a card's editor. The button comes
 * last in the card, after what it changes, and sits beside the title from
 * 640px up; under that it is a full-width row under the order.
 */
function CardFrame({ titleRow, body, action }) {
    return (
        <div className="grid grid-cols-1 gap-ds-3 sm:grid-cols-[minmax(0,1fr)_auto]">
            {titleRow}
            {body}
            {action && <div className="sm:col-start-2 sm:row-start-1">{action}</div>}
        </div>
    );
}

/**
 * The default order: the services with a key, in the order every job without
 * its own tries them, and its editor, which only reorders them. A service
 * without a key is skipped anyway; the order saved keeps it after these.
 */
export function AiDefaultOrderCard({ view, orders, size }) {
    const headingId = useId();
    const editor = orders.editor?.target === DEFAULT_ORDER ? orders.editor : null;
    const chain = defaultChain(view.index);
    const usedBy = view.jobs.filter((job) => !job.own);
    let usedByText = 'No job uses it now: every job has its own order.';
    if (view.jobs.length === 0) usedByText = '';
    else if (usedBy.length === view.jobs.length) usedByText = `Used by all ${view.jobs.length} jobs now.`;
    else if (usedBy.length > 0) usedByText = `Used now by ${usedBy.length} of ${view.jobs.length} jobs: ${usedBy.map((job) => job.label).join(', ')}.`;
    const editHint = !editor && chain.length === 1 ? 'Add a key to another service in Services to change the order.' : '';

    const canEdit = chain.length > 1;
    const rows = editor ? editor.ids.map((id) => ({
        id,
        name: view.index.byId.get(id)?.displayName || id,
        state: chain.find((service) => service.id === id)?.state || { label: 'Not set up', tone: 'neutral' },
    })) : [];

    return (
        <Card as="section" aria-labelledby={headingId}>
            <CardFrame
                titleRow={(
                    <div className="min-w-0">
                        <h3 id={headingId} className="text-ds-heading-sm font-semibold text-ds-content">Default order</h3>
                        <p className="mt-ds-1 text-ds-body text-ds-content-secondary">
                            Used by every job that has no order of its own.
                        </p>
                    </div>
                )}
                body={(
                    <div className="flex min-w-0 flex-col gap-ds-3 sm:col-span-2">
                        {!editor && (
                            <AiOrderChain
                                label="Default order"
                                services={chain}
                                emptyText="No service has a key yet. Add keys in Services."
                            />
                        )}
                        {(usedByText || editHint) && (
                            <p className="text-ds-sm text-ds-content-secondary">
                                {[usedByText, editHint].filter(Boolean).join(' ')}
                            </p>
                        )}
                        {editor && (
                            <div className="flex flex-col gap-ds-3 border-t border-ds-border pt-ds-4">
                                <p className="text-ds-sm text-ds-content-secondary">
                                    The first working service answers; the others wait as backups, in this order.
                                    Services without a key are skipped, so they are not listed.
                                </p>
                                <AiOrderRows
                                    label="Default order, editing"
                                    rows={rows}
                                    size={size}
                                    onMove={orders.move}
                                    entryRef={orders.entryRef}
                                    disabled={orders.saving}
                                />
                                <AiEditorFooter
                                    editor={editor}
                                    dirty={orders.dirty}
                                    saving={orders.saving}
                                    size={size}
                                    saveLabel="Save order"
                                    onCancel={orders.cancel}
                                    onSave={orders.save}
                                />
                            </div>
                        )}
                    </div>
                )}
                action={!editor && canEdit && (
                    <Button
                        ref={orders.triggerRef(DEFAULT_ORDER)}
                        size={size}
                        variant="secondary"
                        className="w-full sm:w-auto"
                        onClick={() => orders.request(DEFAULT_ORDER)}
                    >
                        <Icon icon={Pencil} /> Edit default order
                    </Button>
                )}
            />
        </Card>
    );
}

/** One job's own order being edited, or the choice to follow the default order. */
function JobEditor({ job, view, orders, size }) {
    const editor = orders.editor;
    const selectRef = useRef(null);
    const own = editor.mode === 'own';
    const rows = jobRows(job, editor.ids, view.index);
    const addable = addableForJob(job, editor.ids, view.index);
    const cannot = describeCannotDo(job, [...view.index.byId.values()]);
    const name = `ai-job-order-${job.id}`;

    const save = async () => {
        if (await orders.save() === 'invalid') selectRef.current?.focus();
    };

    return (
        <div className="flex flex-col gap-ds-4 border-t border-ds-border pt-ds-4">
            <ChoiceGroup
                legend="Which order should this job follow?"
                appearance="card"
                orientation="horizontal"
                disabled={orders.saving}
            >
                <Radio
                    ref={own ? undefined : orders.entryRef}
                    name={name}
                    value="default"
                    label="Use the default order"
                    description={describeDefaultForJob(job, view.index)}
                    checked={!own}
                    onChange={() => orders.setMode('default')}
                />
                <Radio
                    ref={own ? orders.entryRef : undefined}
                    name={name}
                    value="own"
                    label="Give this job its own order"
                    description="Only this job follows it. Changes to the default order won't affect it."
                    checked={own}
                    onChange={() => orders.setMode('own')}
                />
            </ChoiceGroup>

            {own && (
                <div className="flex flex-col gap-ds-3">
                    <AiOrderRows
                        label={`Own order for ${job.label}, editing`}
                        rows={rows}
                        size={size}
                        onMove={orders.move}
                        onRemove={orders.remove}
                        fallbackFocus={selectRef}
                        emptyText="No service is in this order yet."
                        disabled={orders.saving}
                    />
                    <AiAddService
                        options={addable}
                        size={size}
                        onAdd={orders.add}
                        selectRef={selectRef}
                        hint={[cannot, 'Services without a key are not listed; add keys in Services.'].filter(Boolean).join(' ')}
                        emptyText="Every service with a key that can do this job is in the order."
                        disabled={orders.saving}
                    />
                    <p className="text-ds-sm font-medium text-ds-content">Only these services will be tried for this job.</p>
                </div>
            )}

            <AiEditorFooter
                editor={editor}
                dirty={orders.dirty}
                saving={orders.saving}
                size={size}
                saveLabel="Save"
                onCancel={orders.cancel}
                onSave={save}
            />
        </div>
    );
}

/**
 * One AI job: what it does, what it needs, whether a service can answer it now,
 * and the services it tries, in order, with "Change order".
 */
export function AiJobCard({ job, view, orders, size }) {
    const titleId = useId();
    const open = orders.editor?.target === job.id;
    const { status } = job;

    return (
        <Card as="article" aria-labelledby={titleId}>
            <CardFrame
                titleRow={(
                    <div className="flex min-w-0 items-start gap-ds-4">
                        {/* A tinted icon tile: the open gap in the roadmap (§5,
                            "Tinted icon tile"), on the brand tint. Decorative. */}
                        <span
                            aria-hidden="true"
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-ds-md bg-ds-brand-primary-subtle text-ds-brand-primary"
                        >
                            <Icon icon={JOB_ICONS[job.id] || Sparkles} size="lg" />
                        </span>
                        <div className="min-w-0">
                            <h4 id={titleId} className="text-ds-heading-sm font-semibold text-ds-content">{job.label}</h4>
                            <p className="mt-ds-1 text-ds-body text-ds-content-secondary">{job.description}</p>
                        </div>
                    </div>
                )}
                body={(
                    <div className="flex min-w-0 flex-col gap-ds-3 sm:col-span-2 sm:pl-12">
                        <div className="flex flex-wrap items-center gap-ds-2">
                            <Badge tone="neutral">{NEEDS[job.needs] || 'Needs: Text'}</Badge>
                            <Badge tone={job.own ? 'info' : 'neutral'}>{job.own ? 'Own order' : 'Default order'}</Badge>
                        </div>
                        <p className="flex flex-wrap items-center gap-ds-2 text-ds-sm text-ds-content-secondary">
                            <Badge tone={status.tone}>{status.label}</Badge>
                            <span>{status.detail}</span>
                        </p>
                        {open ? (
                            <JobEditor job={job} view={view} orders={orders} size={size} />
                        ) : (
                            <AiOrderChain
                                label={`Order for ${job.label}`}
                                services={job.chain}
                                emptyText="No service with a key can do this job."
                            />
                        )}
                    </div>
                )}
                action={!open && (
                    <Button
                        ref={orders.triggerRef(job.id)}
                        size={size}
                        variant="secondary"
                        className="w-full sm:w-auto"
                        onClick={() => orders.request(job.id)}
                    >
                        Change order
                        <span className="sr-only"> for {job.label}</span>
                    </Button>
                )}
            />
        </Card>
    );
}
