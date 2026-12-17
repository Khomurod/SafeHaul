import React, { useId } from 'react';
import { Icon, RefreshCw } from '@design-system/icons';

import { Button, Card, Notice, Skeleton } from '@/design-system/components';
import { Stack } from '@/design-system/layouts';
import { ErrorState } from '@design-system/patterns';

import { AiDefaultOrderCard, AiJobCard } from './AiOrderCards';

/** The page's shape while the list is on its way: the notice, the default order and six jobs. */
function JobsSkeleton() {
    return (
        <Stack gap="lg">
            {/* Polite and present before it fills; the blanks below say nothing. */}
            <p role="status" className="sr-only">Loading the AI jobs and their order.</p>
            <div aria-hidden="true" className="flex flex-col gap-ds-6">
                <Card padding="md"><p className="text-ds-heading-sm"><Skeleton width="half" /></p></Card>
                {[0, 1, 2, 3, 4, 5, 6].map((key) => (
                    <Card key={key} padding="md">
                        <p className="text-ds-heading-sm"><Skeleton width="three-quarters" /></p>
                        <p className="mt-ds-3 text-ds-body"><Skeleton width="half" /></p>
                    </Card>
                ))}
            </div>
        </Stack>
    );
}

/**
 * AI Integrations → Jobs: whether each AI job has a service that can answer it
 * now, the default order, and each job's order, each changed in place.
 *
 * The data is the page's (`useAiIntegrations`), read once; the open editor is
 * the page's too (`useAiOrderEditor`), so it survives a look at another tab.
 * While nothing has loaded yet the tab shows its shape in grey; when the first
 * read fails it says so and offers Try again, never an empty or zero state. A
 * later read that fails keeps what is on screen, under a notice.
 */
export function AiJobsTab({ view, loaded, loading, loadError, onRetry, orders, size }) {
    const jobsHeadingId = useId();
    const retry = (
        <Button variant="secondary" size={size} loading={loading} onClick={onRetry}>
            <Icon icon={RefreshCw} /> Try again
        </Button>
    );

    if (!loaded && loading) return <JobsSkeleton />;
    if (!loaded) {
        return (
            <ErrorState
                headingLevel={3}
                title={loadError || 'The AI services could not be loaded.'}
                description="The jobs and their order appear here once the list loads."
                actions={retry}
            />
        );
    }

    return (
        <div className="flex flex-col">
            {/* Mounted while empty, so a failed read again is announced; the
                notice inside does not announce a second time. */}
            <div role="alert">
                {loadError && (
                    <Notice
                        tone="danger"
                        title="The AI services could not be read again."
                        actions={retry}
                        className="mb-ds-6"
                    >
                        {loadError} What you see may be out of date.
                    </Notice>
                )}
            </div>
            <Stack gap="lg">
                {view.notice && (
                    <Notice tone={view.notice.tone} title={view.notice.title}>
                        {view.notice.lines.length > 0 && view.notice.lines.join(' ')}
                    </Notice>
                )}
                {view.jobs.length === 0 && (
                    <Notice tone="warning" title="The AI jobs did not load." actions={retry}>
                        The server sent no jobs, so no job&rsquo;s order can be shown.
                    </Notice>
                )}

                <AiDefaultOrderCard view={view} orders={orders} size={size} />

                {view.jobs.length > 0 && (
                    <section aria-labelledby={jobsHeadingId} className="flex flex-col gap-ds-3">
                        <div>
                            <h3 id={jobsHeadingId} className="text-ds-heading-lg font-semibold text-ds-content">Jobs</h3>
                            <p className="mt-ds-1 text-ds-body text-ds-content-secondary">
                                Each job follows the default order unless you give it its own. Services that
                                can&rsquo;t do a job are skipped.
                            </p>
                        </div>
                        {view.jobs.map((job) => (
                            <AiJobCard key={job.id} job={job} view={view} orders={orders} size={size} />
                        ))}
                    </section>
                )}
            </Stack>
        </div>
    );
}

export default AiJobsTab;
