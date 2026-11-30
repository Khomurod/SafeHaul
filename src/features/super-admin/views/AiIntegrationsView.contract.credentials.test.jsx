/**
 * Keys: masking and Show, a key that cannot be read against one that is not
 * there, and the credential access check on More.
 *
 * Part of the AiIntegrationsView contract suite, split from the original
 * single file by subject. The fixtures, callable stubs, spies and the
 * security-proof context live in `AiIntegrationsView.contract.support.jsx`;
 * the properties pinned across the suite are listed there and in the view.
 * Each `vi.mock` below has to stay in this file, because vitest hoists it
 * per file and cannot register one from a helper.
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
    PROVIDERS,
    REAL_SECRET,
    routingFor,
    stubCallables,
    renderView,
    revealButton,
    resetHarness,
    serviceRow,
} from './AiIntegrationsView.contract.support';

beforeEach(() => {
    resetHarness();
});

afterEach(() => {
    vi.useRealTimers();
});

describe('masking and Show', () => {

    it('masks every key and puts no plaintext in the initial DOM', async () => {
        const { container } = await renderView({ tab: 'Services' });

        expect(screen.getAllByText('********').length).toBeGreaterThan(0);
        expect(container.innerHTML).not.toContain(REAL_SECRET);
        expect(callables.revealAiCredential).not.toHaveBeenCalled();
    });

    it('shows one key of one service on request', async () => {
        await renderView({ tab: 'Services' });

        fireEvent.click(revealButton('Groq'));

        await waitFor(() => expect(screen.getByText(REAL_SECRET)).toBeTruthy());
        expect(callables.revealAiCredential).toHaveBeenCalledTimes(1);
        expect(callables.revealAiCredential).toHaveBeenCalledWith({ providerId: 'groq', field: 'apiKey' });
    });

    it('says once that the key is shown and for how long, and counts down for the eye', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        await renderView({ tab: 'Services' });
        fireEvent.click(revealButton('Groq'));

        await waitFor(() => expect(screen.getByText(REAL_SECRET)).toBeTruthy());
        // The page carries more than one live region, so this asserts the
        // key's own sentence rather than assuming it is the only one; and the
        // sentence does not change each second, so a reader hears it once.
        const live = () => screen.getAllByRole('status').map((node) => node.textContent);
        expect(live()).toContain('Groq key shown. It hides again in 30 seconds.');
        expect(screen.getByText('Hides in 30 s').getAttribute('aria-hidden')).toBe('true');

        await act(async () => { vi.advanceTimersByTime(5_000); });
        expect(screen.getByText('Hides in 25 s')).toBeTruthy();
        expect(live()).toContain('Groq key shown. It hides again in 30 seconds.');
    });

    it('hides the value when the same control is pressed again', async () => {
        await renderView({ tab: 'Services' });
        fireEvent.click(revealButton('Groq'));
        await waitFor(() => expect(screen.getByText(REAL_SECRET)).toBeTruthy());

        fireEvent.click(screen.getByRole('button', { name: 'Hide Groq key' }));

        await waitFor(() => expect(screen.queryByText(REAL_SECRET)).toBeNull());
    });

    it('hides the first key when a second is shown', async () => {
        callables.revealAiCredential = vi.fn(async ({ providerId }) => ({
            data: {
                providerId,
                field: 'apiKey',
                value: providerId === 'groq' ? REAL_SECRET : 'mistral-only-value',
                unavailableReason: null,
            },
        }));
        await renderView({ tab: 'Services' });

        fireEvent.click(revealButton('Groq'));
        await waitFor(() => expect(screen.getByText(REAL_SECRET)).toBeTruthy());

        fireEvent.click(revealButton('Mistral'));

        await waitFor(() => expect(screen.getByText('mistral-only-value')).toBeTruthy());
        // There is only one slot, so the first value cannot still be on screen.
        expect(screen.queryByText(REAL_SECRET)).toBeNull();
    });

    it('clears the value after 30 seconds', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        await renderView({ tab: 'Services' });

        fireEvent.click(revealButton('Groq'));
        await waitFor(() => expect(screen.getByText(REAL_SECRET)).toBeTruthy());

        await act(async () => { vi.advanceTimersByTime(30_000); });

        expect(screen.queryByText(REAL_SECRET)).toBeNull();
    });

    it('clears the value when the tab is hidden', async () => {
        await renderView({ tab: 'Services' });
        fireEvent.click(revealButton('Groq'));
        await waitFor(() => expect(screen.getByText(REAL_SECRET)).toBeTruthy());

        Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
        await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });

        expect(screen.queryByText(REAL_SECRET)).toBeNull();
        Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    });

    it('clears the value on unmount, such as a view change or sign-out', async () => {
        const { unmount, container } = await renderView({ tab: 'Services' });
        fireEvent.click(revealButton('Groq'));
        await waitFor(() => expect(screen.getByText(REAL_SECRET)).toBeTruthy());

        unmount();

        expect(container.innerHTML).not.toContain(REAL_SECRET);
    });

    it('never writes a revealed value to storage or a data attribute', async () => {
        const { container } = await renderView({ tab: 'Services' });
        fireEvent.click(revealButton('Groq'));
        await waitFor(() => expect(screen.getByText(REAL_SECRET)).toBeTruthy());

        expect(JSON.stringify(localStorage)).not.toContain(REAL_SECRET);
        expect(JSON.stringify(sessionStorage)).not.toContain(REAL_SECRET);
        for (const node of container.querySelectorAll('*')) {
            for (const attribute of node.attributes) {
                expect(attribute.value).not.toContain(REAL_SECRET);
            }
        }
    });

    it('discards a superseded reveal response instead of resurrecting it', async () => {
        // Groq resolves after Mistral. Without the generation guard, Groq's
        // late response would overwrite Mistral's and restart the countdown.
        let releaseGroq;
        callables.revealAiCredential = vi.fn(({ providerId }) => {
            if (providerId === 'groq') {
                return new Promise((resolve) => {
                    releaseGroq = () => resolve({
                        data: { providerId, field: 'apiKey', value: REAL_SECRET, unavailableReason: null },
                    });
                });
            }
            return Promise.resolve({
                data: { providerId, field: 'apiKey', value: 'mistral-only-value', unavailableReason: null },
            });
        });
        await renderView({ tab: 'Services' });

        fireEvent.click(revealButton('Groq'));
        fireEvent.click(revealButton('Mistral'));
        await waitFor(() => expect(screen.getByText('mistral-only-value')).toBeTruthy());

        await act(async () => { releaseGroq(); });

        expect(screen.queryByText(REAL_SECRET)).toBeNull();
        expect(screen.getByText('mistral-only-value')).toBeTruthy();
    });

    it('says why a key could not be shown rather than showing an empty value', async () => {
        callables.revealAiCredential = vi.fn().mockResolvedValue({
            data: { providerId: 'groq', field: 'apiKey', value: null, unavailableReason: 'This credential is not configured.' },
        });
        await renderView({ tab: 'Services' });

        fireEvent.click(revealButton('Groq'));

        await waitFor(() => expect(screen.getByText('This credential is not configured.')).toBeTruthy());
    });

    it('offers no Show for a service without a key, and says it has none', async () => {
        await renderView({ tab: 'Services' });
        expect(screen.queryByRole('button', { name: 'Show Cerebras key' })).toBeNull();
        expect(within(serviceRow('Cerebras')).getByText('No key')).toBeTruthy();
        expect(within(serviceRow('Cerebras')).queryByText('********')).toBeNull();
    });

    it('keeps the focus on Show while the key is on its way, refusing a second press', async () => {
        let release;
        callables.revealAiCredential = vi.fn(() => new Promise((resolve) => {
            release = () => resolve({ data: { providerId: 'groq', field: 'apiKey', value: REAL_SECRET, unavailableReason: null } });
        }));
        await renderView({ tab: 'Services' });

        const show = revealButton('Groq');
        show.focus();
        fireEvent.click(show);
        await waitFor(() => expect(show.getAttribute('aria-disabled')).toBe('true'));
        // `aria-disabled`, not `disabled`: a disabled button drops the focus.
        expect(show.disabled).toBe(false);
        expect(document.activeElement).toBe(show);
        fireEvent.click(show);
        expect(callables.revealAiCredential).toHaveBeenCalledTimes(1);

        await act(async () => { release(); });
        await waitFor(() => expect(screen.getByText(REAL_SECRET)).toBeTruthy());
        expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Hide Groq key' }));
    });

    it('names each Show after its service', async () => {
        await renderView({ tab: 'Services' });

        // A page of identical "Show" buttons is unusable with a screen reader.
        const names = screen.getAllByRole('button', { name: /^Show / })
            .map((button) => button.getAttribute('aria-label'));
        expect(new Set(names).size).toBe(names.length);
        expect(names).toContain('Show Groq key');
        expect(names).toContain('Show Cloudflare Workers AI key');
    });

    // Last in this group, not first: the first test of the file pays for the
    // view's first load, and these two do several steps on top of it.
    it('hides a shown key as soon as it is replaced, not when its 30 seconds end', async () => {
        await renderView({ tab: 'Services' });
        fireEvent.click(revealButton('Groq'));
        await waitFor(() => expect(screen.getByText(REAL_SECRET)).toBeTruthy());

        fireEvent.click(screen.getByRole('button', { name: 'Replace key for Groq' }));
        fireEvent.change(await screen.findByLabelText(/^New key/), { target: { value: 'new-value' } });
        fireEvent.click(screen.getByRole('button', { name: 'Save key' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(screen.queryByText(REAL_SECRET)).toBeNull();
        expect(revealButton('Groq').getAttribute('aria-label')).toBe('Show Groq key');
    });

    it("keeps another service's shown key when one is replaced", async () => {
        await renderView({ tab: 'Services' });
        fireEvent.click(revealButton('Groq'));
        await waitFor(() => expect(screen.getByText(REAL_SECRET)).toBeTruthy());

        fireEvent.click(screen.getByRole('button', { name: 'Replace key for Google Gemini' }));
        fireEvent.change(await screen.findByLabelText(/^New key/), { target: { value: 'new-value' } });
        fireEvent.click(screen.getByRole('button', { name: 'Save key' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(screen.getByText(REAL_SECRET)).toBeTruthy();
    });
});


describe('a key that cannot be read is not a missing one', () => {
    it('says the key is saved and cannot be read, not "Add a key"', async () => {
        stubCallables({
            listAiProviders: vi.fn().mockResolvedValue({
                data: {
                    providers: PROVIDERS.map((row) => (row.id === 'gemini'
                        ? {
                            ...row,
                            configured: false,
                            credentialAccess: 'unreadable',
                            unreadableCredentials: ['apiKey'],
                            missingCredentials: [],
                            // As the server lists it: a value it could not read is not one it holds.
                            credentialFields: row.credentialFields.map((field) => ({ ...field, configured: false })),
                            health: 'credential_error',
                        }
                        : row)),
                    routing: routingFor(PROVIDERS),
                    telemetry: [],
                    generatedAt: '2026-08-02T12:00:00Z',
                },
            }),
        });

        await renderView({ tab: 'Services' });

        // Said on the service's row, which once contradicted the routing panel
        // on the same page about this service.
        const gemini = within(serviceRow('Google Gemini'));
        expect(gemini.getByText("Key can't be read")).toBeTruthy();
        expect(gemini.getByText(/Its key is saved, but SafeHaul can't read it here\. Run Check credential access on the More tab\./)).toBeTruthy();
        // Saved, so masked, and listed with the services that have a key; with
        // no Show, because the server cannot read it either.
        expect(gemini.getByText('********')).toBeTruthy();
        expect(gemini.queryByRole('button', { name: /^Show / })).toBeNull();
        expect(gemini.getByRole('button', { name: 'Replace key for Google Gemini' })).toBeTruthy();

        // And the wrong sentence must be gone *for this service*, not merely
        // supplemented — it is what sent operators to re-enter a working key.
        // Cerebras is genuinely without a key in the fixture and must keep
        // saying so, which is exactly the distinction being asserted.
        expect(serviceRow('Google Gemini').textContent).not.toContain('Add a key');
        expect(serviceRow('Cerebras').textContent).toContain('Add a key to use it.');
    });
});


describe('credential access check', () => {
    it('asks both Functions generations and names the account each runs as', async () => {
        stubCallables();
        await renderView({ tab: 'More' });

        fireEvent.click(screen.getByRole('button', { name: /Check credential access/i }));

        await waitFor(() => expect(screen.getByText(/1st generation/)).toBeTruthy());
        expect(screen.getByText(/2nd generation/)).toBeTruthy();
        // The two accounts are the diagnosis: a grant made to one leaves the
        // other refused, and nothing in the product could show that before.
        expect(screen.getByText(/proj@appspot\.gserviceaccount\.com/)).toBeTruthy();
        expect(screen.getByText(/proj-number-compute@developer\.gserviceaccount\.com/)).toBeTruthy();
    });

    it('names the refused secret and the grant to make', async () => {
        stubCallables({
            diagnoseAiCredentialAccessV1: vi.fn().mockResolvedValue({
                data: {
                    generation: 'v1',
                    runtime: { serviceAccount: 'proj@appspot.gserviceaccount.com', source: 'metadata' },
                    providers: [{
                        providerId: 'gemini',
                        displayName: 'Google Gemini',
                        secrets: [{
                            field: 'apiKey',
                            label: 'API key',
                            secretId: 'SAFEHAUL_AI_GEMINI_APIKEY',
                            exists: null,
                            readable: false,
                            reason: 'permission_denied',
                        }],
                    }],
                    unreadableCount: 1,
                    permissionDeniedCount: 1,
                    summary: '1 credential(s) refused for proj@appspot.gserviceaccount.com.'
                        + ' Grant roles/secretmanager.secretAccessor on the named secrets to that account.',
                },
            }),
        });
        await renderView({ tab: 'More' });

        fireEvent.click(screen.getByRole('button', { name: /Check credential access/i }));

        await waitFor(() => expect(screen.getByText(/SAFEHAUL_AI_GEMINI_APIKEY/)).toBeTruthy());
        expect(screen.getByText(/permission_denied/)).toBeTruthy();
        expect(screen.getByText(/secretmanager\.secretAccessor/)).toBeTruthy();
    });

    it('still reports one generation when the other cannot be checked', async () => {
        stubCallables({
            diagnoseAiCredentialAccessV1: vi.fn().mockRejectedValue(
                Object.assign(new Error('nope'), { code: 'functions/internal' }),
            ),
        });
        await renderView({ tab: 'More' });

        fireEvent.click(screen.getByRole('button', { name: /Check credential access/i }));

        // A diagnosis that needs both halves to succeed is useless in exactly
        // the situation it exists for.
        await waitFor(() => expect(screen.getByText('Check did not run')).toBeTruthy());
        expect(screen.getByText(/2nd generation/)).toBeTruthy();
    });

    it('never renders a credential value in the report', async () => {
        stubCallables();
        await renderView({ tab: 'More' });

        fireEvent.click(screen.getByRole('button', { name: /Check credential access/i }));
        await waitFor(() => expect(screen.getByText(/1st generation/)).toBeTruthy());

        expect(document.body.innerHTML).not.toContain(REAL_SECRET);
    });
});

