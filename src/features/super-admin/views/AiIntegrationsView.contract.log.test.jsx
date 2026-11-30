/**
 * The Log tab: every AI request, by job, service and result, its filters, its
 * details, and the page's four tabs.
 *
 * Part of the AiIntegrationsView contract suite. The fixtures, callable stubs,
 * spies and the security-proof context live in
 * `AiIntegrationsView.contract.support.jsx`; the jobs there are the server's
 * five (`routing.jobs`). Each `vi.mock` below has to stay in this file, because
 * vitest hoists it per file and cannot register one from a helper.
 */

import React from 'react';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('firebase/functions', async () => (await import('./AiIntegrationsView.contract.support')).firebaseFunctionsMock());
vi.mock('@lib/firebase', async () => (await import('./AiIntegrationsView.contract.support')).libFirebaseMock());
vi.mock('firebase/auth', async () => (await import('./AiIntegrationsView.contract.support')).firebaseAuthMock());
vi.mock('@shared/components/feedback', async () => (await import('./AiIntegrationsView.contract.support')).feedbackMock());

import { AiIntegrationsView } from './AiIntegrationsView';
import {
    callables,
    PROVIDERS,
    REAL_SECRET,
    routingFor,
    stubCallables,
    renderInRouter,
    renderView,
    resetHarness,
} from './AiIntegrationsView.contract.support';

// Times are written on this computer's clock: pinned, so they read the same anywhere.
let zone;

beforeEach(() => {
    resetHarness();
    zone = process.env.TZ;
    process.env.TZ = 'UTC';
});

afterEach(() => {
    vi.useRealTimers();
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
});

// --- requests as `listAiTelemetry` returns them -----------------------------

/** A licence read two services could not answer before Groq did. */
const BACKUP = {
    id: 't1',
    transactionId: '6f2a-1111',
    taskType: 'cdl_extraction',
    providerId: 'groq',
    model: 'qwen/qwen3.6-27b',
    outcome: 'success',
    latencyMs: 2992,
    fallbackCount: 2,
    cooldownSkipped: 0,
    attemptedProviders: ['gemini', 'mistral', 'groq'],
    requiredCapabilities: ['vision', 'structured_json'],
    inputSummary: '1 image (image/jpeg), 6 structured fields requested',
    timestamp: '2026-08-17T09:14:00Z',
    attempts: [
        {
            providerId: 'gemini', model: 'gemini-3.6-flash', attemptNumber: 1,
            status: 'attempted', success: false, category: 'quota_exceeded',
            httpStatus: 429, latencyMs: 812, nextProviderId: 'mistral',
        },
        {
            providerId: 'mistral', model: 'mistral-large-latest', attemptNumber: 2,
            status: 'attempted', success: false, category: 'model_unavailable',
            httpStatus: 404, latencyMs: 240, nextProviderId: 'groq',
        },
        {
            providerId: 'groq', model: 'qwen/qwen3.6-27b', attemptNumber: 3,
            status: 'attempted', success: true, latencyMs: 1940, schemaValid: true,
        },
    ],
};

/** An article the first service wrote. */
const DONE = {
    id: 't2', transactionId: '7b3c-2222', taskType: 'article_generation', providerId: 'gemini', model: 'gemini-3.7-flash',
    outcome: 'success', latencyMs: 15400, fallbackCount: 0, cooldownSkipped: 0, attemptedProviders: ['gemini'],
    timestamp: '2026-08-17T08:00:00Z',
    attempts: [{ providerId: 'gemini', attemptNumber: 1, status: 'attempted', success: true }],
};

/** A PSP report no service could read. */
const FAILED = {
    id: 't3', transactionId: '8c4d-3333', taskType: 'psp_report_extraction', outcome: 'failure',
    category: 'all_providers_failed', latencyMs: 45000, fallbackCount: 1, attemptedProviders: ['groq', 'mistral'],
    timestamp: '2026-08-17T07:30:00Z',
    attempts: [
        { providerId: 'groq', attemptNumber: 1, status: 'attempted', success: false, category: 'timeout', nextProviderId: 'mistral' },
        { providerId: 'mistral', attemptNumber: 2, status: 'attempted', success: false, category: 'timeout' },
    ],
};

const ENTRIES = [BACKUP, DONE, FAILED];

/**
 * Requests only a later read returns. Each filter narrows the rows already on
 * screen at once, so a test of what the server is asked waits for one of these
 * to appear: they cannot until the new read has answered.
 */
const LATER_FAILED = {
    id: 't9', transactionId: 'a1b2-9999', taskType: 'edoc_field_placement', outcome: 'failure',
    category: 'provider_request_rejected', latencyMs: 812, attemptedProviders: ['gemini'], timestamp: '2026-08-16T12:00:00Z',
    attempts: [{ providerId: 'gemini', attemptNumber: 1, status: 'attempted', success: false, category: 'provider_request_rejected' }],
};
const LATER_DONE = { ...LATER_FAILED, id: 't10', outcome: 'success', category: undefined, providerId: 'gemini', fallbackCount: 0 };
const LATER_LICENCE = { ...BACKUP, id: 't11', transactionId: 'b2c3-1010', timestamp: '2026-08-16T11:00:00Z' };

const answer = (entries = ENTRIES, extra = {}) => ({ data: { entries, truncated: false, windowSize: entries.length, ...extra } });
const stubLog = (entries = ENTRIES, extra = {}) => stubCallables({
    listAiTelemetry: vi.fn(async () => answer(entries, extra)),
});

/** The table of requests, once it holds `count` rows. */
async function logTable(count) {
    const table = await screen.findByRole('table', { name: 'AI requests' });
    await waitFor(() => expect(within(table).queryAllByRole('rowheader')).toHaveLength(count));
    return table;
}

/** Opens the Log with `entries` answered, and waits for their rows. */
async function openLog(entries = ENTRIES, extra = {}) {
    stubLog(entries, extra);
    await renderView({ tab: 'Log' });
    return logTable(entries.length);
}

/** A request's row, by the start of its accessible name: its job, its step, its result. */
const row = (table, name) => within(table).getByRole('row', { name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) });
const lastRequest = () => callables.listAiTelemetry.mock.calls.at(-1)[0];
const openFilters = () => fireEvent.click(screen.getByRole('button', { name: /^Filters/ }));

describe('AI activity has one place: the Log tab', () => {
    it('shows no activity summary on the Jobs tab, even when the server sends recent requests', async () => {
        // The list of services still carries `telemetry` (a site on an earlier
        // release reads it), but a count beside the Log tab would be a second
        // place for the same answer.
        stubCallables({
            listAiProviders: vi.fn(async () => ({
                data: { providers: PROVIDERS, routing: routingFor(PROVIDERS), telemetry: [DONE] },
            })),
        });
        renderInRouter(<AiIntegrationsView />);

        await waitFor(() => expect(screen.getAllByText('Groq').length).toBeGreaterThan(0));
        expect(screen.getByRole('tab', { name: 'Jobs' })).toHaveAttribute('aria-selected', 'true');
        expect(screen.queryByText('Recent AI activity')).toBeNull();
        expect(screen.queryByRole('button', { name: /open log/i })).toBeNull();
        // And nothing reads the log until its tab opens.
        expect(callables.listAiTelemetry).not.toHaveBeenCalled();
    });

    it('exposes the four sections as a keyboard-operable tablist, Jobs first', async () => {
        stubLog();
        await renderView();

        const tablist = screen.getByRole('tablist', { name: /AI Integrations sections/i });
        const tabs = within(tablist).getAllByRole('tab');
        expect(tabs.map((tab) => tab.textContent)).toEqual(['Jobs', 'Services', 'Log', 'More']);

        // Roving focus: only the selected tab is in the tab order.
        expect(tabs[0].getAttribute('aria-selected')).toBe('true');
        expect(tabs[0].getAttribute('tabindex')).toBe('0');
        expect(tabs.slice(1).map((tab) => tab.getAttribute('tabindex'))).toEqual(['-1', '-1', '-1']);

        fireEvent.keyDown(tablist, { key: 'ArrowRight' });
        await waitFor(() => expect(tabs[1].getAttribute('aria-selected')).toBe('true'));
        fireEvent.keyDown(tablist, { key: 'End' });
        await waitFor(() => expect(tabs[3].getAttribute('aria-selected')).toBe('true'));
    });
});

describe('each request: time, job, service, result and how long it took', () => {
    it('lists one row per request, its job named by the server\'s list of jobs', async () => {
        const table = await openLog();

        expect(within(table).getAllByRole('columnheader').map((cell) => cell.textContent))
            .toEqual(['Job', 'Time', 'Service', 'Result', 'Took']);

        const licence = within(row(table, "Read a driver's licence photo, Done by backup"));
        expect(licence.getByText('Aug 17, 2026, 09:14 AM')).toBeTruthy();
        expect(licence.getByText('Google Gemini, Mistral, then Groq')).toBeTruthy();
        expect(licence.getByText('3.0s')).toBeTruthy();

        // A job of several kinds of request says which one this was.
        const article = within(row(table, 'Write daily blog articles, Writing an article, Done'));
        expect(article.getByText('Google Gemini')).toBeTruthy();
        expect(article.getByText('15.4s')).toBeTruthy();

        const report = within(row(table, 'Import PSP and MVR reports, Reading a PSP report, Failed'));
        expect(report.getByText('Groq, then Mistral')).toBeTruthy();
    });

    it('takes the job names from the server, not from a list of its own', async () => {
        const providers = PROVIDERS;
        const routing = routingFor(providers);
        routing.jobs = routing.jobs.map((job) => (job.id === 'licence_photo' ? { ...job, label: 'Read a licence' } : job));
        stubCallables({
            listAiProviders: vi.fn(async () => ({ data: { providers, routing, telemetry: [] } })),
            listAiTelemetry: vi.fn(async () => answer([BACKUP])),
        });
        await renderView({ tab: 'Log' });
        const table = await logTable(1);

        expect(row(table, 'Read a licence, Done by backup')).toBeTruthy();
        expect(within(table).queryByText("Read a driver's licence photo")).toBeNull();
    });

    it('says what each request was in its own words while the jobs could not be read', async () => {
        stubCallables({
            listAiProviders: vi.fn(async () => { throw Object.assign(new Error('internal'), { code: 'functions/internal' }); }),
            listAiTelemetry: vi.fn(async () => answer()),
        });
        renderInRouter(<AiIntegrationsView />);
        fireEvent.click(await screen.findByRole('tab', { name: 'Log' }));
        const table = await logTable(3);

        expect(row(table, 'Reading a licence photo, Done by backup')).toBeTruthy();
        expect(row(table, 'Writing an article, Done')).toBeTruthy();
        // Without the services' names, their ids: never a blank.
        expect(within(row(table, 'Reading a PSP report, Failed')).getByText('groq, then mistral')).toBeTruthy();
    });

    it('gives each request a result: Done, Done by backup or Failed, and says why', async () => {
        const table = await openLog();

        const backup = within(row(table, "Read a driver's licence photo, Done by backup"));
        expect(backup.getByText('Done by backup')).toBeTruthy();
        expect(backup.getByText('Google Gemini: usage limit reached; Mistral: model not available. Groq answered.')).toBeTruthy();

        expect(within(row(table, 'Write daily blog articles, Writing an article, Done')).getByText('Done')).toBeTruthy();

        const failed = within(row(table, 'Import PSP and MVR reports, Reading a PSP report, Failed'));
        expect(failed.getByText('Failed')).toBeTruthy();
        expect(failed.getByText('Every service failed.')).toBeTruthy();
    });

    it('counts a service that was resting before the answer as a backup answering', async () => {
        const table = await openLog([{
            ...DONE,
            providerId: 'groq',
            cooldownSkipped: 1,
            attemptedProviders: ['groq'],
            attempts: [
                { providerId: 'openrouter', attemptNumber: 1, status: 'skipped', skipReason: 'cooldown', success: false },
                { providerId: 'groq', attemptNumber: 2, status: 'attempted', success: true },
            ],
        }]);

        const article = within(row(table, 'Write daily blog articles, Writing an article, Done by backup'));
        expect(article.getByText('OpenRouter: resting. Groq answered.')).toBeTruthy();
        expect(article.getByText('Groq')).toBeTruthy();
    });

    it('says a fact-check that refused an article did its work, and that nothing was published', async () => {
        const table = await openLog([{
            ...DONE, id: 't4', taskType: 'article_fact_check', providerId: 'mistral', attemptedProviders: ['mistral'], verdict: 'unsupported',
        }]);

        const check = within(row(table, 'Write daily blog articles, Fact-checking an article, Done'));
        expect(check.getByText("Found claims it couldn't back up, so the article was not published.")).toBeTruthy();
    });

    it('names a connection test from the Test button apart from the hourly check', async () => {
        const manual = {
            id: 't5', transactionId: '9d5e-5555', taskType: 'health_check', trigger: 'manual', providerId: 'gemini',
            outcome: 'success', latencyMs: 900, timestamp: '2026-08-17T09:20:00Z',
            attempts: [{ providerId: 'gemini', probe: 'Single image', attemptNumber: 1, status: 'attempted', success: true }],
        };
        const hourly = { ...manual, id: 't6', transactionId: '0e6f-6666', trigger: undefined, verdict: 'answered', attemptedProviders: ['gemini'] };
        const table = await openLog([manual, hourly]);

        expect(row(table, 'Connection test, Test button, Done')).toBeTruthy();
        expect(row(table, 'Connection test, Hourly check, Done')).toBeTruthy();

        fireEvent.click(row(table, 'Connection test, Test button'));
        const dialog = await screen.findByRole('dialog', { name: 'Connection test' });
        // Each check names itself: two can share a model.
        expect(within(dialog).getByText('Single image')).toBeTruthy();
    });
});

describe('a request\'s details', () => {
    it('open from the row and show every service tried, in order, by name', async () => {
        const table = await openLog();
        fireEvent.click(row(table, "Read a driver's licence photo"));

        const dialog = await screen.findByRole('dialog', { name: "Read a driver's licence photo" });
        const tried = within(within(dialog).getByRole('region', { name: 'Services tried, in order' }));
        expect(tried.getByText('1. Google Gemini')).toBeTruthy();
        expect(tried.getByText('Usage limit reached')).toBeTruthy();
        expect(tried.getByText('Moved on to Mistral')).toBeTruthy();
        expect(tried.getByText('2. Mistral')).toBeTruthy();
        expect(tried.getByText('Model not available')).toBeTruthy();
        expect(tried.getByText('3. Groq')).toBeTruthy();
        expect(tried.getByText('Answered')).toBeTruthy();

        expect(within(dialog).getByText('Groq · qwen/qwen3.6-27b')).toBeTruthy();
        expect(within(dialog).getByText("Reading photos and SafeHaul's answer format")).toBeTruthy();
        expect(within(dialog).getByText('Done by backup')).toBeTruthy();
        expect(within(dialog).getByText('6f2a-1111')).toBeTruthy();
    });

    it('open from the keyboard, and give the focus back to the row', async () => {
        const table = await openLog();
        const licence = row(table, "Read a driver's licence photo");
        licence.focus();
        fireEvent.keyDown(licence, { key: 'Enter' });

        const dialog = await screen.findByRole('dialog', { name: "Read a driver's licence photo" });
        fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await waitFor(() => expect(document.activeElement).toBe(licence));
    });

    it('say when the router tried another version of the same service', async () => {
        const table = await openLog([{
            ...BACKUP,
            providerId: 'mistral',
            model: 'ministral-8b-2512',
            fallbackCount: 0,
            attemptedProviders: ['mistral'],
            attempts: [
                {
                    providerId: 'mistral', model: 'ministral-14b-2512', attemptNumber: 1,
                    status: 'attempted', success: false, category: 'model_unavailable',
                    httpStatus: 404, latencyMs: 150, nextProviderId: 'mistral',
                },
                { providerId: 'mistral', model: 'ministral-8b-2512', attemptNumber: 2, status: 'attempted', success: true },
            ],
        }]);
        // Another version of the same service is not a backup.
        fireEvent.click(row(table, "Read a driver's licence photo, Done,"));

        const dialog = await screen.findByRole('dialog');
        expect(within(dialog).getByText(/Tried another version/)).toBeTruthy();
        expect(within(dialog).queryByText(/Moved on to/)).toBeNull();
        expect(within(dialog).getByText('Mistral · ministral-8b-2512')).toBeTruthy();
    });

    it('still open a stored request that names a service no longer listed', async () => {
        // Requests are kept 30 days, so ones from before GitHub Models was
        // removed still carry its skipped turn, with a reason no longer given.
        const table = await openLog([{
            ...BACKUP,
            attempts: [
                { providerId: 'github-models', attemptNumber: 1, status: 'skipped', skipReason: 'retired', success: false },
                ...BACKUP.attempts.map((attempt) => ({ ...attempt, attemptNumber: attempt.attemptNumber + 1 })),
            ],
        }]);
        fireEvent.click(row(table, "Read a driver's licence photo"));

        const dialog = await screen.findByRole('dialog');
        expect(within(dialog).getByText('1. github-models')).toBeTruthy();
        expect(within(dialog).getByText('passed over')).toBeTruthy();
        expect(within(dialog).getByText('4. Groq')).toBeTruthy();
    });

    it('show the request as its shape, never its content', async () => {
        const table = await openLog();
        fireEvent.click(row(table, "Read a driver's licence photo"));

        const dialog = await screen.findByRole('dialog');
        expect(within(dialog).getByText('1 image (image/jpeg), 6 structured fields requested')).toBeTruthy();
    });

    it('say no service answered a failed request', async () => {
        const table = await openLog();
        fireEvent.click(row(table, 'Import PSP and MVR reports'));

        const dialog = await screen.findByRole('dialog', { name: 'Import PSP and MVR reports' });
        expect(within(dialog).getByText('No service answered')).toBeTruthy();
        expect(within(dialog).getByText('Every service failed.')).toBeTruthy();
        expect(within(dialog).getAllByText('Timed out')).toHaveLength(2);
    });
});

describe('the filters', () => {
    it('offer Result as segments, and Job, Service and the dates behind Filters', async () => {
        await openLog();

        const results = screen.getByRole('group', { name: 'Result' });
        expect(within(results).getAllByRole('button').map((button) => button.textContent))
            .toEqual(['All', 'Done', 'Done by backup', 'Failed']);
        expect(screen.getByRole('searchbox', { name: 'Search the log' })).toBeTruthy();

        openFilters();
        const job = screen.getByRole('combobox', { name: 'Job' });
        expect(within(job).getAllByRole('option').map((option) => option.textContent)).toEqual([
            'Any job', "Read a driver's licence photo", 'Import PSP and MVR reports', 'Read company documents',
            'Place fields in E-Docs', 'Write daily blog articles', 'Connection tests',
        ]);
        const service = screen.getByRole('combobox', { name: 'Service' });
        expect(within(service).getAllByRole('option').map((option) => option.textContent)).toEqual([
            'Any service', 'Cerebras', 'Cloudflare Workers AI', 'Google Gemini', 'Groq', 'Hugging Face', 'Mistral',
            'OpenRouter', 'SambaNova',
        ]);
        expect(screen.getByLabelText('From')).toBeTruthy();
        expect(screen.getByLabelText('To')).toBeTruthy();
    });

    it('narrow to failed requests on the server', async () => {
        const table = await openLog();
        callables.listAiTelemetry.mockImplementation(async () => answer([FAILED, LATER_FAILED]));

        fireEvent.click(screen.getByRole('button', { name: 'Failed' }));

        await waitFor(() => expect(row(table, 'Place fields in E-Docs, Failed')).toBeTruthy());
        expect(lastRequest()).toEqual({ outcome: 'failure' });
        expect(within(table).getAllByRole('rowheader')).toHaveLength(2);
        expect(row(table, 'Import PSP and MVR reports, Reading a PSP report, Failed')).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Failed' })).toHaveAttribute('aria-pressed', 'true');
    });

    it('tell Done from Done by backup here, from the server\'s successes, without reading again for the switch', async () => {
        const table = await openLog();
        callables.listAiTelemetry.mockImplementation(async () => answer([BACKUP, DONE, LATER_DONE]));

        fireEvent.click(screen.getByRole('button', { name: 'Done' }));
        await waitFor(() => expect(row(table, 'Place fields in E-Docs, Done')).toBeTruthy());
        expect(lastRequest()).toEqual({ outcome: 'success' });
        expect(within(table).getAllByRole('rowheader')).toHaveLength(2);
        expect(row(table, 'Write daily blog articles, Writing an article, Done')).toBeTruthy();
        const reads = callables.listAiTelemetry.mock.calls.length;

        fireEvent.click(screen.getByRole('button', { name: 'Done by backup' }));
        await waitFor(() => expect(row(table, "Read a driver's licence photo, Done by backup")).toBeTruthy());
        expect(within(table).getAllByRole('rowheader')).toHaveLength(1);
        // Both are the server's `success`: the same answer, told apart here.
        await new Promise((resolve) => { setTimeout(resolve, 400); });
        expect(callables.listAiTelemetry).toHaveBeenCalledTimes(reads);
    });

    it('send a job of one kind of request to the server as its task type', async () => {
        const table = await openLog();
        callables.listAiTelemetry.mockImplementation(async () => answer([BACKUP, LATER_LICENCE]));

        openFilters();
        fireEvent.change(screen.getByRole('combobox', { name: 'Job' }), { target: { value: 'licence_photo' } });

        await waitFor(() => expect(within(table).getAllByRole('rowheader')).toHaveLength(2));
        expect(lastRequest()).toEqual({ taskType: 'cdl_extraction' });
        expect(within(table).getAllByRole('rowheader').map((cell) => cell.textContent))
            .toEqual(["Read a driver's licence photo", "Read a driver's licence photo"]);
        expect(screen.getByRole('button', { name: 'Filters 1 applied' })).toBeTruthy();
    });

    it('pick a job of several kinds of request from the answer, as the server takes one task type', async () => {
        const fact = { ...DONE, id: 't7', taskType: 'article_fact_check', verdict: 'supported' };
        const table = await openLog([BACKUP, DONE, FAILED, fact]);
        const reads = callables.listAiTelemetry.mock.calls.length;

        openFilters();
        fireEvent.change(screen.getByRole('combobox', { name: 'Job' }), { target: { value: 'blog' } });

        await waitFor(() => expect(within(table).getAllByRole('rowheader')).toHaveLength(2));
        expect(row(table, 'Write daily blog articles, Writing an article')).toBeTruthy();
        expect(row(table, 'Write daily blog articles, Fact-checking an article')).toBeTruthy();
        await new Promise((resolve) => { setTimeout(resolve, 400); });
        // Nothing new to ask the server, so no new read; no task type it would drop.
        expect(callables.listAiTelemetry).toHaveBeenCalledTimes(reads);
        for (const [payload] of callables.listAiTelemetry.mock.calls) expect(payload.taskType).toBeUndefined();
    });

    it('send connection tests as the health check', async () => {
        const table = await openLog();
        callables.listAiTelemetry.mockImplementation(async () => answer([{
            ...LATER_DONE, id: 't12', taskType: 'health_check', trigger: 'manual',
        }]));
        openFilters();
        fireEvent.change(screen.getByRole('combobox', { name: 'Job' }), { target: { value: 'connection_tests' } });

        await waitFor(() => expect(row(table, 'Connection test, Test button, Done')).toBeTruthy());
        expect(lastRequest()).toEqual({ taskType: 'health_check' });
    });

    it('send a service, and show only the requests it was tried with', async () => {
        const passedOver = {
            ...DONE, id: 't8',
            attempts: [
                { providerId: 'mistral', attemptNumber: 1, status: 'skipped', skipReason: 'disabled', success: false },
                { providerId: 'gemini', attemptNumber: 2, status: 'attempted', success: true },
            ],
        };
        const tried = { ...LATER_FAILED, attemptedProviders: ['mistral'] };
        const table = await openLog();
        // The server also matches a request that only passed Mistral over.
        callables.listAiTelemetry.mockImplementation(async () => answer([BACKUP, FAILED, passedOver, tried]));

        openFilters();
        fireEvent.change(screen.getByRole('combobox', { name: 'Service' }), { target: { value: 'mistral' } });

        await waitFor(() => expect(row(table, 'Place fields in E-Docs, Failed')).toBeTruthy());
        expect(lastRequest()).toEqual({ providerId: 'mistral' });
        expect(within(table).getAllByRole('rowheader').map((cell) => cell.textContent)).toEqual([
            "Read a driver's licence photo", 'Import PSP and MVR reportsReading a PSP report', 'Place fields in E-Docs',
        ]);
    });

    it('send both dates as whole days on this computer\'s calendar, and Clear filters keeps the result and the search', async () => {
        await openLog();
        fireEvent.click(screen.getByRole('button', { name: 'Failed' }));
        fireEvent.change(screen.getByRole('searchbox', { name: 'Search the log' }), { target: { value: 'quota' } });
        openFilters();
        fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-08-01' } });
        fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-08-17' } });

        await waitFor(() => expect(lastRequest()).toEqual({
            outcome: 'failure',
            search: 'quota',
            from: new Date(2026, 7, 1).toISOString(),
            to: new Date(2026, 7, 18).toISOString(),
        }));
        expect(screen.getByRole('button', { name: 'Filters 2 applied' })).toBeTruthy();

        fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));

        await waitFor(() => expect(lastRequest()).toEqual({ outcome: 'failure', search: 'quota' }));
        expect(screen.getByRole('button', { name: /^Filters$/ })).toHaveFocus();
    });

    it('tell an empty log from one the filters emptied', async () => {
        stubLog([]);
        await renderView({ tab: 'Log' });

        expect(await screen.findByText('No AI requests in the last 30 days.')).toBeTruthy();

        fireEvent.click(screen.getByRole('button', { name: 'Done' }));

        expect(await screen.findByText('No requests match.')).toBeTruthy();
        expect(screen.getByText('Choose All, or clear the search and the filters, to see more.')).toBeTruthy();
    });

    it('say when they show a window of the newest matches rather than all of them', async () => {
        await openLog(ENTRIES, { truncated: true, windowSize: 100 });

        // Presenting a partial list as complete is worse than admitting the
        // window: the operator draws a conclusion from what is absent.
        expect(screen.getByText('Only the newest matching requests are shown. Narrow the dates to see older ones.')).toBeTruthy();
    });
});

describe('reading the log', () => {
    it('says a failed read failed, with Retry, and never that nothing was recorded', async () => {
        let calls = 0;
        stubCallables({
            listAiTelemetry: vi.fn(async () => {
                calls += 1;
                if (calls === 1) throw Object.assign(new Error('internal'), { code: 'functions/internal' });
                return answer();
            }),
        });
        await renderView({ tab: 'Log' });

        const alert = await screen.findByRole('alert');
        expect(within(alert).getByText('The AI log could not be loaded.')).toBeTruthy();
        expect(screen.queryByText(/No AI requests/)).toBeNull();

        fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }));
        await logTable(3);
    });

    it('keeps the newest answer when an older, slower one arrives after it', async () => {
        let releaseFirst;
        stubCallables({
            listAiTelemetry: vi.fn((payload) => {
                if (!payload.outcome) return new Promise((resolve) => { releaseFirst = () => resolve(answer()); });
                return Promise.resolve(answer([FAILED]));
            }),
        });
        await renderView({ tab: 'Log' });
        await waitFor(() => expect(callables.listAiTelemetry).toHaveBeenCalledTimes(1));

        fireEvent.click(screen.getByRole('button', { name: 'Failed' }));
        const table = await logTable(1);
        releaseFirst();

        await new Promise((resolve) => { setTimeout(resolve, 50); });
        expect(within(table).getAllByRole('rowheader')).toHaveLength(1);
        expect(row(table, 'Import PSP and MVR reports')).toBeTruthy();
    });

    it('shows a changed search as loading at once, and drops the answer to the old one', async () => {
        let releaseFirst;
        stubCallables({
            listAiTelemetry: vi.fn((payload) => {
                if (!payload.search) return new Promise((resolve) => { releaseFirst = () => resolve(answer()); });
                return Promise.resolve(answer([LATER_FAILED]));
            }),
        });
        await renderView({ tab: 'Log' });
        await waitFor(() => expect(callables.listAiTelemetry).toHaveBeenCalledTimes(1));

        fireEvent.change(screen.getByRole('searchbox', { name: 'Search the log' }), { target: { value: 'rejected' } });
        // The first answer arrives while the new search waits its quarter second.
        releaseFirst();
        await new Promise((resolve) => { setTimeout(resolve, 50); });

        const table = screen.getByRole('table', { name: 'AI requests' });
        expect(within(table).getByText('Loading the AI log')).toBeTruthy();
        // The search is the server's to apply: rows for no search would not match it.
        expect(within(table).queryAllByRole('rowheader')).toHaveLength(0);

        await logTable(1);
        expect(row(table, 'Place fields in E-Docs')).toBeTruthy();
        expect(lastRequest()).toEqual({ search: 'rejected' });
    });

    it('reads again on Refresh, with the same filters', async () => {
        await openLog();
        const reads = callables.listAiTelemetry.mock.calls.length;

        fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));

        await waitFor(() => expect(callables.listAiTelemetry).toHaveBeenCalledTimes(reads + 1));
        await logTable(3);
        expect(lastRequest()).toEqual({});
    });
});

describe('the words and what is never shown', () => {
    it('never say provider, vendor, credential, capability or telemetry', async () => {
        const table = await openLog();
        openFilters();
        const words = table.closest('section').textContent;
        expect(words).not.toMatch(/provider|vendor|credential|capabilit|telemetry/i);

        fireEvent.click(row(table, "Read a driver's licence photo"));
        const dialog = await screen.findByRole('dialog');
        expect(dialog.textContent).not.toMatch(/provider|vendor|credential|capabilit|telemetry/i);
    });

    it('never render a prompt, an image or a key', async () => {
        const table = await openLog();
        fireEvent.click(row(table, "Read a driver's licence photo"));
        await screen.findByRole('dialog');

        const markup = document.body.innerHTML;
        expect(markup).not.toContain(REAL_SECRET);
        expect(markup).not.toMatch(/data:image/);
        expect(markup).not.toMatch(/base64/);
    });
});
