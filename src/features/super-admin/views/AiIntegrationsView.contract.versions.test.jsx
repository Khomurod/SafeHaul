/**
 * Models: the versions each service with a key uses, "Check versions now",
 * "Pick the newest version automatically" and "Use built-in versions".
 *
 * Part of the AiIntegrationsView contract suite. The fixtures, callable stubs,
 * spies and the security-proof context live in
 * `AiIntegrationsView.contract.support.jsx`. Each `vi.mock` below has to stay in
 * this file, because vitest hoists it per file and cannot register one from a
 * helper.
 */

import React from 'react';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('firebase/functions', async () => (await import('./AiIntegrationsView.contract.support')).firebaseFunctionsMock());
vi.mock('@lib/firebase', async () => (await import('./AiIntegrationsView.contract.support')).libFirebaseMock());
vi.mock('firebase/auth', async () => (await import('./AiIntegrationsView.contract.support')).firebaseAuthMock());
vi.mock('@shared/components/feedback', async () => (await import('./AiIntegrationsView.contract.support')).feedbackMock());

import {
    callables,
    reauthenticateWithCredential,
    renderView,
    resetHarness,
    showError,
    showInfo,
    showSuccess,
    stubCallables,
    versionsFor,
} from './AiIntegrationsView.contract.support';

const lane = (id, models, extra = {}) => ({ id, models: models.map((model) => (typeof model === 'string' ? { id: model, result: null } : model)), status: 'ok', suggested: null, ...extra });
const ROWS = [
    {
        id: 'gemini', displayName: 'Google Gemini', state: 'ready', account: null,
        checkedAt: '2026-10-08T08:25:00.000Z', reason: 'daily',
        lanes: [
            lane('vision', [{ id: 'gemini-3.7-flash', result: 'passed' }, { id: 'gemini-3.6-flash', result: 'busy' }]),
            lane('text', [{ id: 'gemini-3.5-flash-lite', result: 'misread' }], { status: 'failing' }),
        ],
    },
    {
        id: 'groq', displayName: 'Groq', state: 'ready', account: 'key', checkedAt: '2026-10-08T08:25:00.000Z', reason: 'failing',
        lanes: [lane('vision', ['qwen/qwen3.8-27b'], { status: 'unknown' }), lane('text', ['openai/gpt-oss-20b'], { status: null })],
    },
    {
        id: 'mistral', displayName: 'Mistral', state: 'off', account: null, checkedAt: null, reason: null,
        lanes: [lane('vision', ['ministral-14b-2512']), lane('text', ['ministral-14b-2512'])],
    },
    {
        id: 'cerebras', displayName: 'Cerebras', state: 'not_set_up', account: null, checkedAt: null, reason: null,
        lanes: [lane('text', ['llama-4-scout'])],
    },
    {
        id: 'sambanova', displayName: 'SambaNova', state: 'key_unreadable', account: null, checkedAt: null, reason: null,
        lanes: [lane('text', ['Meta-Llama-3.3-70B-Instruct'])],
    },
];

const modelsSection = () => screen.getByRole('heading', { name: 'Models', level: 3 }).closest('section');
const rowFor = (name) => within(modelsSection()).getByRole('article', { name });
const autoSelectSwitch = () => screen.getByRole('switch', { name: 'Pick the newest version automatically' });

/** A callable that first answers "sign in again", then whatever `data` is. */
const staleOnce = (data) => {
    let called = false;
    return vi.fn(async () => {
        if (!called) {
            called = true;
            const error = new Error('failed: REAUTH_REQUIRED');
            error.code = 'functions/failed-precondition';
            throw error;
        }
        return { data };
    });
};

beforeEach(() => {
    resetHarness();
    stubCallables({ getAiModelVersions: vi.fn().mockResolvedValue({ data: versionsFor(ROWS) }) });
});

afterEach(() => {
    vi.useRealTimers();
});

describe('the models', () => {
    it('shows each service\'s versions for photos and for text, with what the last check found', async () => {
        await renderView({ tab: 'Services' });
        await waitFor(() => expect(within(modelsSection()).getByText('gemini-3.7-flash')).toBeTruthy());

        const gemini = within(rowFor('Google Gemini'));
        expect(gemini.getByText('Working')).toBeTruthy();
        expect(gemini.getByText('Failing')).toBeTruthy();
        expect(gemini.getByText('Photos model')).toBeTruthy();
        expect(gemini.getByText('Text model')).toBeTruthy();
        // The first version answers; the next is its backup.
        expect(gemini.getByText('gemini-3.6-flash').parentElement.textContent).toBe('Backup: gemini-3.6-flash — busy at the last check');
        expect(gemini.getByText(/— read the test licence wrong/)).toBeTruthy();
        expect(gemini.getByText(/^Checked .+ \(daily check\)\.$/)).toBeTruthy();
        // A version that passed carries no note.
        expect(gemini.getByText('gemini-3.7-flash').textContent).toBe('gemini-3.7-flash');
        // A service the check looks at with nothing to flag carries no badge of its own.
        expect(gemini.queryByText('On')).toBeNull();
    });

    it('lists only the services with a key, and says when none has one', async () => {
        await renderView({ tab: 'Services' });
        await waitFor(() => expect(rowFor('Google Gemini')).toBeTruthy());

        // Cerebras has no key in the services list, so it has nothing to check.
        expect(within(modelsSection()).queryByRole('article', { name: 'Cerebras' })).toBeNull();
        expect(within(modelsSection()).getAllByRole('article').map((card) => card.getAttribute('aria-labelledby') && card.querySelector('h4').textContent))
            .toEqual(['Google Gemini', 'Groq', 'Mistral', 'SambaNova']);
    });

    it('says what the operator must do about the account, and why a service is not checked', async () => {
        await renderView({ tab: 'Services' });
        await waitFor(() => expect(rowFor('Groq')).toBeTruthy());

        expect(within(rowFor('Groq')).getByText('Key refused')).toBeTruthy();
        expect(within(rowFor('Groq')).getByText('Replace its key in the list above.')).toBeTruthy();
        expect(within(rowFor('Groq')).getByText('Not confirmed')).toBeTruthy();
        expect(within(rowFor('Groq')).getByText(/\(after a failure\)\.$/)).toBeTruthy();

        const mistral = within(rowFor('Mistral'));
        expect(mistral.getByText('Off')).toBeTruthy();
        // A stale verdict on a service the check skips would read as current.
        expect(mistral.queryByText('Working')).toBeNull();
        expect(mistral.getByText('Not checked yet.')).toBeTruthy();

        // A saved key this server cannot read needs a grant, not a new key.
        const sambanova = within(rowFor('SambaNova'));
        expect(sambanova.getByText("Key can't be read")).toBeTruthy();
        expect(sambanova.getByText(/Run Check credential access on the More tab\./)).toBeTruthy();
        expect(sambanova.queryByText('Not set up')).toBeNull();
        expect(sambanova.getByText("Doesn't read photos.")).toBeTruthy();
    });

    it('says it could not load, with Try again, and draws no switch it cannot know', async () => {
        let calls = 0;
        const load = vi.fn(async () => {
            calls += 1;
            if (calls === 1) throw Object.assign(new Error('internal'), { code: 'functions/internal' });
            return { data: versionsFor(ROWS) };
        });
        stubCallables({ getAiModelVersions: load });
        await renderView({ tab: 'Services' });

        const retry = await within(modelsSection()).findByRole('button', { name: 'Try again' });
        expect(within(modelsSection()).getByRole('alert').textContent).toContain('The model versions could not be loaded.');
        // No switch drawn as "on" for a setting nobody has read.
        expect(screen.queryByRole('switch', { name: 'Pick the newest version automatically' })).toBeNull();
        fireEvent.click(retry);

        await waitFor(() => expect(within(modelsSection()).getByText('gemini-3.7-flash')).toBeTruthy());
        expect(load).toHaveBeenCalledTimes(2);
        expect(autoSelectSwitch().getAttribute('aria-checked')).toBe('true');
    });

    it('draws no switch while the models are on their way, never a guess', async () => {
        let answer;
        stubCallables({ getAiModelVersions: vi.fn(() => new Promise((resolve) => { answer = resolve; })) });
        await renderView({ tab: 'Services' });

        expect(within(modelsSection()).getByText('Loading the models.')).toBeTruthy();
        expect(screen.queryByRole('switch', { name: 'Pick the newest version automatically' })).toBeNull();

        await act(async () => { answer({ data: versionsFor(ROWS, { autoSelect: false }) }); });
        await waitFor(() => expect(autoSelectSwitch().getAttribute('aria-checked')).toBe('false'));
    });
});

describe('Check versions now', () => {
    it('runs the check and shows the table it returns', async () => {
        const after = ROWS.map((row) => (row.id === 'gemini'
            ? { ...row, reason: 'requested', lanes: [lane('vision', ['gemini-3.8-flash']), row.lanes[1]] }
            : row));
        stubCallables({
            getAiModelVersions: vi.fn().mockResolvedValue({ data: versionsFor(ROWS) }),
            checkAiModelVersionsNow: vi.fn().mockResolvedValue({ data: { ...versionsFor(after), skipped: null, checkedCount: 2 } }),
        });
        await renderView({ tab: 'Services' });
        await waitFor(() => expect(rowFor('Google Gemini')).toBeTruthy());

        fireEvent.click(screen.getByRole('button', { name: 'Check versions now' }));

        await waitFor(() => expect(within(rowFor('Google Gemini')).getByText('gemini-3.8-flash')).toBeTruthy());
        expect(callables.checkAiModelVersionsNow).toHaveBeenCalledTimes(1);
        expect(within(rowFor('Google Gemini')).getByText(/\(check now\)\.$/)).toBeTruthy();
        expect(showSuccess).toHaveBeenCalledWith('Checked 2 services. The versions shown are the ones in use now.');
        // The services list shows the same services, so it is read again.
        await waitFor(() => expect(callables.listAiProviders).toHaveBeenCalledTimes(2));
    });

    it('says a service could not be checked rather than reporting a plain success', async () => {
        stubCallables({
            getAiModelVersions: vi.fn().mockResolvedValue({ data: versionsFor(ROWS) }),
            checkAiModelVersionsNow: vi.fn().mockResolvedValue({ data: { ...versionsFor(ROWS), skipped: null, checkedCount: 1, failedCount: 1 } }),
        });
        await renderView({ tab: 'Services' });
        await waitFor(() => expect(rowFor('Google Gemini')).toBeTruthy());

        fireEvent.click(screen.getByRole('button', { name: 'Check versions now' }));

        await waitFor(() => expect(showError).toHaveBeenCalledWith(
            'Checked 1 service, but 1 service could not be checked. Try again in a few minutes.',
        ));
        expect(showSuccess).not.toHaveBeenCalled();
        await waitFor(() => expect(callables.listAiProviders).toHaveBeenCalledTimes(2));
    });

    it('says the check failed when no service could be checked because of it', async () => {
        stubCallables({
            getAiModelVersions: vi.fn().mockResolvedValue({ data: versionsFor(ROWS) }),
            checkAiModelVersionsNow: vi.fn().mockResolvedValue({ data: { ...versionsFor(ROWS), skipped: null, checkedCount: 0, failedCount: 2 } }),
        });
        await renderView({ tab: 'Services' });
        await waitFor(() => expect(rowFor('Google Gemini')).toBeTruthy());

        fireEvent.click(screen.getByRole('button', { name: 'Check versions now' }));

        await waitFor(() => expect(showError).toHaveBeenCalledWith('The check failed for 2 services. Try again in a few minutes.'));
        // Not the "turn it on and add its key" answer, which is about services the check skips.
        expect(showInfo).not.toHaveBeenCalledWith(expect.stringMatching(/^No service could be checked/));
    });

    it('says so when a scheduled check is already running', async () => {
        stubCallables({
            getAiModelVersions: vi.fn().mockResolvedValue({ data: versionsFor(ROWS) }),
            checkAiModelVersionsNow: vi.fn().mockResolvedValue({ data: { ...versionsFor(ROWS, { running: true }), skipped: 'running', checkedCount: 0 } }),
        });
        await renderView({ tab: 'Services' });
        await waitFor(() => expect(rowFor('Google Gemini')).toBeTruthy());

        fireEvent.click(screen.getByRole('button', { name: 'Check versions now' }));

        await waitFor(() => expect(showInfo).toHaveBeenCalledWith('A check is already running. Try again in a few minutes.'));
        expect(showSuccess).not.toHaveBeenCalled();
        expect(screen.getByText(/A check is running now\./)).toBeTruthy();
        // Nothing ran, so nothing above changed.
        expect(callables.listAiProviders).toHaveBeenCalledTimes(1);
    });

    it('asks for the password on a stale session, then runs the check once', async () => {
        stubCallables({
            getAiModelVersions: vi.fn().mockResolvedValue({ data: versionsFor(ROWS) }),
            checkAiModelVersionsNow: staleOnce({ ...versionsFor(ROWS), skipped: null, checkedCount: 1 }),
        });
        reauthenticateWithCredential.mockResolvedValue({});
        await renderView({ tab: 'Services' });
        await waitFor(() => expect(rowFor('Google Gemini')).toBeTruthy());

        fireEvent.click(screen.getByRole('button', { name: 'Check versions now' }));
        fireEvent.change(await screen.findByLabelText(/password/i), { target: { value: 'correct-horse' } });
        fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /confirm|continue|verify/i }));

        await waitFor(() => expect(showSuccess).toHaveBeenCalledWith('Checked 1 service. The versions shown are the ones in use now.'));
        expect(callables.checkAiModelVersionsNow).toHaveBeenCalledTimes(2);
    });

    it('reports nothing when the password prompt is dismissed', async () => {
        stubCallables({
            getAiModelVersions: vi.fn().mockResolvedValue({ data: versionsFor(ROWS) }),
            checkAiModelVersionsNow: staleOnce({ ...versionsFor(ROWS), skipped: null, checkedCount: 1 }),
        });
        await renderView({ tab: 'Services' });
        await waitFor(() => expect(rowFor('Google Gemini')).toBeTruthy());

        fireEvent.click(screen.getByRole('button', { name: 'Check versions now' }));
        await screen.findByLabelText(/password/i);
        fireEvent.click(screen.getByRole('button', { name: /cancel/i }));

        await waitFor(() => expect(screen.queryByLabelText(/password/i)).toBeNull());
        expect(showSuccess).not.toHaveBeenCalled();
        expect(callables.checkAiModelVersionsNow).toHaveBeenCalledTimes(1);
    });
});

describe('"Pick the newest version automatically"', () => {
    it('shows the lists are kept, and what the check suggests, while it is off', async () => {
        const suggesting = ROWS.map((row) => (row.id === 'gemini'
            ? { ...row, lanes: [row.lanes[0], lane('text', ['gemini-3.5-flash-lite'], { suggested: ['gemini-3.8-flash'] })] }
            : row));
        stubCallables({ getAiModelVersions: vi.fn().mockResolvedValue({ data: versionsFor(suggesting, { autoSelect: false }) }) });
        await renderView({ tab: 'Services' });

        await waitFor(() => expect(autoSelectSwitch().getAttribute('aria-checked')).toBe('false'));
        // The ids sit in their own span, so they may break anywhere while the words do not.
        const suggestion = within(rowFor('Google Gemini')).getByText((_, element) => element?.tagName === 'P'
            && element.textContent === 'Suggested: gemini-3.8-flash');
        expect(suggestion).toBeTruthy();
        expect(screen.getByText(/^Off: every list stays exactly as it is\./)).toBeTruthy();
    });

    it('turns it off through the same re-authentication, and says what that means', async () => {
        stubCallables({
            getAiModelVersions: vi.fn().mockResolvedValue({ data: versionsFor(ROWS) }),
            setAiModelAutoSelect: staleOnce(versionsFor(ROWS, { autoSelect: false })),
        });
        reauthenticateWithCredential.mockResolvedValue({});
        await renderView({ tab: 'Services' });
        await waitFor(() => expect(autoSelectSwitch().getAttribute('aria-checked')).toBe('true'));

        fireEvent.click(autoSelectSwitch());
        fireEvent.change(await screen.findByLabelText(/password/i), { target: { value: 'correct-horse' } });
        fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /confirm|continue|verify/i }));

        // What the screen settles on first, then what was said and sent.
        await waitFor(() => expect(screen.queryByLabelText(/password/i)).toBeNull());
        await waitFor(() => expect(autoSelectSwitch().getAttribute('aria-checked')).toBe('false'));
        await waitFor(() => expect(screen.getByText(/^Off: every list stays exactly as it is\./)).toBeTruthy());
        await waitFor(() => expect(showSuccess)
            .toHaveBeenCalledWith('SafeHaul no longer changes versions by itself. Every list stays as it is now.'));
        expect(callables.setAiModelAutoSelect).toHaveBeenLastCalledWith({ enabled: false });
    });

    it('reads the versions again once a key is added, so the service shows what the check knows', async () => {
        const later = ROWS.map((row) => (row.id === 'cerebras'
            ? { ...row, state: 'ready', checkedAt: '2026-10-08T09:00:00.000Z', reason: 'first' }
            : row));
        let reads = 0;
        stubCallables({
            getAiModelVersions: vi.fn(async () => {
                reads += 1;
                return { data: versionsFor(reads === 1 ? ROWS : later) };
            }),
        });
        await renderView({ tab: 'Services' });
        await waitFor(() => expect(rowFor('Google Gemini')).toBeTruthy());
        expect(within(modelsSection()).queryByRole('article', { name: 'Cerebras' })).toBeNull();

        fireEvent.click(screen.getByRole('button', { name: 'Add key for Cerebras' }));
        fireEvent.change(await screen.findByLabelText(/^New key/), { target: { value: 'new-value' } });
        fireEvent.click(screen.getByRole('button', { name: 'Save key' }));

        await waitFor(() => expect(rowFor('Cerebras')).toBeTruthy());
        expect(callables.getAiModelVersions).toHaveBeenCalledTimes(2);
    });

    it('moves at once and goes back when the change is refused', async () => {
        let refuse;
        stubCallables({
            getAiModelVersions: vi.fn().mockResolvedValue({ data: versionsFor(ROWS) }),
            setAiModelAutoSelect: vi.fn(() => new Promise((_, reject) => {
                refuse = () => reject(Object.assign(new Error('internal'), { code: 'functions/internal' }));
            })),
        });
        await renderView({ tab: 'Services' });
        await waitFor(() => expect(autoSelectSwitch().getAttribute('aria-checked')).toBe('true'));

        fireEvent.click(autoSelectSwitch());
        expect(autoSelectSwitch().getAttribute('aria-checked')).toBe('false');
        // A second move waits for the first.
        fireEvent.click(autoSelectSwitch());
        expect(callables.setAiModelAutoSelect).toHaveBeenCalledTimes(1);

        await act(async () => { refuse(); });
        await waitFor(() => expect(autoSelectSwitch().getAttribute('aria-checked')).toBe('true'));
        expect(showError).toHaveBeenCalledWith('That setting could not be changed.');
    });
});

describe('Use built-in versions', () => {
    const resetButton = () => screen.getByRole('button', { name: 'Use built-in versions' });
    const confirmDialog = () => screen.getByRole('dialog', { name: 'Use the built-in versions?' });

    it('asks first, then puts every built-in list back and shows the table it returns', async () => {
        const after = ROWS.map((row) => (row.id === 'gemini'
            ? { ...row, lanes: [lane('vision', ['gemini-3.6-flash', 'gemini-3.5-flash-lite']), row.lanes[1]] }
            : row));
        stubCallables({
            getAiModelVersions: vi.fn().mockResolvedValue({ data: versionsFor(ROWS) }),
            resetAiModelLists: vi.fn().mockResolvedValue({ data: { ...versionsFor(after), skipped: null } }),
        });
        await renderView({ tab: 'Services' });
        await waitFor(() => expect(rowFor('Google Gemini')).toBeTruthy());

        fireEvent.click(resetButton());
        // Says what stays, and what auto-select may do afterwards.
        expect(within(confirmDialog()).getByText(/chose by hand stay/)).toBeTruthy();
        expect(within(confirmDialog()).getByText(/switch it off first/)).toBeTruthy();
        expect(callables.resetAiModelLists).not.toHaveBeenCalled();
        fireEvent.click(within(confirmDialog()).getByRole('button', { name: 'Use built-in versions' }));

        await waitFor(() => expect(within(rowFor('Google Gemini')).getByText('gemini-3.5-flash-lite')).toBeTruthy());
        expect(callables.resetAiModelLists).toHaveBeenCalledTimes(1);
        expect(callables.resetAiModelLists).toHaveBeenCalledWith({});
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(showSuccess).toHaveBeenCalledWith('Every service uses its built-in versions now.');
        // The services list shows the same services, so it is read again.
        await waitFor(() => expect(callables.listAiProviders).toHaveBeenCalledTimes(2));
    });

    it('changes nothing when the operator keeps the current versions', async () => {
        await renderView({ tab: 'Services' });
        await waitFor(() => expect(rowFor('Google Gemini')).toBeTruthy());

        fireEvent.click(resetButton());
        fireEvent.click(within(confirmDialog()).getByRole('button', { name: 'Keep current versions' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(callables.resetAiModelLists).not.toHaveBeenCalled();
    });

    it('says so, and changes nothing, while a check is running', async () => {
        stubCallables({
            getAiModelVersions: vi.fn().mockResolvedValue({ data: versionsFor(ROWS) }),
            resetAiModelLists: vi.fn().mockResolvedValue({ data: { ...versionsFor(ROWS, { running: true }), skipped: 'running' } }),
        });
        await renderView({ tab: 'Services' });
        await waitFor(() => expect(rowFor('Google Gemini')).toBeTruthy());

        fireEvent.click(resetButton());
        fireEvent.click(within(confirmDialog()).getByRole('button', { name: 'Use built-in versions' }));

        await waitFor(() => expect(showInfo).toHaveBeenCalledWith('A check is already running. Try again in a few minutes.'));
        expect(showSuccess).not.toHaveBeenCalled();
        expect(callables.listAiProviders).toHaveBeenCalledTimes(1);
    });

    it('says it could not, when the server refuses', async () => {
        stubCallables({
            getAiModelVersions: vi.fn().mockResolvedValue({ data: versionsFor(ROWS) }),
            resetAiModelLists: vi.fn().mockRejectedValue(Object.assign(new Error('internal'), { code: 'functions/internal' })),
        });
        await renderView({ tab: 'Services' });
        await waitFor(() => expect(rowFor('Google Gemini')).toBeTruthy());

        fireEvent.click(resetButton());
        fireEvent.click(within(confirmDialog()).getByRole('button', { name: 'Use built-in versions' }));

        await waitFor(() => expect(showError).toHaveBeenCalledTimes(1));
        expect(showSuccess).not.toHaveBeenCalled();
        // The table still shows the lists in use.
        expect(within(rowFor('Google Gemini')).getByText('gemini-3.7-flash')).toBeTruthy();
    });
});
