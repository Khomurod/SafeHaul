/**
 * What AI Integrations → Log says about each AI request, worked out from
 * `listAiTelemetry`.
 *
 * Pure functions (`aiLogPresentation.test.js`), kept outside the component
 * files so those export components only, which is what React Fast Refresh
 * needs to swap a component without remounting the page. The words are the
 * screen's: a request belongs to a *job* and is answered by a *service*, never a
 * provider or a task type, and it is Done, Done by backup or Failed. Every
 * status pairs a tone with a text label: status is never colour alone.
 *
 * A request reaches its job through its task type: the server's job list
 * (`routing.jobs` from `listAiProviders`) says which task types each job runs,
 * so no job is named here. A connection test (`health_check`) belongs to no
 * job: it is an operator's Test (`trigger: 'manual'`) or the hourly check's
 * probe. The daily model check asks each version directly and writes nothing to
 * the log; what it found is on Services → Models.
 */

import { formatDate } from '@shared/utils/helpers';

import { joinNames } from './aiJobsPresentation';

/** The task type of a connection test, which belongs to no job. */
export const CONNECTION_TEST = 'health_check';

/** Each task type in plain words: the step of its job one request was. */
const TASK_WORDS = Object.freeze({
    cdl_extraction: 'Reading a licence photo',
    psp_report_extraction: 'Reading a PSP report',
    mvr_extraction: 'Reading an MVR',
    application_document_extraction: "Reading a driver's paperwork",
    medical_card_extraction: 'Reading a medical card',
    edoc_field_placement: 'Placing fields on an E-Doc',
    article_generation: 'Writing an article',
    article_fact_check: 'Fact-checking an article',
    article_editor_review: 'Scoring an article as its editor',
    article_image_selection: 'Choosing a photo for an article',
    article_image_queries: 'Writing photo searches for an older article',
    article_cover_choice: 'Matching an older article to its SafeHaul screen',
    capability_claim_check: 'Checking what an article says about SafeHaul',
    topic_selection: 'Choosing a topic',
    [CONNECTION_TEST]: 'Connection test',
});

/** A task type in plain words, or `null` for one this screen does not know. */
export function describeTaskWords(taskType) {
    return TASK_WORDS[taskType] || null;
}

/** Each task type's job, from the server's list of jobs. */
export function indexJobsByTask(jobs = []) {
    const byTask = new Map();
    for (const job of Array.isArray(jobs) ? jobs : []) {
        for (const taskType of job?.taskTypes || []) byTask.set(taskType, job);
    }
    return byTask;
}

/**
 * What a request was: its job, and the step of the job when the job has more
 * than one ("Write daily blog articles", "Fact-checking an article"). A
 * connection test says who started it. Without the job list (it did not load),
 * the task's own words stand in for the job.
 *
 * @returns {{ job: string, step: string|null }}
 */
export function describeWork(entry, jobsByTask = new Map()) {
    const taskType = entry?.taskType;
    if (taskType === CONNECTION_TEST) {
        return { job: 'Connection test', step: entry?.trigger === 'manual' ? 'Test button' : 'Hourly check' };
    }
    const words = describeTaskWords(taskType);
    const job = jobsByTask.get(taskType);
    if (job) return { job: job.label, step: (job.taskTypes || []).length > 1 ? words : null };
    return { job: words || taskType || 'Unknown work', step: null };
}

/** The three results a request can have. */
export const RESULTS = Object.freeze({
    done: Object.freeze({ label: 'Done', tone: 'success' }),
    backup: Object.freeze({ label: 'Done by backup', tone: 'info' }),
    failed: Object.freeze({ label: 'Failed', tone: 'danger' }),
});

/**
 * Passed over in a way that leaves the answer to a backup: the service was
 * resting, or its key could not be read. The Jobs tab says the same of both
 * ("…; backups cover it"). One that was off, had no key or could not do the
 * work was never the job's to answer.
 */
const BACKUP_SKIPS = Object.freeze({ cooldown: 'resting', credential_error: "key can't be read" });

const attemptsOf = (entry) => (Array.isArray(entry?.attempts) ? entry.attempts.filter(Boolean) : []);

/**
 * `done`, `backup` or `failed`. Done by backup: a service before the one that
 * answered was tried and did not answer (`fallbackCount` counts the services
 * tried before it), or was passed over for a reason that leaves the work to a
 * backup (`cooldownSkipped`, and the attempts for a key that cannot be read).
 */
export function resultOf(entry) {
    if (entry?.outcome !== 'success') return 'failed';
    if (Number(entry.fallbackCount) > 0 || Number(entry.cooldownSkipped) > 0) return 'backup';
    return attemptsOf(entry).some((attempt) => attempt.status === 'skipped' && BACKUP_SKIPS[attempt.skipReason])
        ? 'backup'
        : 'done';
}

/**
 * A failure category in plain words. These are the router's own categories, and
 * the wording matters: they exist so an operator is pointed at the right thing.
 * "Unavailable" for a request SafeHaul built wrong would send someone to the
 * service's status page instead of to us.
 */
const CATEGORY_LABELS = Object.freeze({
    timeout: 'Timed out',
    network: "Couldn't connect",
    provider_unavailable: 'Unavailable',
    quota_exceeded: 'Usage limit reached',
    rate_limited: 'Too many requests',
    // Gone, not on this plan, or refused by its tier: in each case the version
    // cannot be used, and the router has moved to another.
    model_unavailable: 'Model not available',
    malformed_response: 'Unreadable answer',
    output_truncated: 'Answer cut off',
    provider_request_rejected: 'Refused by the service',
    schema_validation_failed: "Failed SafeHaul's checks",
    unauthorized: 'Key refused',
    not_configured: 'Not set up',
    // Not "Not set up": the key is there and this server cannot read it, which
    // needs a grant rather than a new key.
    credential_error: "Key can't be read",
    invalid_request: 'Invalid SafeHaul request',
    capability_unavailable: 'No service can do it',
    deadline_exceeded: 'Ran out of time',
    all_providers_failed: 'Every service failed',
    internal: 'Internal error',
});

export function describeCategory(category) {
    if (!category) return '';
    return CATEGORY_LABELS[category] || category;
}

const lowerFirst = (text) => text.charAt(0).toLowerCase() + text.slice(1);

/**
 * The services that did not answer before the one that did, each once with
 * its last reason, in the order they were reached.
 */
function stumblesOf(entry) {
    const answerer = entry?.outcome === 'success' ? entry.providerId : null;
    const reasons = new Map();
    for (const attempt of attemptsOf(entry)) {
        const id = attempt.providerId;
        if (!id || id === answerer) continue;
        let reason = null;
        if (attempt.status === 'skipped') reason = BACKUP_SKIPS[attempt.skipReason] || null;
        else if (attempt.status === 'attempted' && !attempt.success) reason = lowerFirst(describeCategory(attempt.category) || 'Failed');
        if (reason) reasons.set(id, reason);
    }
    return [...reasons];
}

/** "Google Gemini: resting. Groq answered.", at most two services named. */
function backupNote(entry, nameOf) {
    const answerer = nameOf(entry.providerId);
    const stumbles = stumblesOf(entry);
    if (stumbles.length === 0) {
        const failed = Number(entry.fallbackCount) || 0;
        return failed > 0
            ? `${answerer} answered after ${failed} other ${failed === 1 ? 'service' : 'services'} did not.`
            : `${answerer} answered while one before it was resting.`;
    }
    const named = stumbles.slice(0, 2).map(([id, reason]) => `${nameOf(id)}: ${reason}`);
    const more = stumbles.length - named.length;
    return `${named.join('; ')}${more > 0 ? `; ${more} more` : ''}. ${answerer} answered.`;
}

/**
 * What a task's answer said, where the task says it in a word. A fact-check
 * that answered "unsupported" is a request that worked, and also the reason no
 * article was published; left to "Done" alone it read as an unqualified pass,
 * so its badge takes the warning tone and its line says why. A photo check
 * that found no photo fitting is the same kind of answer, and so is an editor
 * that scored an article below the bar. The hourly check says whether the
 * service read its constant prompt right.
 */
const VERDICTS = Object.freeze({
    supported: Object.freeze({ note: 'The facts check out.', warn: false }),
    unsupported: Object.freeze({ note: "Found claims it couldn't back up, so the article was not published.", warn: true }),
    fits: Object.freeze({ note: 'Found a photo that fits the article.', warn: false }),
    no_fit: Object.freeze({ note: 'None of these photos fit the article.', warn: true }),
    meets_bar: Object.freeze({ note: 'Scored the article at or above the quality bar.', warn: false }),
    below_bar: Object.freeze({ note: 'Scored the article below the quality bar.', warn: true }),
    answered: Object.freeze({ note: null, warn: false }),
    wrong_answer: Object.freeze({ note: 'It answered, but wrongly.', warn: true }),
});

function verdictOf(entry) {
    if (!entry?.verdict) return null;
    return VERDICTS[entry.verdict] || { note: `Its answer: ${entry.verdict}.`, warn: false };
}

/**
 * A request's result: its badge and the plain line under it. The line says,
 * for Done by backup, who did not answer and who did; for Failed, why; and for
 * a task that reports a verdict, what its answer said.
 *
 * @returns {{ key: string, label: string, tone: string, note: string|null }}
 */
export function describeResult(entry, nameOf = (id) => id) {
    const key = resultOf(entry);
    const { label, tone } = RESULTS[key];
    if (key === 'failed') {
        const why = describeCategory(entry?.category);
        return { key, label, tone, note: why ? `${why}.` : null };
    }
    const verdict = verdictOf(entry);
    const note = [key === 'backup' ? backupNote(entry, nameOf) : null, verdict?.note].filter(Boolean).join(' ');
    return { key, label, tone: verdict?.warn ? 'warning' : tone, note: note || null };
}

/**
 * The services a request was tried with, in order: those the router asked
 * (`attemptedProviders`, the one that answered last), else the one it names.
 * A service passed over is not one it was tried with.
 */
export function servicesTried(entry) {
    const tried = Array.isArray(entry?.attemptedProviders) ? entry.attemptedProviders.filter(Boolean) : [];
    if (tried.length > 0) return [...new Set(tried)];
    return entry?.providerId ? [entry.providerId] : [];
}

/** "Groq", "Anthropic Claude, then Groq", or "—" when no service was tried. */
export function describeServices(entry, nameOf = (id) => id) {
    const names = servicesTried(entry).map(nameOf);
    if (names.length === 0) return '—';
    if (names.length === 1) return names[0];
    return `${names.slice(0, -1).join(', ')}, then ${names[names.length - 1]}`;
}

/** `2992` → `3.0s`. Milliseconds below a second stay milliseconds. */
export function formatDuration(ms) {
    if (!Number.isFinite(ms)) return '—';
    if (ms < 1000) return `${Math.round(ms)}ms`;
    return `${(ms / 1000).toFixed(1)}s`;
}

/** When a request was made, as the app writes a moment ("Nov 30, 2026, 04:41 PM"), or `null`. */
export function formatLogTime(timestamp) {
    const date = timestamp ? new Date(timestamp) : null;
    return date && !Number.isNaN(date.getTime()) ? formatDate(date, true) : null;
}

/**
 * One row of the log as its table, its card and its details show it.
 *
 * @param {object} entry a `listAiTelemetry` entry
 * @param {{ jobsByTask?: Map, nameOf?: (id: string) => string }} [context]
 */
export function describeLogEntry(entry, { jobsByTask = new Map(), nameOf = (id) => id } = {}) {
    const work = describeWork(entry, jobsByTask);
    const result = describeResult(entry, nameOf);
    const time = formatLogTime(entry?.timestamp);
    return {
        id: entry?.id ?? entry?.transactionId,
        entry,
        work,
        result,
        services: describeServices(entry, nameOf),
        time,
        took: formatDuration(entry?.latencyMs),
        label: [work.job, work.step, result.label, time || 'time unknown'].filter(Boolean).join(', '),
    };
}

/** One service's turn inside a request. */
export function describeAttempt(attempt) {
    if (attempt?.status === 'skipped') {
        return { tone: 'neutral', label: 'Skipped', detail: describeSkip(attempt.skipReason) };
    }
    if (attempt?.success) return { tone: 'success', label: 'Answered', detail: '' };
    return { tone: 'danger', label: 'Failed', detail: describeCategory(attempt?.category) };
}

/**
 * Why the router passed a service over during that request, in its details.
 *
 * Kept separate from `describeServiceForJob` in `aiJobsPresentation.js`: that
 * one answers "can this service answer this job right now" on the Jobs tab,
 * this one "why was it passed over during that request". Same vocabulary,
 * different tense.
 */
function describeSkip(reason) {
    switch (reason) {
        case 'incapable': return "can't do this work";
        case 'disabled': return 'turned off';
        case 'unconfigured': return 'not set up';
        case 'cooldown': return 'resting';
        case 'no_model': return 'no model to use';
        case 'credential_error': return "key can't be read";
        case 'too_many_images': return 'too many pages at once';
        case 'config_unavailable': return "settings couldn't be read";
        case 'not_run': return 'not reached: the test ran out of time';
        default: return 'passed over';
    }
}

/**
 * What the router did after a turn that did not answer. A service is asked
 * for each of its model versions in turn, so the next turn can be the same
 * service again: on another version, or, after a stated wait or a retry, on
 * the same one.
 */
export function describeNextStep(attempts, index, nameOf = (id) => id) {
    const attempt = attempts[index];
    const next = attempts.slice(index + 1).find((candidate) => candidate?.status === 'attempted');
    if (next?.providerId !== attempt.providerId) return `Moved on to ${nameOf(attempt.nextProviderId)}`;
    return next.model && next.model !== attempt.model ? 'Tried another version' : 'Tried again';
}

/** What a request asked of a service, in plain words. */
const NEEDS = Object.freeze({
    text: 'text',
    structured_json: "SafeHaul's answer format",
    vision: 'reading photos',
    multi_image: 'several photos at once',
    long_context: 'long texts',
    article_writing: 'writing articles',
});

/** "Reading photos and SafeHaul's answer format", or `null` for nothing recorded. */
export function describeNeeds(capabilities = []) {
    const words = [...new Set((Array.isArray(capabilities) ? capabilities : []).map((need) => NEEDS[need] || need))];
    if (words.length === 0) return null;
    const text = joinNames(words);
    return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * The service's own account of a test probe that failed, in one short line:
 * `HTTP 404 · model_not_found`, the difference between a withdrawn model and a
 * busy minute. Safe by construction: a status is a number, and the code was
 * checked against a short single-token pattern before it left the server; a
 * service's error *message* never is.
 */
export function describeProbeDetail(probe) {
    const parts = [];
    if (Number.isInteger(probe?.httpStatus)) parts.push(`HTTP ${probe.httpStatus}`);
    if (probe?.vendorCode) parts.push(probe.vendorCode);
    if (parts.length === 0 && probe?.category) parts.push(describeCategory(probe.category));
    return parts.join(' · ');
}
