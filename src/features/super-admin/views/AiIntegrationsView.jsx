import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { Icon, Image } from '@design-system/icons';

import {
    Card,
    DataTable,
    TabList,
    TabPanel,
} from '@/design-system/components';
import { PageHeader, Stack } from '@/design-system/layouts';
import { ConfirmDialog } from '@design-system/patterns';
import { useToast } from '@shared/components/feedback';
import { useIsMobile } from '@shared/hooks/useIsMobile';

import {
    deleteAiCredential,
    describeAiError,
    isReauthCancelled,
    diagnoseAiCredentialAccess,
    diagnoseAiModelPins,
    revealAiCredential,
    saveAiCredential,
    setAiProviderEnabled,
    testAiProvider,
    updateAiProviderConfig,
} from '../services/aiIntegrations';
import { SUPER_ADMIN_VIEWS } from '../config/views';
import { useAiIntegrations } from '../hooks/useAiIntegrations';
import { useAiOrderEditor } from '../hooks/useAiOrderEditor';
import { useReauthGuard } from '../hooks/useReauthGuard';
import { useRevealedCredential } from '../hooks/useRevealedCredential';
import { ScreenLink } from '../components/ScreenLink';
import { AiJobsTab } from '../components/ai/AiJobsTab';
import { AiLogsPanel } from '../components/ai/AiLogsPanel';
import { buildJobsView } from '../components/ai/aiJobsPresentation';
import { buildProviderColumns } from '../components/ai/aiProviderColumns';
import { AiDiagnosticsCards } from '../components/ai/AiDiagnosticsCards';
import { AiKeyHandlingCard } from '../components/ai/AiKeyHandlingCard';
import { AiModelVersionsCard } from '../components/ai/AiModelVersionsCard';
import { AiIntegrationsModals } from '../components/ai/AiIntegrationsModals';

/**
 * Super Admin → AI Integrations.
 *
 * Which AI service does each AI job, and in what order, in four tabs:
 *
 *  - **Jobs** (first): whether each job has a service that can answer it now,
 *    the default order, and each job's own order, changed in place
 *    (`../components/ai/AiJobsTab.jsx`);
 *  - **Services**: every service's key, switch, test and settings, and the
 *    model versions;
 *  - **Log**: every AI request (`AiLogsPanel`);
 *  - **More**: the model-name and key-access checks, and where the blog's image
 *    sources went (Blog Posts).
 *
 * The services and the routing beside them are read once, when the page opens,
 * and again after a change is saved (`useAiIntegrations`); nothing polls. The
 * open order editor belongs to the page (`useAiOrderEditor`), so a draft
 * survives a look at another tab. The selected tab is not in the address: the
 * panel's addresses name screens, not their tabs.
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
 * reads the lanes only to say whether a service can answer a job.
 */
const TABS = Object.freeze([
    { id: 'jobs', label: 'Jobs' },
    { id: 'services', label: 'Services' },
    { id: 'log', label: 'Log' },
    { id: 'more', label: 'More' },
]);

export function AiIntegrationsView() {
    const { showSuccess, showError, showInfo } = useToast();

    const {
        providers, routing, loaded, loading, loadError, reload: load,
    } = useAiIntegrations();

    const { runGuarded, reauthPrompt } = useReauthGuard();
    const [credentialModal, setCredentialModal] = useState(null);
    const [deleteTarget, setDeleteTarget] = useState(null);
    const [deleting, setDeleting] = useState(false);
    const [deleteError, setDeleteError] = useState(null);
    const [testingId, setTestingId] = useState(null);
    const [busyId, setBusyId] = useState(null);
    const [configDrafts, setConfigDrafts] = useState({});
    const [activeTab, setActiveTab] = useState('jobs');
    const [testResults, setTestResults] = useState({});
    const [pinDiagnosis, setPinDiagnosis] = useState(null);
    const [diagnosingPins, setDiagnosingPins] = useState(false);
    const [credentialAccess, setCredentialAccess] = useState(null);
    const [checkingCredentialAccess, setCheckingCredentialAccess] = useState(false);
    const tabsId = useId();

    // Every control in an order editor is a 44px target on a phone.
    const controlSize = useIsMobile() ? 'md' : 'sm';

    const jobsView = useMemo(() => buildJobsView(providers, routing), [providers, routing]);
    const orders = useAiOrderEditor({ runGuarded, reload: load, jobsView });

    const revealed = useRevealedCredential({
        request: useCallback(
            (providerId, field) => runGuarded(() => revealAiCredential(providerId, field)),
            [runGuarded],
        ),
    });

    useEffect(() => {
        if (revealed.error) {
            showError(describeAiError(revealed.error.error, 'That credential could not be revealed.'));
        }
    }, [revealed.error, showError]);

    const handleTest = useCallback(async (provider) => {
        setTestingId(provider.id);
        showInfo(`Testing ${provider.displayName}…`);
        try {
            const result = await testAiProvider(provider.id);
            // Kept per provider so the row can show *which* capabilities
            // passed. A single pass/fail hid the failure mode that mattered:
            // text working while structured JSON was rejected on every request.
            setTestResults((current) => ({ ...current, [provider.id]: result.capabilities || [] }));
            if (result.success) showSuccess(result.message);
            else showError(result.message);
            await load();
        } catch (error) {
            showError(describeAiError(error, 'The connection test could not be run.'));
        } finally {
            setTestingId(null);
        }
    }, [load, showError, showInfo, showSuccess]);

    const handleToggleEnabled = useCallback(async (provider) => {
        setBusyId(provider.id);
        try {
            await runGuarded(() => setAiProviderEnabled(provider.id, !provider.enabled));
            showSuccess(`${provider.displayName} ${provider.enabled ? 'disabled' : 'enabled'}.`);
            await load();
        } catch (error) {
            if (isReauthCancelled(error)) return;
            showError(describeAiError(error, 'That provider could not be updated.'));
        } finally {
            setBusyId(null);
        }
    }, [load, runGuarded, showError, showSuccess]);

    const handleSaveCredential = useCallback(async (value) => {
        const { provider, field, mode } = credentialModal;
        await runGuarded(() => saveAiCredential(provider.id, field.name, value));
        setCredentialModal(null);
        showSuccess(`${provider.displayName} ${field.label.toLowerCase()} ${mode === 'add' ? 'added' : 'replaced'}.`);
        await load();
    }, [credentialModal, load, runGuarded, showSuccess]);

    const handleDelete = useCallback(async (confirmation) => {
        setDeleting(true);
        setDeleteError(null);
        try {
            const { provider, field } = deleteTarget;
            await runGuarded(() => deleteAiCredential(provider.id, field.name, confirmation));
            setDeleteTarget(null);
            showSuccess(`${provider.displayName} ${field.label.toLowerCase()} deleted.`);
            await load();
        } catch (error) {
            if (isReauthCancelled(error)) return;
            setDeleteError(describeAiError(error, 'That credential could not be deleted.'));
        } finally {
            setDeleting(false);
        }
    }, [deleteTarget, load, runGuarded, showSuccess]);

    const handleSaveConfig = useCallback(async (provider) => {
        const draft = configDrafts[provider.id];
        if (!draft) return;
        setBusyId(provider.id);
        try {
            await runGuarded(() => updateAiProviderConfig(provider.id, draft));
            showSuccess(`${provider.displayName} settings saved.`);
            setConfigDrafts((current) => {
                const next = { ...current };
                delete next[provider.id];
                return next;
            });
            await load();
        } catch (error) {
            if (isReauthCancelled(error)) return;
            showError(describeAiError(error, 'Those settings could not be saved.'));
        } finally {
            setBusyId(null);
        }
    }, [configDrafts, load, runGuarded, showError, showSuccess]);

    /**
     * Asks each vendor whether the models the registry pins still exist.
     *
     * The check no fixture can perform: a pin is only a string until a request
     * is made with it, so a vendor retiring a model is invisible to CI. Six pins
     * had rotted this way before anyone noticed.
     */
    /**
     * Asks both Functions generations whether they can read the credentials.
     *
     * The check that turns an invisible IAM gap into a sentence. AI credentials
     * are read at runtime, so nothing grants the runtime service account access
     * automatically — and this console can *create* a secret it is then unable to
     * read, because writing and reading need different permissions.
     */
    const handleCheckCredentialAccess = useCallback(async () => {
        setCheckingCredentialAccess(true);
        showInfo('Checking credential access from both Functions generations…');
        try {
            const result = await diagnoseAiCredentialAccess();
            setCredentialAccess(result);
            const refused = result.generations
                .filter((entry) => entry.ok)
                .reduce((total, entry) => total + entry.report.unreadableCount, 0);
            const ran = result.generations.filter((entry) => entry.ok).length;
            if (ran === 0) {
                showError('Neither generation could run the check.');
            } else if (refused > 0) {
                showError(`${refused} credential(s) could not be read. See the grant named below.`);
            } else if (ran < result.generations.length) {
                // Half an answer is not an all-clear: the generation that failed
                // to answer is the one most likely to be misconfigured.
                showInfo('One generation reported all credentials readable; the other could not be checked.');
            } else {
                showSuccess('Both Functions generations can read every stored credential.');
            }
        } catch (error) {
            showError(describeAiError(error, 'Could not check credential access.'));
        } finally {
            setCheckingCredentialAccess(false);
        }
    }, [showError, showInfo, showSuccess]);

    const handleDiagnosePins = useCallback(async () => {
        setDiagnosingPins(true);
        showInfo('Checking model pins against each vendor…');
        try {
            const result = await diagnoseAiModelPins();
            setPinDiagnosis(result);
            if (result.stalePins > 0) {
                showError(`${result.stalePins} pinned model(s) are no longer offered by their vendor.`);
            } else if (!result.complete) {
                // Zero stale pins is not an all-clear when most providers were
                // never checked — an unconfigured or unreachable vendor
                // contributes no pins at all. Saying so beats a green message
                // that means nothing.
                showInfo(
                    `Checked ${result.checkedCount} provider(s); `
                    + `${result.uncheckedCount} could not be checked. No stale pins among those verified.`,
                );
            } else {
                showSuccess('Every pinned model is still offered by its vendor.');
            }
        } catch (error) {
            showError(describeAiError(error, 'Could not check model pins.'));
        } finally {
            setDiagnosingPins(false);
        }
    }, [showError, showInfo, showSuccess]);

    // The dependency list below is the original's, kept deliberately:
    // `testResults` was already read by the test-status cell without being a
    // dependency, and adding it now would change when the columns rebuild — a
    // behaviour change that does not belong in a size-only split.
    const columns = useMemo(() => buildProviderColumns({
        busyId,
        configDrafts,
        handleSaveConfig,
        handleTest,
        handleToggleEnabled,
        revealed,
        testingId,
        testResults,
        setConfigDrafts,
        setCredentialModal,
        setDeleteTarget,
        setDeleteError,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- see above
    }), [
        busyId, configDrafts, handleSaveConfig, handleTest,
        handleToggleEnabled, revealed, testingId,
    ]);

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
            <Stack gap="lg">
            <AiKeyHandlingCard />

            <DataTable
                ariaLabel="AI provider configuration"
                density="compact"
                minWidth="wide"
                data={providers}
                columns={columns}
                isLoading={loading}
                loadingLabel="Loading AI providers"
                // Never "no providers" for a list that did not load: the
                // table's own error, with Retry, as the model versions table
                // below has; rows already on screen stay.
                error={loadError ? { message: loadError, onRetry: load } : undefined}
                empty={{ title: 'No AI providers are registered.' }}
            />

            <AiModelVersionsCard runGuarded={runGuarded} onVersionsChanged={load} />
            </Stack>
            )}

            {activeTab === 'log' && <AiLogsPanel providers={providers} />}

            {activeTab === 'more' && (
            <Stack gap="lg">
            <AiDiagnosticsCards
                pinDiagnosis={pinDiagnosis}
                diagnosingPins={diagnosingPins}
                handleDiagnosePins={handleDiagnosePins}
                credentialAccess={credentialAccess}
                checkingCredentialAccess={checkingCredentialAccess}
                handleCheckCredentialAccess={handleCheckCredentialAccess}
            />

            <Card padding="sm">
                <p className="flex flex-wrap items-center gap-ds-2 text-ds-body text-ds-content">
                    <Icon icon={Image} size="lg" className="text-ds-content-secondary" />
                    <span>Image sources for the blog are now in Blog Posts.</span>
                    <ScreenLink view={SUPER_ADMIN_VIEWS.BLOG_POSTS}>Open Blog Posts</ScreenLink>
                </p>
            </Card>
            </Stack>
            )}
            </TabPanel>

            <AiIntegrationsModals
                credentialModal={credentialModal}
                setCredentialModal={setCredentialModal}
                handleSaveCredential={handleSaveCredential}
                deleteTarget={deleteTarget}
                setDeleteTarget={setDeleteTarget}
                deleting={deleting}
                deleteError={deleteError}
                setDeleteError={setDeleteError}
                handleDelete={handleDelete}
                reauthPrompt={reauthPrompt}
            />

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
