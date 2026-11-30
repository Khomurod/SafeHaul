import { describe, expect, it } from 'vitest';

import {
    CONNECTION_TESTS,
    EMPTY_FILTERS,
    LOG_RESULTS,
    buildLogQuery,
    countFilters,
    dayStart,
    isNarrowed,
    jobChoices,
} from './aiLogQuery';

const JOBS = [
    { id: 'licence_photo', label: "Read a driver's licence photo", taskTypes: ['cdl_extraction'] },
    { id: 'reports', label: 'Import PSP and MVR reports', taskTypes: ['psp_report_extraction', 'mvr_extraction'] },
    {
        id: 'blog',
        label: 'Write daily blog articles',
        taskTypes: ['article_generation', 'article_fact_check', 'capability_claim_check', 'topic_selection'],
    },
];

const filters = (patch) => ({ ...EMPTY_FILTERS, ...patch });
const entry = (taskType, extra = {}) => ({ taskType, outcome: 'success', providerId: 'groq', attemptedProviders: ['groq'], ...extra });

describe('the Job filter', () => {
    it('offers the server\'s jobs, then connection tests', () => {
        expect(jobChoices(JOBS)).toEqual([
            { value: 'licence_photo', label: "Read a driver's licence photo" },
            { value: 'reports', label: 'Import PSP and MVR reports' },
            { value: 'blog', label: 'Write daily blog articles' },
            { value: CONNECTION_TESTS, label: 'Connection tests' },
        ]);
        expect(jobChoices(undefined)).toEqual([{ value: CONNECTION_TESTS, label: 'Connection tests' }]);
    });

    it('sends a job of one kind of request as that task type', () => {
        const { payload, matches } = buildLogQuery(filters({ jobId: 'licence_photo' }), JOBS);
        expect(payload).toEqual({ taskType: 'cdl_extraction' });
        expect(matches(entry('cdl_extraction'))).toBe(true);
    });

    it('picks a job of several kinds from the answer, since the server takes one task type', () => {
        const { payload, matches } = buildLogQuery(filters({ jobId: 'blog' }), JOBS);
        expect(payload).toEqual({});
        for (const taskType of JOBS[2].taskTypes) expect(matches(entry(taskType)), taskType).toBe(true);
        expect(matches(entry('cdl_extraction'))).toBe(false);
        expect(matches(entry('health_check'))).toBe(false);

        const reports = buildLogQuery(filters({ jobId: 'reports' }), JOBS);
        expect(reports.payload).toEqual({});
        expect(reports.matches(entry('mvr_extraction'))).toBe(true);
        expect(reports.matches(entry('article_generation'))).toBe(false);
    });

    it('sends connection tests as the health check task type', () => {
        const { payload, matches } = buildLogQuery(filters({ jobId: CONNECTION_TESTS }), JOBS);
        expect(payload).toEqual({ taskType: 'health_check' });
        expect(matches(entry('health_check', { trigger: 'manual' }))).toBe(true);
    });

    it('asks for everything while no job is chosen, or the chosen one is no longer listed', () => {
        expect(buildLogQuery(filters({}), JOBS).payload).toEqual({});
        const gone = buildLogQuery(filters({ jobId: 'retired_job' }), JOBS);
        expect(gone.payload).toEqual({});
        expect(gone.matches(entry('cdl_extraction'))).toBe(true);
    });
});

describe('the Result filter', () => {
    const done = entry('cdl_extraction', { fallbackCount: 0 });
    const backup = entry('cdl_extraction', { fallbackCount: 1, attemptedProviders: ['anthropic', 'groq'] });
    const failed = entry('cdl_extraction', { outcome: 'failure', category: 'timeout' });

    it('offers All, Done, Done by backup and Failed', () => {
        expect(LOG_RESULTS.map((item) => item.label)).toEqual(['All', 'Done', 'Done by backup', 'Failed']);
    });

    it('sends Failed as the server\'s failure', () => {
        const { payload, matches } = buildLogQuery(filters({ result: 'failed' }), JOBS);
        expect(payload).toEqual({ outcome: 'failure' });
        expect([done, backup, failed].filter(matches)).toEqual([failed]);
    });

    it('sends Done and Done by backup as the server\'s success, and tells them apart here', () => {
        const asDone = buildLogQuery(filters({ result: 'done' }), JOBS);
        expect(asDone.payload).toEqual({ outcome: 'success' });
        expect([done, backup, failed].filter(asDone.matches)).toEqual([done]);

        const asBackup = buildLogQuery(filters({ result: 'backup' }), JOBS);
        expect(asBackup.payload).toEqual({ outcome: 'success' });
        expect([done, backup, failed].filter(asBackup.matches)).toEqual([backup]);
    });

    it('combines with a job in one request', () => {
        expect(buildLogQuery(filters({ result: 'failed', jobId: 'licence_photo' }), JOBS).payload)
            .toEqual({ taskType: 'cdl_extraction', outcome: 'failure' });
        expect(buildLogQuery(filters({ result: 'backup', jobId: 'blog' }), JOBS).payload)
            .toEqual({ outcome: 'success' });
    });
});

describe('the Service filter', () => {
    it('sends the service, and keeps only the requests it was tried with', () => {
        const { payload, matches } = buildLogQuery(filters({ providerId: 'anthropic' }), JOBS);
        expect(payload).toEqual({ providerId: 'anthropic' });
        // It answered; it failed before a backup did; it failed with the rest.
        expect(matches(entry('cdl_extraction', { providerId: 'anthropic', attemptedProviders: ['anthropic'] }))).toBe(true);
        expect(matches(entry('cdl_extraction', { attemptedProviders: ['anthropic', 'groq'] }))).toBe(true);
        expect(matches({ taskType: 'cdl_extraction', outcome: 'failure', attemptedProviders: ['groq', 'anthropic'] })).toBe(true);
        // The server also matches a request that only passed it over.
        expect(matches(entry('cdl_extraction', {
            attempts: [{ providerId: 'anthropic', status: 'skipped', skipReason: 'cooldown' }],
        }))).toBe(false);
    });

    it('matches a connection test by the service it tested', () => {
        const { matches } = buildLogQuery(filters({ providerId: 'mistral' }), JOBS);
        expect(matches({ taskType: 'health_check', trigger: 'manual', outcome: 'failure', providerId: 'mistral' })).toBe(true);
    });
});

describe('the search and the dates', () => {
    it('sends the search without the spaces around it, and nothing for blanks', () => {
        expect(buildLogQuery(filters({ search: '  quota ' }), JOBS).payload).toEqual({ search: 'quota' });
        expect(buildLogQuery(filters({ search: '   ' }), JOBS).payload).toEqual({});
    });

    it('includes both days, on this device\'s calendar', () => {
        const { payload } = buildLogQuery(filters({ from: '2026-11-01', to: '2026-11-30' }), JOBS);
        expect(payload).toEqual({
            from: new Date(2026, 10, 1).toISOString(),
            to: new Date(2026, 11, 1).toISOString(),
        });
        expect(dayStart('2026-12-31', 1)).toBe(new Date(2027, 0, 1).toISOString());
        expect(dayStart('')).toBe('');
        expect(dayStart('12/01/2026')).toBe('');
    });
});

describe('how much is narrowed', () => {
    it('counts only the fields behind Filters on the button', () => {
        expect(countFilters(filters({ result: 'failed', search: 'x' }))).toBe(0);
        expect(countFilters(filters({ jobId: 'blog', providerId: 'groq', from: '2026-11-01', to: '' }))).toBe(3);
    });

    it('says the list is narrowed by a result, a search or a field', () => {
        expect(isNarrowed(EMPTY_FILTERS)).toBe(false);
        expect(isNarrowed(filters({ result: 'done' }))).toBe(true);
        expect(isNarrowed(filters({ search: 'gemini' }))).toBe(true);
        expect(isNarrowed(filters({ search: '   ' }))).toBe(false);
        expect(isNarrowed(filters({ to: '2026-11-30' }))).toBe(true);
    });
});
