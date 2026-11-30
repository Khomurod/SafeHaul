import React, { useId, useMemo } from 'react';

import { DataTable } from '@/design-system/components';
import { Stack } from '@/design-system/layouts';
import { useIsMobile } from '@shared/hooks/useIsMobile';

import { AiKeyHandlingCard } from './AiKeyHandlingCard';
import { AiModelVersionsCard } from './AiModelVersionsCard';
import { buildProviderColumns, buildTestDetail } from './aiProviderColumns';
import { hasSavedKey, orderServices } from './aiProviderPresentation';

const NO_JOBS = Object.freeze([]);

/**
 * AI Integrations → Services: every AI service, one row each, those with a key
 * first, then those without, then those that can do none of SafeHaul's jobs,
 * each group in the default order. A row says what the service can do, whether
 * it works and why not, its key (masked, with Show), whether SafeHaul uses it,
 * and what can be done to it: Test, Add or Replace key, and "More" (Settings,
 * Delete key). Under the list, the models each service with a key uses, and how
 * keys are protected.
 *
 * On a desktop the list is a table; on a phone each service is a card
 * (`DataTable` by `mobileRole`), every control a 44px target. Which service goes
 * first is set on Jobs, not here.
 *
 * The list is the page's one read (`useAiIntegrations`): until it arrives the
 * table shows its rows in grey, a first read that fails is the table's own
 * error with Retry (never "no services"), and a later one that fails keeps the
 * rows on screen under the table's notice. Reading it again after a change
 * keeps the rows, and the focus, where they are.
 */
export function AiServicesTab({
    providers, routing, loaded, loading, loadError, onRetry, services, runGuarded, onVersionsChanged,
}) {
    const headingId = useId();
    const isPhone = useIsMobile();
    const jobs = routing?.jobs || NO_JOBS;

    const rows = useMemo(() => orderServices(providers, routing), [providers, routing]);
    const keyedIds = useMemo(() => new Set(providers.filter(hasSavedKey).map((provider) => provider.id)), [providers]);
    const columns = useMemo(() => buildProviderColumns({ jobs, isPhone, services }), [jobs, isPhone, services]);
    const testDetail = useMemo(() => buildTestDetail(services.testResults), [services.testResults]);

    return (
        <Stack gap="lg">
            <section aria-labelledby={headingId} className="flex flex-col gap-ds-3">
                <div>
                    <h3 id={headingId} className="text-ds-heading-lg font-semibold text-ds-content">AI services</h3>
                    <p className="mt-ds-1 text-ds-body text-ds-content-secondary">
                        Keys, on and off, and quick tests. Which service goes first is set in Jobs.
                    </p>
                </div>
                <DataTable
                    ariaLabel="AI services"
                    minWidth="wide"
                    mobilePresentation="cards"
                    data={rows}
                    columns={columns}
                    getRowDetail={testDetail}
                    isLoading={loading && !loaded}
                    loadingLabel="Loading the AI services"
                    error={loadError ? { message: loadError, onRetry } : undefined}
                    empty={{ title: 'No AI services are listed.' }}
                />
            </section>

            <AiModelVersionsCard
                runGuarded={runGuarded}
                onVersionsChanged={onVersionsChanged}
                keyedIds={keyedIds}
                keysChanged={services.keysChanged}
            />

            <AiKeyHandlingCard />
        </Stack>
    );
}

export default AiServicesTab;
