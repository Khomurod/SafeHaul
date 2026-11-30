import React, { useId, useMemo, useState } from 'react';

import { TabList, TabPanel } from '@/design-system/components';
import { PageHeader, Stack } from '@/design-system/layouts';
import { ConfirmDialog } from '@design-system/patterns';
import { useIsMobile } from '@shared/hooks/useIsMobile';

import { useAiChecks } from '../hooks/useAiChecks';
import { useAiIntegrations } from '../hooks/useAiIntegrations';
import { useAiOrderEditor } from '../hooks/useAiOrderEditor';
import { useAiServices } from '../hooks/useAiServices';
import { useReauthGuard } from '../hooks/useReauthGuard';
import { AiJobsTab } from '../components/ai/AiJobsTab';
import { AiLogTab } from '../components/ai/AiLogTab';
import { AiMoreTab } from '../components/ai/AiMoreTab';
import { AiServicesTab } from '../components/ai/AiServicesTab';
import { buildJobsView } from '../components/ai/aiJobsPresentation';
import { AiIntegrationsModals } from '../components/ai/AiIntegrationsModals';

/**
 * Super Admin → AI Integrations.
 *
 * Which AI service does each AI job, and in what order, in four tabs:
 *
 *  - **Jobs** (first): whether each job has a service that can answer it now,
 *    the default order, and each job's own order, changed in place
 *    (`../components/ai/AiJobsTab.jsx`);
 *  - **Services**: every service's status, key, switch, test and settings
 *    (`../components/ai/AiServicesTab.jsx`, its controls in `useAiServices`),
 *    and the models each one uses;
 *  - **Log**: every AI request of the last 30 days, by job, service and result
 *    (`../components/ai/AiLogTab.jsx`, read only when the tab opens);
 *  - **More**: Check model names, Check key access (`useAiChecks`), how keys
 *    are protected, and where the blog's image sources went (Blog Posts).
 *
 * The services and the routing beside them are read once, when the page opens,
 * and again after a change is saved (`useAiIntegrations`); nothing polls. The
 * open order editor, the services' controls and the checks' answers belong to
 * the page (`useAiOrderEditor`, `useAiServices`, `useAiChecks`), so a draft, a
 * shown key's countdown, a test's result and a check's answer survive a look at
 * another tab. The selected tab is not in the address: the panel's addresses
 * name screens, not their tabs.
 *
 * Security posture is inherited rather than re-invented: the same callables that
 * back this page enforce exact super-admin role, recent authentication for every
 * reveal and mutation, fail-closed rate limits and value-free audit records, and
 * this view re-authenticates through the vault's `ReauthenticateModal`, as every
 * guarded console does (`useReauthGuard`). A credential is revealed
 * one at a time, for thirty seconds, and lives only in React state.
 *
 * Its `PageHeader` is level 2: the Super Admin masthead owns the single `<h1>`.
 *
 * This file is deliberately the screen's orchestration and no more: the
 * state, the handlers, and the layout. What each region renders lives beside
 * it in `../components/ai/`.
 *
 * `listAiProviders` still returns `telemetry` and `routing.lanes`, so a site
 * still serving an earlier release of this screen keeps working; this screen
 * reads the lanes only to say whether a service can answer a job, and its
 * `routing.jobs` to name each request's job on the Log.
 */
const TABS = Object.freeze([
    { id: 'jobs', label: 'Jobs' },
    { id: 'services', label: 'Services' },
    { id: 'log', label: 'Log' },
    { id: 'more', label: 'More' },
]);

export function AiIntegrationsView() {
    const {
        providers, routing, loaded, loading, loadError, reload: load,
    } = useAiIntegrations();

    const { runGuarded, reauthPrompt } = useReauthGuard();
    const [activeTab, setActiveTab] = useState('jobs');
    const tabsId = useId();

    // Every control in an order editor is a 44px target on a phone.
    const controlSize = useIsMobile() ? 'md' : 'sm';

    const jobsView = useMemo(() => buildJobsView(providers, routing), [providers, routing]);
    const orders = useAiOrderEditor({ runGuarded, reload: load, jobsView });

    const services = useAiServices({ providers, runGuarded, reload: load });

    const checks = useAiChecks();

    return (
        <Stack gap="lg">
            <PageHeader
                level={2}
                title="AI Integrations"
                description="Choose which AI service does each job, and in what order. The first working service answers; the rest are backups."
            />

            <TabList
                ariaLabel="AI Integrations sections"
                idBase={tabsId}
                tabs={TABS}
                activeTab={activeTab}
                onChange={setActiveTab}
                className="overflow-x-auto"
            />

            <TabPanel idBase={tabsId} tabId={activeTab}>
            {activeTab === 'jobs' && (
                <AiJobsTab
                    view={jobsView}
                    loaded={loaded}
                    loading={loading}
                    loadError={loadError}
                    onRetry={load}
                    orders={orders}
                    size={controlSize}
                />
            )}

            {activeTab === 'services' && (
                <AiServicesTab
                    providers={providers}
                    routing={routing}
                    loaded={loaded}
                    loading={loading}
                    loadError={loadError}
                    onRetry={load}
                    services={services}
                    runGuarded={runGuarded}
                    onVersionsChanged={load}
                />
            )}

            {activeTab === 'log' && <AiLogTab providers={providers} routing={routing} />}

            {activeTab === 'more' && <AiMoreTab checks={checks} />}
            </TabPanel>

            <AiIntegrationsModals services={services} reauthPrompt={reauthPrompt} />

            {/* One editor at a time: opening another while this one holds a
                change asks first, as leaving a page with one does. */}
            <ConfirmDialog
                isOpen={Boolean(orders.pending)}
                tone="warning"
                title="Discard your changes?"
                description="The order you are editing has changes that are not saved. Opening another order discards them."
                confirmLabel="Discard changes"
                cancelLabel="Keep editing"
                onConfirm={orders.discardAndOpen}
                onCancel={orders.keepEditing}
            />
        </Stack>
    );
}

export default AiIntegrationsView;
