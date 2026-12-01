import { createRequire } from 'module';
import { describe, expect, it } from 'vitest';

import {
    RESULTS,
    describeAttempt,
    describeCategory,
    describeLogEntry,
    describeNeeds,
    describeNextStep,
    describeProbeDetail,
    describeResult,
    describeServices,
    describeTaskWords,
    describeWork,
    formatDuration,
    formatLogTime,
    indexJobsByTask,
    resultOf,
    servicesTried,
} from './aiLogPresentation';

// The server's own lists: `functions/` is CommonJS and deployed on its own, so
// the screen cannot import them; it reads the jobs from `routing.jobs` instead.
const require = createRequire(import.meta.url);
const { TASK_TYPES } = require('../../../../../functions/ai/tasks/contract.js');
const { JOBS, jobForTaskType } = require('../../../../../functions/ai/registry/jobs.js');

/** `routing.jobs` as `listAiProviders` sends it, without the orders. */
const ROUTING_JOBS = JOBS.map((job) => ({ id: job.id, label: job.label, taskTypes: [...job.taskTypes] }));
const BY_TASK = indexJobsByTask(ROUTING_JOBS);

const NAMES = { anthropic: 'Anthropic Claude', gemini: 'Google Gemini', groq: 'Groq', mistral: 'Mistral' };
const nameOf = (id) => NAMES[id] || id;

const tried = (providerId, extra = {}) => ({ providerId, status: 'attempted', success: false, ...extra });
const answered = (providerId, extra = {}) => ({ providerId, status: 'attempted', success: true, ...extra });
const skipped = (providerId, skipReason) => ({ providerId, status: 'skipped', skipReason, success: false });

const FORBIDDEN = /provider|vendor|credential|capabilit|telemetry/i;

describe('each request\'s job, from the server\'s list of jobs', () => {
    it('gives every task type the server knows plain words', () => {
        for (const taskType of Object.values(TASK_TYPES)) {
            const words = describeTaskWords(taskType);
            expect(words, taskType).toBeTruthy();
            expect(words, taskType).not.toMatch(/_/);
        }
    });

    it('names the job each task type belongs to, with its step when the job has more than one', () => {
        for (const job of JOBS) {
            for (const taskType of job.taskTypes) {
                const work = describeWork({ taskType }, BY_TASK);
                expect(work.job, taskType).toBe(job.label);
                expect(work.step, taskType).toBe(job.taskTypes.length > 1 ? describeTaskWords(taskType) : null);
            }
        }
        expect(describeWork({ taskType: 'article_fact_check' }, BY_TASK))
            .toEqual({ job: 'Write daily blog articles', step: 'Fact-checking an article' });
        expect(describeWork({ taskType: 'mvr_extraction' }, BY_TASK))
            .toEqual({ job: 'Import PSP and MVR reports', step: 'Reading an MVR' });
        expect(describeWork({ taskType: 'cdl_extraction' }, BY_TASK))
            .toEqual({ job: "Read a driver's licence photo", step: null });
    });

    it('reads a health check as a connection test, from the Test button or the hourly check, and in no job', () => {
        expect(jobForTaskType('health_check')).toBeNull();
        expect(describeWork({ taskType: 'health_check', trigger: 'manual' }, BY_TASK))
            .toEqual({ job: 'Connection test', step: 'Test button' });
        expect(describeWork({ taskType: 'health_check' }, BY_TASK))
            .toEqual({ job: 'Connection test', step: 'Hourly check' });
    });

    it('lets a task type the server adds to a job follow the job before this screen has words for it', () => {
        const byTask = indexJobsByTask([{ id: 'blog', label: 'Write daily blog articles', taskTypes: ['article_generation', 'article_outline'] }]);
        expect(describeWork({ taskType: 'article_outline' }, byTask)).toEqual({ job: 'Write daily blog articles', step: null });
    });

    it('says what a request was in its own words while the jobs are not loaded', () => {
        expect(describeWork({ taskType: 'psp_report_extraction' })).toEqual({ job: 'Reading a PSP report', step: null });
        expect(describeWork({ taskType: 'some_new_task' })).toEqual({ job: 'some_new_task', step: null });
        expect(describeWork({})).toEqual({ job: 'Unknown work', step: null });
        expect(indexJobsByTask(null).size).toBe(0);
    });
});

describe('the result: Done, Done by backup, Failed', () => {
    it('is Done when the first service that could answer did', () => {
        const entry = { outcome: 'success', providerId: 'anthropic', fallbackCount: 0, attempts: [answered('anthropic')] };
        expect(resultOf(entry)).toBe('done');
        expect(describeResult(entry, nameOf)).toEqual({ key: 'done', label: 'Done', tone: 'success', note: null });
    });

    it('is Done by backup when a service before it was tried and did not answer', () => {
        const entry = {
            outcome: 'success', providerId: 'groq', fallbackCount: 1,
            attempts: [tried('anthropic', { category: 'rate_limited', nextProviderId: 'groq' }), answered('groq')],
        };
        expect(describeResult(entry, nameOf)).toEqual({
            key: 'backup', label: 'Done by backup', tone: 'info',
            note: 'Anthropic Claude: too many requests. Groq answered.',
        });
    });

    it('is Done by backup when a service before it was resting, or its key could not be read', () => {
        const resting = {
            outcome: 'success', providerId: 'groq', fallbackCount: 0, cooldownSkipped: 1,
            attempts: [skipped('gemini', 'cooldown'), answered('groq')],
        };
        expect(describeResult(resting, nameOf).label).toBe('Done by backup');
        expect(describeResult(resting, nameOf).note).toBe('Google Gemini: resting. Groq answered.');

        const unreadable = {
            outcome: 'success', providerId: 'groq', fallbackCount: 0, cooldownSkipped: 0,
            attempts: [skipped('mistral', 'credential_error'), answered('groq')],
        };
        expect(resultOf(unreadable)).toBe('backup');
        expect(describeResult(unreadable, nameOf).note).toBe("Mistral: key can't be read. Groq answered.");
    });

    it('stays Done when the services passed over were off, without a key or unable to do the work', () => {
        const entry = {
            outcome: 'success', providerId: 'groq', fallbackCount: 0, cooldownSkipped: 0,
            attempts: [skipped('cerebras', 'incapable'), skipped('sambanova', 'disabled'), skipped('mistral', 'unconfigured'), answered('groq')],
        };
        expect(resultOf(entry)).toBe('done');
    });

    it('stays Done when the service that answered first failed on another of its own versions', () => {
        const entry = {
            outcome: 'success', providerId: 'mistral', fallbackCount: 0,
            attempts: [tried('mistral', { category: 'model_unavailable', nextProviderId: 'mistral' }), answered('mistral')],
        };
        expect(describeResult(entry, nameOf)).toMatchObject({ key: 'done', note: null });
    });

    it('names two services that did not answer, and counts the rest', () => {
        const entry = {
            outcome: 'success', providerId: 'groq', fallbackCount: 2, cooldownSkipped: 1,
            attempts: [
                skipped('gemini', 'cooldown'),
                tried('anthropic', { category: 'timeout' }),
                tried('mistral', { category: 'quota_exceeded' }),
                answered('groq'),
            ],
        };
        expect(describeResult(entry, nameOf).note)
            .toBe('Google Gemini: resting; Anthropic Claude: timed out; 1 more. Groq answered.');
    });

    it('still says a backup answered when the request kept no timeline', () => {
        expect(describeResult({ outcome: 'success', providerId: 'groq', fallbackCount: 2 }, nameOf).note)
            .toBe('Groq answered after 2 other services did not.');
        expect(describeResult({ outcome: 'success', providerId: 'groq', fallbackCount: 1 }, nameOf).note)
            .toBe('Groq answered after 1 other service did not.');
        expect(describeResult({ outcome: 'success', providerId: 'groq', cooldownSkipped: 1 }, nameOf).note)
            .toBe('Groq answered while one before it was resting.');
    });

    it('is Failed with the reason in plain words, whatever else it carries', () => {
        expect(describeResult({ outcome: 'failure', category: 'all_providers_failed', fallbackCount: 2 }, nameOf))
            .toEqual({ key: 'failed', label: 'Failed', tone: 'danger', note: 'Every service failed.' });
        expect(describeResult({ outcome: 'failure', category: 'provider_request_rejected' }, nameOf).note)
            .toBe('Refused by the service.');
        expect(describeResult({ outcome: 'failure' }, nameOf).note).toBeNull();
        expect(resultOf({})).toBe('failed');
    });

    it('says what a fact-check or the hourly check answered, and flags an answer that stopped the work', () => {
        const refused = describeResult({ outcome: 'success', providerId: 'mistral', verdict: 'unsupported' }, nameOf);
        expect(refused).toEqual({
            key: 'done', label: 'Done', tone: 'warning',
            note: "Found claims it couldn't back up, so the article was not published.",
        });
        expect(describeResult({ outcome: 'success', verdict: 'supported' }, nameOf))
            .toMatchObject({ tone: 'success', note: 'The facts check out.' });
        expect(describeResult({ outcome: 'success', verdict: 'wrong_answer' }, nameOf))
            .toMatchObject({ tone: 'warning', note: 'It answered, but wrongly.' });
        expect(describeResult({ outcome: 'success', verdict: 'answered' }, nameOf)).toMatchObject({ tone: 'success', note: null });
        expect(describeResult({ outcome: 'success', verdict: 'maybe' }, nameOf).note).toBe('Its answer: maybe.');
        // The photo check: a photo that fits, or none of those it was shown.
        expect(describeResult({ outcome: 'success', verdict: 'fits' }, nameOf))
            .toMatchObject({ tone: 'success', note: 'Found a photo that fits the article.' });
        expect(describeResult({ outcome: 'success', verdict: 'no_fit' }, nameOf))
            .toMatchObject({ label: 'Done', tone: 'warning', note: 'None of these photos fit the article.' });
        // The photo job has three steps now: an older article's searches and
        // SafeHaul screen are asked for as well.
        expect(describeWork({ taskType: 'article_image_selection' }, BY_TASK))
            .toEqual({ job: 'Choose article photos', step: 'Choosing a photo for an article' });
        expect(describeWork({ taskType: 'article_image_queries' }, BY_TASK))
            .toEqual({ job: 'Choose article photos', step: 'Writing photo searches for an older article' });
        expect(describeWork({ taskType: 'article_cover_choice' }, BY_TASK))
            .toEqual({ job: 'Choose article photos', step: 'Matching an older article to its SafeHaul screen' });
        // The editor scores in the blog's own job; a score below the bar is an
        // answer that held an article back, so it takes the warning tone.
        expect(describeWork({ taskType: 'article_editor_review' }, BY_TASK))
            .toEqual({ job: 'Write daily blog articles', step: 'Scoring an article as its editor' });
        expect(describeResult({ outcome: 'success', verdict: 'meets_bar' }, nameOf))
            .toMatchObject({ label: 'Done', tone: 'success', note: 'Scored the article at or above the quality bar.' });
        expect(describeResult({ outcome: 'success', verdict: 'below_bar' }, nameOf))
            .toMatchObject({ label: 'Done', tone: 'warning', note: 'Scored the article below the quality bar.' });

        const backupRefused = describeResult({
            outcome: 'success', providerId: 'groq', fallbackCount: 1, verdict: 'unsupported',
            attempts: [tried('anthropic', { category: 'timeout' }), answered('groq')],
        }, nameOf);
        expect(backupRefused).toMatchObject({ label: 'Done by backup', tone: 'warning' });
        expect(backupRefused.note).toBe("Anthropic Claude: timed out. Groq answered. Found claims it couldn't back up, so the article was not published.");
    });

    it('has one label and tone per result', () => {
        expect(RESULTS).toEqual({
            done: { label: 'Done', tone: 'success' },
            backup: { label: 'Done by backup', tone: 'info' },
            failed: { label: 'Failed', tone: 'danger' },
        });
    });
});

describe('the services a request was tried with', () => {
    it('names the one that answered, or each tried in order, and nothing passed over', () => {
        expect(describeServices({ outcome: 'success', providerId: 'groq', attemptedProviders: ['groq'] }, nameOf)).toBe('Groq');
        expect(describeServices({ outcome: 'success', providerId: 'groq', attemptedProviders: ['anthropic', 'groq'] }, nameOf))
            .toBe('Anthropic Claude, then Groq');
        expect(describeServices({ outcome: 'failure', attemptedProviders: ['gemini', 'anthropic', 'groq'] }, nameOf))
            .toBe('Google Gemini, Anthropic Claude, then Groq');
        // A connection test names its service and nothing else.
        expect(describeServices({ outcome: 'failure', providerId: 'mistral' }, nameOf)).toBe('Mistral');
        expect(describeServices({ outcome: 'failure', attemptedProviders: [] }, nameOf)).toBe('—');
        expect(servicesTried({ attemptedProviders: ['groq', 'groq'] })).toEqual(['groq']);
    });
});

describe('a request\'s details', () => {
    it('says each service\'s turn and why it was passed over', () => {
        expect(describeAttempt(answered('groq'))).toEqual({ tone: 'success', label: 'Answered', detail: '' });
        expect(describeAttempt(tried('gemini', { category: 'quota_exceeded' })))
            .toEqual({ tone: 'danger', label: 'Failed', detail: 'Usage limit reached' });
        const skips = {
            incapable: "can't do this work",
            disabled: 'turned off',
            unconfigured: 'not set up',
            cooldown: 'resting',
            no_model: 'no model to use',
            credential_error: "key can't be read",
            too_many_images: 'too many pages at once',
            config_unavailable: "settings couldn't be read",
            not_run: 'not reached: the test ran out of time',
            retired: 'passed over',
        };
        for (const [reason, words] of Object.entries(skips)) {
            expect(describeAttempt(skipped('groq', reason))).toEqual({ tone: 'neutral', label: 'Skipped', detail: words });
        }
    });

    it('says where the router went next, by the service\'s name', () => {
        const attempts = [
            tried('gemini', { model: 'a', nextProviderId: 'mistral' }),
            tried('mistral', { model: 'b', nextProviderId: 'mistral' }),
            tried('mistral', { model: 'c', nextProviderId: 'mistral' }),
            answered('mistral', { model: 'c' }),
        ];
        expect(describeNextStep(attempts, 0, nameOf)).toBe('Moved on to Mistral');
        expect(describeNextStep(attempts, 1, nameOf)).toBe('Tried another version');
        expect(describeNextStep(attempts, 2, nameOf)).toBe('Tried again');
    });

    it('says what the request needed in plain words', () => {
        expect(describeNeeds(['vision', 'structured_json'])).toBe("Reading photos and SafeHaul's answer format");
        expect(describeNeeds(['article_writing', 'structured_json', 'long_context', 'text']))
            .toBe("Writing articles, SafeHaul's answer format, long texts and text");
        expect(describeNeeds([])).toBeNull();
        expect(describeNeeds(undefined)).toBeNull();
    });

    it('describes one row for the table, its card and its details', () => {
        // The time is written on this computer's clock: pinned, so it reads the same anywhere.
        const zone = process.env.TZ;
        process.env.TZ = 'UTC';
        let row;
        try {
            row = describeLogEntry({
                id: 't1', taskType: 'article_generation', outcome: 'success', providerId: 'groq', latencyMs: 18400,
                fallbackCount: 0, cooldownSkipped: 1, attemptedProviders: ['groq'],
                attempts: [skipped('gemini', 'cooldown'), answered('groq')], timestamp: '2026-11-30T22:38:00.000Z',
            }, { jobsByTask: BY_TASK, nameOf });
        } finally {
            if (zone === undefined) delete process.env.TZ;
            else process.env.TZ = zone;
        }
        expect(row).toMatchObject({
            id: 't1',
            work: { job: 'Write daily blog articles', step: 'Writing an article' },
            result: { label: 'Done by backup', note: 'Google Gemini: resting. Groq answered.' },
            services: 'Groq',
            took: '18.4s',
        });
        expect(row.time).toBe('Nov 30, 2026, 10:38 PM');
        expect(row.label).toBe(`Write daily blog articles, Writing an article, Done by backup, ${row.time}`);
        expect(describeLogEntry({ id: 't2', taskType: 'cdl_extraction', outcome: 'failure' }).label)
            .toBe('Reading a licence photo, Failed, time unknown');
    });
});

describe('the words', () => {
    it('never say provider, vendor, credential, capability or telemetry', () => {
        const categories = [
            'timeout', 'network', 'provider_unavailable', 'quota_exceeded', 'rate_limited', 'model_unavailable',
            'malformed_response', 'output_truncated', 'provider_request_rejected', 'schema_validation_failed',
            'unauthorized', 'not_configured', 'credential_error', 'invalid_request', 'capability_unavailable',
            'deadline_exceeded', 'all_providers_failed', 'internal',
        ];
        for (const category of categories) {
            expect(describeCategory(category), category).not.toMatch(FORBIDDEN);
            expect(describeCategory(category), category).not.toBe(category);
        }
        for (const taskType of Object.values(TASK_TYPES)) expect(describeTaskWords(taskType)).not.toMatch(FORBIDDEN);
    });

    it('show an unknown category as it came, rather than guess', () => {
        expect(describeCategory('brand_new')).toBe('brand_new');
        expect(describeCategory(undefined)).toBe('');
    });

    it('keep a failed test\'s status and code, else its reason', () => {
        expect(describeProbeDetail({ httpStatus: 404, vendorCode: 'model_not_found', category: 'model_unavailable' }))
            .toBe('HTTP 404 · model_not_found');
        expect(describeProbeDetail({ category: 'provider_request_rejected' })).toBe('Refused by the service');
        expect(describeProbeDetail({})).toBe('');
    });

    it('write durations and times as the app does', () => {
        expect(formatDuration(812)).toBe('812ms');
        expect(formatDuration(2992)).toBe('3.0s');
        expect(formatDuration(undefined)).toBe('—');
        expect(formatLogTime(null)).toBeNull();
        expect(formatLogTime('not a time')).toBeNull();
    });
});
