/**
 * What the Services tab of AI Integrations says about each AI service, worked
 * out from `listAiProviders`.
 *
 * Pure functions (`aiProviderPresentation.test.js`), kept outside the component
 * files so those export components only: React Fast Refresh can then swap a
 * component without remounting the page, which would lose a shown key's
 * countdown.
 *
 * A service's state is the one the Jobs tab reads (`describeService` in
 * `aiJobsPresentation.js`), most urgent first: its key cannot be read, it has no
 * key, it is off, it rests, or it works. This file adds the two states only this
 * tab shows (Testing…, and a service that can do none of SafeHaul's jobs) and
 * the plain line under the badge, which says what the state means and what to
 * do. The words are the owner's: a *service* and its *key*, never a provider or
 * a credential.
 */

import { formatDate } from '@shared/utils/helpers';

import { describeService, formatRestingUntil, indexServices, joinNames } from './aiJobsPresentation';
import { describeProbeDetail } from './aiTelemetryPresentation';

/** Masked stand-in. Fixed width, so it reveals nothing about the real value. */
export const MASKED_PLACEHOLDER = '********';

/** A service's key fields that hold a saved key: readable here, or saved and unreadable. */
export function savedKeyFields(provider) {
    const unreadable = Array.isArray(provider?.unreadableCredentials) ? provider.unreadableCredentials : [];
    return (provider?.credentialFields || []).filter((field) => field.configured || unreadable.includes(field.name));
}

/** Whether a service has a saved key, readable or not. */
export function hasSavedKey(provider) {
    return savedKeyFields(provider).length > 0 || provider?.credentialAccess === 'unreadable';
}

/**
 * What one of a service's key fields is called here: "key", or the field's own
 * name for a service with more than one.
 */
export function keyWord(provider, field) {
    return (provider?.credentialFields?.length || 0) > 1 ? field.label : 'key';
}

/**
 * A moment as the list says it: "4:41 PM" today, "Dec 1, 4:41 PM" on another
 * day, or `null` for none (the Jobs tab's own rule for a rest's end).
 */
export const formatMoment = (value, now = Date.now()) => formatRestingUntil(value, now);

const declaredCapabilities = (provider) => (provider?.capabilities || []).map((capability) => capability?.id ?? capability);

/**
 * Which kinds of SafeHaul's work a service can do: a photo job, a text job.
 * From each job's own list of the services able to do it (`routing.jobs`), so
 * the chips and the Jobs tab agree; without jobs, from what it declares.
 */
export function serviceAbilities(provider, jobs = []) {
    if (jobs.length === 0) {
        const declared = declaredCapabilities(provider);
        return { photos: declared.includes('vision'), text: declared.includes('text') };
    }
    const can = (needs) => jobs.some((job) => job.needs === needs && job.capableProviderIds?.includes(provider.id));
    return { photos: can('photos'), text: can('text') };
}

/** What a job needs that, missing, the reason names: a photo, a long text. */
const READS = Object.freeze([['vision', 'photos'], ['long_context', 'long texts']]);

/**
 * Why a service can do none of SafeHaul's jobs, in one line ("It can't read
 * photos or long texts."), or `null` when it can do one, or when the jobs are
 * not known.
 */
export function describeCannotDoWork(provider, jobs = []) {
    if (jobs.length === 0 || jobs.some((job) => job.capableProviderIds?.includes(provider.id))) return null;
    const declared = declaredCapabilities(provider);
    const missing = new Set(jobs.flatMap((job) => (job.capabilities || []).filter((need) => !declared.includes(need))));
    const things = READS.filter(([need]) => missing.has(need)).map(([, thing]) => thing);
    return things.length > 0 ? `It can't read ${joinNames(things, 'or')}.` : "None of SafeHaul's jobs can use it.";
}

const state = (key, tone, label, detail, alert = false) => ({ key, tone, label, detail, alert });

/** "Add a key to use it.", or the settings it lacks as well, by their labels. */
function notSetUpDetail(provider) {
    const labelOf = (fields, name) => fields?.find((field) => field.name === name)?.label || name;
    const settings = (provider.missingConfig || []).map((name) => labelOf(provider.configFields, name));
    const keyMissing = (provider.missingCredentials || []).length > 0 || !hasSavedKey(provider);
    if (settings.length === 0) return 'Add a key to use it.';
    if (keyMissing) return `Add a key and its ${joinNames(settings)} to use it.`;
    return `Add its ${joinNames(settings)} in Settings to use it.`;
}

/** The kinds of work the router keeps a health for, in the words of the chips. */
const LANES = Object.freeze([['vision', 'Photos'], ['text', 'Text']]);

/**
 * A working service's line. A kind of work whose last tries failed comes
 * first: its other kind may still work, and one badge cannot say both, so the
 * line does. Then when it last answered, or that it has not been used yet.
 */
function workingDetail(provider, now) {
    const failing = LANES.filter(([lane]) => provider.laneHealth?.[lane] === 'degraded');
    if (failing.length === 2) return state('working', 'success', 'Working', 'Photos and text both failed their last tries.', true);
    if (failing.length === 1) {
        const [lane, name] = failing[0];
        const count = Number(provider.laneFailures?.[lane] || 0);
        const tries = count > 1 ? `last ${count} tries` : 'last try';
        const [otherLane, otherName] = LANES.find(([id]) => id !== lane);
        const other = provider.laneHealth?.[otherLane] === 'healthy' ? ` ${otherName} works.` : '';
        return state('working', 'success', 'Working', `${name} failed the ${tries}.${other}`, true);
    }
    const answered = formatMoment(provider.lastSuccessAt, now);
    return state('working', 'success', 'Working', answered ? `Last answered ${answered}.` : 'Not used yet.');
}

/**
 * A service's badge and the plain line under it, most urgent first. `testing`
 * while its Test runs; `jobs` is `routing.jobs`, which says whether it can do
 * any of SafeHaul's jobs. `alert` marks a line that is a problem to act on.
 *
 * @returns {{ key: string, tone: string, label: string, detail: string, alert: boolean }}
 */
export function describeProviderState(provider, { jobs = [], testing = false, now = Date.now() } = {}) {
    if (testing) return state('testing', 'info', 'Testing…', 'Trying each kind of work it does. This can take a minute or two.');
    const cannot = describeCannotDoWork(provider, jobs);
    if (cannot) return state('cannot', 'neutral', "Can't do SafeHaul's work", cannot);

    const base = describeService(provider, now);
    switch (base.key) {
        // Before "Not set up": a key that is saved and cannot be read needs a
        // grant, not a new key, and telling the owner to add one sends them to
        // re-enter a key that is already there.
        case 'unreadable':
            return state(base.key, base.tone, base.label,
                "Its key is saved, but SafeHaul can't read it here. Run Check credential access on the More tab.", true);
        case 'not_set_up':
            return state(base.key, base.tone, base.label, notSetUpDetail(provider));
        case 'off':
            return state(base.key, base.tone, base.label, 'Turned off. Jobs skip it.');
        case 'resting':
            return state(base.key, base.tone, base.label, provider.cooldown?.reason === 'quota'
                ? 'It reached its usage limit. Jobs skip it until then.'
                : 'It failed several times in a row. Jobs skip it until then.');
        default:
            return workingDetail(provider, now);
    }
}

/**
 * The services in the list's order: those with a key first, then those
 * without, then those that can do none of SafeHaul's jobs; each group in the
 * default order (`routing.order`).
 */
export function orderServices(providers = [], routing = null) {
    const { byId, order } = indexServices(providers, routing);
    const jobs = routing?.jobs || [];
    const group = (provider) => {
        if (hasSavedKey(provider)) return 0;
        return describeCannotDoWork(provider, jobs) ? 2 : 1;
    };
    return order
        .map((id, index) => ({ provider: byId.get(id), index }))
        .map((entry) => ({ ...entry, group: group(entry.provider) }))
        .sort((a, b) => a.group - b.group || a.index - b.index)
        .map((entry) => entry.provider);
}

/**
 * Each kind of work the Test tries, by its probe id, in the screen's words,
 * written to sit mid-sentence ("Tested at 4:41 PM: short text passed; …").
 */
const PROBE_NAMES = Object.freeze({
    text: 'short text',
    structured_json: "SafeHaul's answer format",
    vision_single: 'one photo',
    vision_multi: 'several photos',
    article_generation: 'writing an article',
    article_verification: 'checking an article',
});

/**
 * What a probe's outcome says. A probe the vendor throttled, one that got no
 * clear answer and one the test had no time for were not tested: saying they
 * failed is how working photo readers were once reported as broken.
 */
const PROBE_RESULTS = Object.freeze({
    passed: Object.freeze({ word: 'passed', tone: 'neutral' }),
    failed: Object.freeze({ word: 'failed', tone: 'danger' }),
    rate_limited: Object.freeze({ word: 'not checked, the service was busy', tone: 'warning' }),
    inconclusive: Object.freeze({ word: 'not checked, no clear answer', tone: 'warning' }),
    not_run: Object.freeze({ word: 'not reached, the test ran out of time', tone: 'warning' }),
});

const UNKNOWN_RESULT = Object.freeze({ word: 'no result', tone: 'warning' });

/**
 * A test's result per kind of work, in plain words, or `null` when it tried
 * nothing (a kind of work a service does not offer is left out). A failure
 * carries the vendor's status and code (`HTTP 404 · model_not_found`): the
 * difference between a withdrawn model and a busy minute. The tone is the
 * worst line's.
 */
export function describeTestRun(probes = []) {
    const lines = (Array.isArray(probes) ? probes : [])
        .filter((probe) => probe?.status !== 'skipped')
        .map((probe) => {
            const result = PROBE_RESULTS[probe.status] || UNKNOWN_RESULT;
            return {
                id: probe.id,
                name: PROBE_NAMES[probe.id] || probe.label || probe.id,
                word: result.word,
                tone: result.tone,
                detail: probe.status === 'failed' ? describeProbeDetail(probe) : '',
            };
        });
    if (lines.length === 0) return null;
    let tone = 'neutral';
    if (lines.some((line) => line.tone === 'danger')) tone = 'danger';
    else if (lines.some((line) => line.tone === 'warning')) tone = 'warning';
    return { tone, lines };
}

/** A stored test's time as the app writes a date ("Nov 29, 2026, 4:40 PM"), or `null`. */
export function formatTestedAt(iso) {
    const date = iso ? new Date(iso) : null;
    return date && !Number.isNaN(date.getTime()) ? formatDate(date, true) : null;
}
