/**
 * The More tab: Check model names, Check key access, how keys are protected,
 * and where the blog's image sources went.
 *
 * Part of the AiIntegrationsView contract suite. The fixtures, callable stubs
 * and spies live in `AiIntegrationsView.contract.support.jsx`. Each `vi.mock`
 * below has to stay in this file, because vitest hoists it per file and cannot
 * register one from a helper.
 */

import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('firebase/functions', async () => (await import('./AiIntegrationsView.contract.support')).firebaseFunctionsMock());
vi.mock('@lib/firebase', async () => (await import('./AiIntegrationsView.contract.support')).libFirebaseMock());
vi.mock('firebase/auth', async () => (await import('./AiIntegrationsView.contract.support')).firebaseAuthMock());
vi.mock('@shared/components/feedback', async () => (await import('./AiIntegrationsView.contract.support')).feedbackMock());

import {
    callables,
    REAL_SECRET,
    renderView,
    resetHarness,
    showError,
    showInfo,
    showSuccess,
    stubCallables,
} from './AiIntegrationsView.contract.support';

beforeEach(() => {
    resetHarness();
});

afterEach(() => {
    vi.useRealTimers();
});

const card = (title) => screen.getByRole('heading', { level: 3, name: title }).closest('section');

/** What `diagnoseAiModelPins` returns: one service with a missing name, one checked clean, one out of reach. */
const MODEL_NAMES = {
    providers: [
        {
            providerId: 'gemini', displayName: 'Google Gemini', status: 'stale',
            pins: [
                { model: 'photo-model-old', capabilities: ['vision', 'structured_json'], present: false },
                { model: 'text-model-new', capabilities: ['text'], present: true },
            ],
        },
        { providerId: 'groq', displayName: 'Groq', status: 'ok', pins: [{ model: 'model-a', capabilities: ['vision'], present: true }] },
        { providerId: 'mistral', displayName: 'Mistral', status: 'unreachable', pins: [] },
    ],
    stalePins: 1,
    checkedCount: 2,
    uncheckedCount: 1,
    complete: false,
};

describe('the More tab', () => {
    it('holds the two checks, how keys are protected, and the way to the blog\'s image sources', async () => {
        await renderView({ tab: 'More' });

        expect(screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent))
            .toEqual(['Check model names', 'Check key access', 'How keys are protected']);
        expect(within(card('Check model names')).getByRole('button', { name: 'Check model names' })).toBeTruthy();
        expect(within(card('Check key access')).getByRole('button', { name: 'Check key access' })).toBeTruthy();

        expect(screen.getByText('Image sources for the blog are now in Blog Posts.')).toBeTruthy();
        expect(screen.getByRole('link', { name: 'Open Blog Posts' })).toHaveAttribute('href', '/super-admin/blog-posts');
        // Nothing is asked until a check is pressed.
        expect(callables.diagnoseAiModelPins).not.toHaveBeenCalled();
        expect(callables.diagnoseAiCredentialAccess).not.toHaveBeenCalled();
    });

    it('says how keys are protected', async () => {
        await renderView({ tab: 'More' });

        const keys = within(card('How keys are protected'));
        expect(keys.getByText(/kept in Google Secret Manager, never in the database, and work without a deployment/)).toBeTruthy();
        expect(keys.getByText(/Show reveals one key at a time, after a recent sign-in/)).toBeTruthy();
        expect(keys.getByText(/hides again after 30 seconds/)).toBeTruthy();
        expect(keys.getByText(/Showing or changing a key is recorded, without the key/)).toBeTruthy();
    });

    it('never says provider, vendor, credential, capability or telemetry', async () => {
        stubCallables({ diagnoseAiModelPins: vi.fn(async () => ({ data: MODEL_NAMES })) });
        await renderView({ tab: 'More' });
        fireEvent.click(screen.getByRole('button', { name: 'Check model names' }));
        fireEvent.click(screen.getByRole('button', { name: 'Check key access' }));
        await waitFor(() => expect(within(card('Check key access')).getByText('1st generation')).toBeTruthy());
        await waitFor(() => expect(within(card('Check model names')).getByText('Groq')).toBeTruthy());

        const words = screen.getByRole('tabpanel').textContent;
        expect(words).not.toMatch(/provider|vendor|credential|capabilit|telemetry/i);
    });
});

describe('Check model names', () => {
    it('lists each service\'s answer, and each missing name with what it is used for', async () => {
        stubCallables({ diagnoseAiModelPins: vi.fn(async () => ({ data: MODEL_NAMES })) });
        await renderView({ tab: 'More' });

        fireEvent.click(screen.getByRole('button', { name: 'Check model names' }));

        const names = within(card('Check model names'));
        await waitFor(() => expect(names.getByText('1 name missing')).toBeTruthy());
        expect(names.getByText('photo-model-old')).toBeTruthy();
        expect(names.getByText(/\(photos and text\)/)).toBeTruthy();
        expect(names.getByText('All names exist')).toBeTruthy();
        expect(names.getByText("Couldn't be reached")).toBeTruthy();
        expect(names.getByText('1 model name no longer exists at its service.', { exact: false }).textContent)
            .toMatch(/^1 model name no longer exists at its service\. Checked at \d{1,2}:\d{2} (AM|PM)\.$/);
        expect(showError).toHaveBeenCalledWith('1 model name no longer exists at its service.');
    });

    it('does not call a check that reached only some services an all-clear', async () => {
        stubCallables({
            diagnoseAiModelPins: vi.fn(async () => ({
                data: { providers: [], stalePins: 0, checkedCount: 2, uncheckedCount: 7, complete: false },
            })),
        });
        await renderView({ tab: 'More' });

        fireEvent.click(screen.getByRole('button', { name: 'Check model names' }));

        const text = '2 services answered; 7 services could not be checked. No name is missing among those that answered.';
        await waitFor(() => expect(within(card('Check model names')).getByText(text, { exact: false })).toBeTruthy());
        expect(showInfo).toHaveBeenCalledWith(text);
        expect(showSuccess).not.toHaveBeenCalled();
    });

    it('says Checking… while it runs, keeps the focus, and refuses a second press', async () => {
        let finish;
        stubCallables({
            diagnoseAiModelPins: vi.fn(() => new Promise((resolve) => {
                finish = () => resolve({ data: { providers: [], stalePins: 0, checkedCount: 9, uncheckedCount: 0, complete: true } });
            })),
        });
        await renderView({ tab: 'More' });
        const button = screen.getByRole('button', { name: 'Check model names' });
        button.focus();

        fireEvent.click(button);
        await waitFor(() => expect(button).toHaveTextContent('Checking…'));
        expect(button).toHaveAttribute('aria-disabled', 'true');
        expect(button).toHaveFocus();
        fireEvent.click(button);
        expect(callables.diagnoseAiModelPins).toHaveBeenCalledTimes(1);

        await act(async () => { finish(); });
        await waitFor(() => expect(button).toHaveTextContent('Check model names'));
        expect(showSuccess).toHaveBeenCalledWith('Every model name SafeHaul uses still exists.');
    });

    it('keeps its answer through a look at another tab', async () => {
        stubCallables({ diagnoseAiModelPins: vi.fn(async () => ({ data: MODEL_NAMES })) });
        await renderView({ tab: 'More' });
        fireEvent.click(screen.getByRole('button', { name: 'Check model names' }));
        await waitFor(() => expect(within(card('Check model names')).getByText('1 name missing')).toBeTruthy());

        fireEvent.click(screen.getByRole('tab', { name: 'Jobs' }));
        fireEvent.click(screen.getByRole('tab', { name: 'More' }));

        expect(within(card('Check model names')).getByText('1 name missing')).toBeTruthy();
        expect(callables.diagnoseAiModelPins).toHaveBeenCalledTimes(1);
    });

    it('says when the check itself failed', async () => {
        stubCallables({
            diagnoseAiModelPins: vi.fn(async () => { throw Object.assign(new Error('internal'), { code: 'functions/internal' }); }),
        });
        await renderView({ tab: 'More' });

        fireEvent.click(screen.getByRole('button', { name: 'Check model names' }));

        await waitFor(() => expect(showError).toHaveBeenCalledWith('The model names could not be checked.'));
        expect(screen.getByRole('button', { name: 'Check model names' })).not.toHaveAttribute('aria-disabled');
    });
});

describe('Check key access', () => {
    it('asks both generations and names the account each runs as', async () => {
        await renderView({ tab: 'More' });

        fireEvent.click(screen.getByRole('button', { name: 'Check key access' }));

        const access = within(card('Check key access'));
        await waitFor(() => expect(access.getByText('1st generation')).toBeTruthy());
        expect(access.getByText('2nd generation')).toBeTruthy();
        expect(access.getAllByText('All keys readable')).toHaveLength(2);
        // The two accounts are the diagnosis: a grant made to one leaves the
        // other refused, and nothing in the product could show that before.
        expect(access.getByText('proj@appspot.gserviceaccount.com')).toBeTruthy();
        expect(access.getByText('proj-number-compute@developer.gserviceaccount.com')).toBeTruthy();
        expect(showSuccess).toHaveBeenCalledWith('Both generations can read every saved key.');
    });

    it('names the refused key and the grant to make', async () => {
        stubCallables({
            diagnoseAiCredentialAccessV1: vi.fn(async () => ({
                data: {
                    generation: 'v1',
                    runtime: { serviceAccount: 'proj@appspot.gserviceaccount.com', source: 'metadata' },
                    providers: [{
                        providerId: 'gemini',
                        displayName: 'Google Gemini',
                        secrets: [{
                            field: 'apiKey', label: 'API key', secretId: 'SAFEHAUL_AI_GEMINI_APIKEY',
                            exists: null, readable: false, reason: 'permission_denied',
                        }],
                    }],
                    unreadableCount: 1,
                    permissionDeniedCount: 1,
                    summary: '1 credential(s) refused for proj@appspot.gserviceaccount.com.',
                },
            })),
        });
        await renderView({ tab: 'More' });

        fireEvent.click(screen.getByRole('button', { name: 'Check key access' }));

        const access = within(card('Check key access'));
        await waitFor(() => expect(access.getByText('SAFEHAUL_AI_GEMINI_APIKEY')).toBeTruthy());
        expect(access.getByText(/not allowed \(permission_denied\)/)).toBeTruthy();
        expect(access.getByText(/roles\/secretmanager\.secretAccessor/)).toBeTruthy();
        expect(access.getByText("1 can't be read")).toBeTruthy();
        // The server's own sentence speaks of credentials; the screen's does not.
        expect(access.queryByText(/credential/)).toBeNull();
        expect(showError).toHaveBeenCalledWith("1 key can't be read. The grant to make is named below.");
    });

    it('still reports one generation when the other cannot be checked', async () => {
        stubCallables({
            diagnoseAiCredentialAccessV1: vi.fn(async () => { throw Object.assign(new Error('nope'), { code: 'functions/internal' }); }),
        });
        await renderView({ tab: 'More' });

        fireEvent.click(screen.getByRole('button', { name: 'Check key access' }));

        // A diagnosis that needs both halves is useless in exactly the
        // situation it exists for.
        const access = within(card('Check key access'));
        await waitFor(() => expect(access.getByText('Check did not run')).toBeTruthy());
        expect(access.getByText('2nd generation')).toBeTruthy();
        expect(showInfo).toHaveBeenCalledWith('One generation can read every saved key; the other could not be checked.');
    });

    it('never renders a key in its answer', async () => {
        await renderView({ tab: 'More' });

        fireEvent.click(screen.getByRole('button', { name: 'Check key access' }));
        await waitFor(() => expect(within(card('Check key access')).getByText('1st generation')).toBeTruthy());

        expect(document.body.innerHTML).not.toContain(REAL_SECRET);
    });
});
