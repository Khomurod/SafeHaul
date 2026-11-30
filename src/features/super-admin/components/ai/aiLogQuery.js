/**
 * What AI Integrations → Log asks `listAiTelemetry` for, and which rows of its
 * answer it shows.
 *
 * The callable takes one task type, a result of success or failure, one
 * service, a search and two dates (`functions/ai/callables/telemetry.js`), and
 * reads one window of the newest requests that match: 100 by default. Each
 * filter goes to the server where the server can apply it exactly, and the rest
 * narrows that window here:
 *
 *  - **Job.** A job of one task type is sent as that task type. A job of
 *    several (PSP and MVR reports, company documents, the blog) cannot be: the
 *    callable takes one, and it stays as it is, since Production's older screen
 *    reads it too. So its requests are picked from the window, as the old
 *    Articles filter picked an article's two. Connection tests are the
 *    `health_check` task type.
 *  - **Result.** Failed is the server's `failure`; Done and Done by backup are
 *    both its `success`, told apart here (`resultOf`).
 *  - **Service.** Sent as the service. The server also matches a request that
 *    only passed the service over, which would list requests the service never
 *    saw, so only those it was tried with are kept.
 *  - **Dates.** Both days included, on the viewer's calendar: From is sent as
 *    the moment its day starts here, To as the moment the next day starts,
 *    because the server's end is exclusive and a bare date is midnight UTC.
 *
 * When the window was full (`truncated`), older matches can exist beyond it, and
 * the tab says so rather than presenting a window as everything.
 */

import { CONNECTION_TEST, resultOf, servicesTried } from './aiLogPresentation';

/** The Job filter's value for connection tests. */
export const CONNECTION_TESTS = 'connection_tests';

/** The Result segments, in the order the toolbar shows them. */
export const LOG_RESULTS = Object.freeze([
    Object.freeze({ id: 'all', label: 'All' }),
    Object.freeze({ id: 'done', label: 'Done' }),
    Object.freeze({ id: 'backup', label: 'Done by backup' }),
    Object.freeze({ id: 'failed', label: 'Failed' }),
]);

/** The fields behind Filters, each back to "any" when cleared. */
export const FILTER_FIELDS = Object.freeze({ jobId: '', providerId: '', from: '', to: '' });

export const EMPTY_FILTERS = Object.freeze({ result: 'all', search: '', ...FILTER_FIELDS });

/** The Job filter's choices: the server's jobs, then connection tests. */
export function jobChoices(jobs = []) {
    return [
        ...(Array.isArray(jobs) ? jobs : []).map((job) => ({ value: job.id, label: job.label })),
        { value: CONNECTION_TESTS, label: 'Connection tests' },
    ];
}

/** How many of the fields behind Filters apply, for the button's count. */
export function countFilters(filters) {
    return Object.keys(FILTER_FIELDS).filter((key) => filters[key] !== '').length;
}

/** Whether anything narrows the log: a result, the search or a field behind Filters. */
export function isNarrowed(filters) {
    return filters.result !== 'all' || filters.search.trim() !== '' || countFilters(filters) > 0;
}

/**
 * A day from a date field (`2026-11-30`) as the moment it starts on this
 * device's calendar, `offset` days later, in ISO form; `''` for none.
 */
export function dayStart(day, offset = 0) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day || '');
    if (!match) return '';
    const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + offset);
    return Number.isNaN(date.getTime()) ? '' : date.toISOString();
}

/** The task types a Job choice covers, or `null` for any. */
function taskTypesOf(jobId, jobs) {
    if (!jobId) return null;
    if (jobId === CONNECTION_TESTS) return [CONNECTION_TEST];
    const job = (Array.isArray(jobs) ? jobs : []).find((entry) => entry.id === jobId);
    return job ? [...(job.taskTypes || [])] : null;
}

/**
 * The request for the server (`payload`, without the filters that are not set)
 * and the test each row of its answer must pass to be shown (`matches`).
 *
 * @param {typeof EMPTY_FILTERS} filters
 * @param {object[]} jobs `routing.jobs`
 * @returns {{ payload: Record<string, string>, matches: (entry: object) => boolean }}
 */
export function buildLogQuery(filters = EMPTY_FILTERS, jobs = []) {
    const taskTypes = taskTypesOf(filters.jobId, jobs);
    let outcome = '';
    if (filters.result === 'failed') outcome = 'failure';
    else if (filters.result === 'done' || filters.result === 'backup') outcome = 'success';

    const payload = Object.fromEntries(Object.entries({
        taskType: taskTypes?.length === 1 ? taskTypes[0] : '',
        outcome,
        providerId: filters.providerId || '',
        search: (filters.search || '').trim(),
        from: dayStart(filters.from),
        to: dayStart(filters.to, 1),
    }).filter(([, value]) => value !== ''));

    const matches = (entry) => (!taskTypes || taskTypes.includes(entry?.taskType))
        && (!filters.providerId || servicesTried(entry).includes(filters.providerId))
        && (!filters.result || filters.result === 'all' || resultOf(entry) === filters.result);

    return { payload, matches };
}
