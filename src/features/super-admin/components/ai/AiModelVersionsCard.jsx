/**
 * AI Integrations → Services → Models: which versions of each AI service with
 * a key SafeHaul uses, for photos and for text, what the daily check last found
 * (`functions/ops/modelRefresh.js`), and the three things that change them.
 *
 * The section owns its state: it loads its own list (`getAiModelVersions`) when
 * the tab opens and is the only place that changes it. "Check versions now",
 * "Pick the newest version automatically" and "Use built-in versions" go
 * through the page's `runGuarded`, so a stale session is answered with the same
 * re-authentication prompt as every other change on this screen. A check that
 * ran, or lists put back, tell the page (`onVersionsChanged`), whose services
 * list shows the same services. The switch is one setting for every service
 * (`setAiModelAutoSelect`); it is drawn only once the list has said where it
 * stands, never as a guess while it loads.
 *
 * Every version shown is what the router uses now, not what the check last
 * recorded, so the section cannot describe a list nothing is using. A service
 * without a key is left out: it has nothing to check (`keyedIds`, from the
 * page's services list).
 */

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Icon, RefreshCw } from '@design-system/icons';
import { Badge, Button, Card, Skeleton, Switch } from '@/design-system/components';
import { ResponsiveGrid, Stack } from '@/design-system/layouts';
import { ConfirmDialog, ErrorState } from '@design-system/patterns';
import { useToast } from '@shared/components/feedback';
import { useIsMobile } from '@shared/hooks/useIsMobile';

import {
    checkAiModelVersionsNow,
    describeAiError,
    getAiModelVersions,
    isReauthCancelled,
    resetAiModelLists,
    setAiModelAutoSelect,
} from '../../services/aiIntegrations';
import {
    describeCheckReason,
    describeLaneStatus,
    describeServiceState,
    describeVersionResult,
    formatCheckedAt,
} from './aiModelVersionsPresentation';

const AUTO_SELECT_ON = 'On: a version that fails the check is replaced by one that passes, and Telegram says so.';
const AUTO_SELECT_OFF = 'Off: every list stays exactly as it is. The check still runs and shows what it would change.';
const RESET_DESCRIPTION = 'Every service goes back to the versions this release of SafeHaul ships with. What the '
    + 'checks found and any version you chose by hand stay. With automatic versions on, the next check may change '
    + 'a list again; to keep the built-in versions, switch it off first.';
const ALREADY_RUNNING = 'A check is already running. Try again in a few minutes.';

const services = (count) => `${count} service${count === 1 ? '' : 's'}`;

/** One kind of work's versions: the first in use, the others its backups, each with what the check found. */
function LaneModels({ title, lane, absent, checked }) {
    if (!lane) {
        return (
            <div>
                <p className="text-ds-xs font-medium text-ds-content-secondary">{title}</p>
                <p className="text-ds-sm text-ds-content-secondary">{absent}</p>
            </div>
        );
    }
    // A stale verdict on a service the check skips would read as current.
    const status = checked ? describeLaneStatus(lane.status) : null;
    return (
        <div className="flex min-w-0 flex-col gap-ds-1">
            <div className="flex flex-wrap items-center gap-ds-2">
                <p className="text-ds-xs font-medium text-ds-content-secondary">{title}</p>
                {status && <Badge tone={status.tone}>{status.label}</Badge>}
            </div>
            <ul className="flex flex-col gap-ds-1 text-ds-sm">
                {lane.models.map((model, index) => {
                    const note = describeVersionResult(model.result);
                    return (
                        <li key={model.id} className="text-ds-content">
                            {index > 0 && <span className="text-ds-content-secondary">Backup: </span>}
                            {/* An id may break anywhere; the words around it may not. */}
                            <span className="break-all font-mono">{model.id}</span>
                            {note && <span className="text-ds-content-secondary"> — {note}</span>}
                        </li>
                    );
                })}
            </ul>
            {lane.suggested && lane.suggested.length > 0 && (
                <p className="text-ds-xs text-ds-content-secondary">
                    Suggested: <span className="break-all">{lane.suggested.join(', ')}</span>
                </p>
            )}
        </div>
    );
}

/** One service's models, and why the check does not look at it when it does not. */
function ServiceModels({ row }) {
    const titleId = useId();
    const state = describeServiceState(row);
    const lane = (id) => row.lanes.find((entry) => entry.id === id);
    const checkedAt = formatCheckedAt(row.checkedAt);
    const reason = describeCheckReason(row.reason);

    return (
        <Card as="article" padding="sm" aria-labelledby={titleId}>
            <Stack gap="sm">
                <div className="flex flex-wrap items-center justify-between gap-ds-2">
                    <h4 id={titleId} className="text-ds-body font-semibold text-ds-content">{row.displayName}</h4>
                    {state && <Badge tone={state.tone}>{state.label}</Badge>}
                </div>
                {state?.note && <p className="text-ds-xs text-ds-content-secondary">{state.note}</p>}
                <LaneModels title="Photos model" lane={lane('vision')} absent="Doesn't read photos." checked={row.state === 'ready'} />
                <LaneModels title="Text model" lane={lane('text')} absent="Doesn't write text." checked={row.state === 'ready'} />
                <p className="text-ds-xs text-ds-content-secondary">
                    {checkedAt ? `Checked ${checkedAt}${reason ? ` (${reason.toLowerCase()})` : ''}.` : 'Not checked yet.'}
                </p>
            </Stack>
        </Card>
    );
}

/** The section's shape while its list is on its way: no switch, no numbers, three blank cards. */
function ModelsSkeleton() {
    return (
        <>
            <p role="status" className="sr-only">Loading the models.</p>
            <div aria-hidden="true">
                <ResponsiveGrid minItemWidth="16rem">
                    {[0, 1, 2].map((key) => (
                        <Card key={key} padding="sm">
                            <p className="text-ds-body"><Skeleton width="half" /></p>
                            <p className="mt-ds-3 text-ds-sm"><Skeleton width="three-quarters" /></p>
                            <p className="mt-ds-2 text-ds-sm"><Skeleton width="three-quarters" /></p>
                        </Card>
                    ))}
                </ResponsiveGrid>
            </div>
        </>
    );
}

export function AiModelVersionsCard({ runGuarded, onVersionsChanged, keyedIds, keysChanged = 0 }) {
    const { showSuccess, showError, showInfo } = useToast();
    const headingId = useId();
    const hintId = useId();
    const size = useIsMobile() ? 'md' : 'sm';

    const [versions, setVersions] = useState(null);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState(null);
    const [checking, setChecking] = useState(false);
    const [wantedAuto, setWantedAuto] = useState(null);
    const [confirmingReset, setConfirmingReset] = useState(false);
    const [resetting, setResetting] = useState(false);

    // Only the latest read's answer is used: an older one that arrives last
    // would bring back what a key change has just changed.
    const latestLoad = useRef(0);
    const load = useCallback(async () => {
        const request = ++latestLoad.current;
        setLoading(true);
        setLoadError(null);
        try {
            const answer = await getAiModelVersions();
            if (request === latestLoad.current) setVersions(answer);
        } catch (error) {
            if (request === latestLoad.current) {
                setLoadError(describeAiError(error, 'The model versions could not be loaded.'));
            }
        } finally {
            if (request === latestLoad.current) setLoading(false);
        }
    }, []);

    useEffect(() => { load(); }, [load]);

    // A key added, replaced or deleted changes what the check can say about
    // its service, so the versions are read again after each (`keysChanged`
    // counts them; the first read is the one above).
    useEffect(() => { if (keysChanged > 0) load(); }, [keysChanged, load]);

    // Not `disabled` while it runs: a disabled button drops the focus of the
    // person who pressed it. It refuses a second press instead.
    const handleCheckNow = useCallback(async () => {
        if (checking) return;
        setChecking(true);
        showInfo('Checking every service\'s versions on a made-up licence and a short text. This can take two minutes.');
        try {
            const result = await runGuarded(() => checkAiModelVersionsNow());
            setVersions(result);
            if (result.skipped === 'running') {
                showInfo(ALREADY_RUNNING);
                return;
            }
            onVersionsChanged?.();
            const failed = result.failedCount || 0;
            if (failed > 0) {
                showError(result.checkedCount > 0
                    ? `Checked ${services(result.checkedCount)}, but ${services(failed)} could not be checked. Try again in a few minutes.`
                    : `The check failed for ${services(failed)}. Try again in a few minutes.`);
            } else if (result.checkedCount === 0) {
                showInfo('No service could be checked: a service is checked once it is on and has its key.');
            } else {
                showSuccess(`Checked ${services(result.checkedCount)}. The versions shown are the ones in use now.`);
            }
        } catch (error) {
            if (isReauthCancelled(error)) return;
            showError(describeAiError(error, 'The versions could not be checked.'));
        } finally {
            setChecking(false);
        }
    }, [checking, onVersionsChanged, runGuarded, showError, showInfo, showSuccess]);

    // The switch moves at once and goes back if the change is refused or the
    // sign-in prompt is dismissed; a second move waits for the first.
    const handleAutoSelect = useCallback(async (enabled) => {
        if (wantedAuto !== null) return;
        setWantedAuto(enabled);
        try {
            setVersions(await runGuarded(() => setAiModelAutoSelect(enabled)));
            showSuccess(enabled
                ? 'SafeHaul picks versions automatically now. The next check applies what it finds.'
                : 'SafeHaul no longer changes versions by itself. Every list stays as it is now.');
        } catch (error) {
            if (isReauthCancelled(error)) return;
            showError(describeAiError(error, 'That setting could not be changed.'));
        } finally {
            setWantedAuto(null);
        }
    }, [runGuarded, showError, showSuccess, wantedAuto]);

    // The question closes before the change runs, so a re-authentication prompt
    // never opens over it.
    const handleReset = useCallback(async () => {
        setConfirmingReset(false);
        setResetting(true);
        try {
            const result = await runGuarded(() => resetAiModelLists());
            setVersions(result);
            if (result.skipped === 'running') {
                showInfo(ALREADY_RUNNING);
                return;
            }
            onVersionsChanged?.();
            showSuccess('Every service uses its built-in versions now.');
        } catch (error) {
            if (isReauthCancelled(error)) return;
            showError(describeAiError(error, 'The built-in versions could not be put back.'));
        } finally {
            setResetting(false);
        }
    }, [onVersionsChanged, runGuarded, showError, showInfo, showSuccess]);

    const autoSelect = wantedAuto ?? (versions?.autoSelect !== false);
    const lastRun = formatCheckedAt(versions?.lastRunAt);
    const rows = useMemo(() => (versions?.providers || []).filter((row) => keyedIds?.has(row.id)
        || row.state === 'ready' || row.state === 'key_unreadable'), [versions, keyedIds]);
    // A check under way holds the lease the server would refuse a reset with.
    const resetBlocked = !versions || checking || resetting;

    let body;
    if (!versions && loading) {
        body = <ModelsSkeleton />;
    } else if (!versions) {
        body = (
            <ErrorState
                headingLevel={4}
                title={loadError || 'The model versions could not be loaded.'}
                description="The versions each service uses appear here once they load."
                actions={(
                    <Button variant="secondary" size={size} onClick={load}>
                        <Icon icon={RefreshCw} /> Try again
                    </Button>
                )}
            />
        );
    } else {
        body = (
            <>
                <div className="flex flex-col gap-ds-1">
                    <Switch
                        showLabel
                        label="Pick the newest version automatically"
                        checked={autoSelect}
                        onChange={handleAutoSelect}
                        aria-describedby={hintId}
                    />
                    <p id={hintId} className="text-ds-sm text-ds-content-secondary">
                        {autoSelect ? AUTO_SELECT_ON : AUTO_SELECT_OFF}
                    </p>
                </div>
                <p className="text-ds-sm text-ds-content-secondary" role="status">
                    {versions.running ? 'A check is running now. ' : ''}
                    {lastRun ? `Last check finished ${lastRun}.` : 'No check has run yet.'}
                </p>
                {rows.length > 0 ? (
                    <ResponsiveGrid minItemWidth="16rem">
                        {rows.map((row) => <ServiceModels key={row.id} row={row} />)}
                    </ResponsiveGrid>
                ) : (
                    <p className="text-ds-body text-ds-content-secondary">
                        A service&rsquo;s models show here once it has a key.
                    </p>
                )}
            </>
        );
    }

    return (
        <section aria-labelledby={headingId} className="flex flex-col gap-ds-3">
            <div className="flex flex-wrap items-start justify-between gap-ds-3">
                <div className="min-w-0 flex-1 basis-80">
                    <h3 id={headingId} className="text-ds-heading-lg font-semibold text-ds-content">Models</h3>
                    <p className="mt-ds-1 text-ds-body text-ds-content-secondary">
                        The version each service uses for photos and for text. Once a day, and within an hour of a
                        failure, SafeHaul tries each one on a made-up licence and a short text. A version that fails
                        is only ever replaced by one that passes, never by a service you have not turned on.
                    </p>
                </div>
                <div className="flex flex-wrap gap-ds-2 max-md:w-full">
                    <Button
                        variant="secondary"
                        size={size}
                        className="max-md:flex-1"
                        aria-disabled={checking || undefined}
                        onClick={handleCheckNow}
                    >
                        {checking ? 'Checking…' : 'Check versions now'}
                    </Button>
                    <Button
                        variant="secondary"
                        size={size}
                        className="max-md:flex-1"
                        aria-disabled={resetBlocked || undefined}
                        onClick={() => { if (!resetBlocked) setConfirmingReset(true); }}
                    >
                        {resetting ? 'Putting them back…' : 'Use built-in versions'}
                    </Button>
                </div>
            </div>

            {body}

            <ConfirmDialog
                isOpen={confirmingReset}
                title="Use the built-in versions?"
                description={RESET_DESCRIPTION}
                tone="warning"
                confirmLabel="Use built-in versions"
                cancelLabel="Keep current versions"
                onConfirm={handleReset}
                onCancel={() => setConfirmingReset(false)}
            />
        </section>
    );
}

export default AiModelVersionsCard;
