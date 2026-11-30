/**
 * The services list: every service in its place, what it can do, its status in
 * the screen's words, what can be done to it, its loading and failed states,
 * the blog's image sources gone to Blog Posts, and the page's heading structure.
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

import { AiIntegrationsView } from './AiIntegrationsView';
import {
    callables,
    PROVIDERS,
    httpsCallable,
    routingFor,
    stubCallables,
    renderInRouter,
    renderView,
    resetHarness,
    servicesTable,
    serviceRow,
} from './AiIntegrationsView.contract.support';

beforeEach(() => {
    resetHarness();
});

afterEach(() => {
    vi.useRealTimers();
});

const rowNames = () => within(servicesTable()).getAllByRole('rowheader')
    .map((cell) => PROVIDERS.find((row) => cell.textContent.startsWith(row.displayName)).displayName);

describe('the services list', () => {
    it('lists every service: those with a key first, then those without, each in the default order', async () => {
        await renderView({ tab: 'Services' });

        // Cerebras has no key, so it follows the services that have one.
        expect(rowNames()).toEqual([
            'Groq', 'Google Gemini', 'Cloudflare Workers AI', 'Mistral', 'SambaNova', 'OpenRouter', 'Hugging Face', 'Cerebras',
        ]);
    });

    it('follows the default order the server sends, not the registry\'s', async () => {
        const reordered = [...PROVIDERS].reverse();
        stubCallables({
            listAiProviders: vi.fn().mockResolvedValue({
                data: { providers: reordered, routing: routingFor(reordered), telemetry: [], generatedAt: '2026-08-02T12:00:00Z' },
            }),
        });
        await renderView({ tab: 'Services' });

        expect(rowNames()).toEqual([
            'Hugging Face', 'OpenRouter', 'SambaNova', 'Mistral', 'Cloudflare Workers AI', 'Google Gemini', 'Groq', 'Cerebras',
        ]);
    });

    it('says what each service can do, from the jobs it can do', async () => {
        await renderView({ tab: 'Services' });

        const chips = (name) => within(serviceRow(name)).queryAllByText(/^(Photos|Text)$/).map((node) => node.textContent);
        expect(chips('Groq')).toEqual(['Photos', 'Text']);
        // It reads no photos, so only the text job can use it.
        expect(chips('Cerebras')).toEqual(['Text']);
        // No job can use it at all.
        expect(chips('Cloudflare Workers AI')).toEqual([]);
        expect(within(servicesTable()).getAllByRole('rowheader')[0].textContent).toBe('GroqCan do:PhotosText');
    });

    it('gives every service one badge and one plain line in the screen\'s words', async () => {
        await renderView({ tab: 'Services' });

        const status = (name) => {
            const cells = within(serviceRow(name)).getAllByRole('cell');
            return cells[0].textContent;
        };
        expect(status('Groq')).toBe('WorkingNot used yet.');
        expect(status('SambaNova')).toBe('OffTurned off. Jobs skip it.');
        expect(status('OpenRouter')).toMatch(/^Resting until \d{1,2}:\d{2} (AM|PM)It reached its usage limit\. Jobs skip it until then\.$/);
        expect(status('Cerebras')).toBe('Not set upAdd a key to use it.');
        expect(status('Cloudflare Workers AI')).toBe("Can't do SafeHaul's workIt can't read photos or long texts.");
    });

    it('keeps a service without a key calm: no warning, no switch, one Add key', async () => {
        await renderView({ tab: 'Services' });
        const cerebras = within(serviceRow('Cerebras'));

        expect(cerebras.getByText('Not set up').getAttribute('data-tone')).toBe('neutral');
        expect(cerebras.queryByRole('switch')).toBeNull();
        expect(cerebras.getAllByRole('button').map((button) => button.textContent)).toEqual(['Add key for Cerebras']);
    });

    it('offers every service with a key its switch, Test, Replace key and More', async () => {
        await renderView({ tab: 'Services' });
        const groq = within(serviceRow('Groq'));

        expect(groq.getByRole('switch', { name: 'Use Groq' }).getAttribute('aria-checked')).toBe('true');
        expect(groq.getAllByRole('button').map((button) => button.textContent || button.getAttribute('aria-label'))).toEqual([
            'Show Groq key', 'Test Groq', 'Replace key for Groq', 'More actions for Groq',
        ]);
        // The service that is off says so on its switch too.
        expect(within(serviceRow('SambaNova')).getByRole('switch', { name: 'Use SambaNova' }).getAttribute('aria-checked')).toBe('false');
    });

    it('offers nothing to do to a service no job can use and that has no key', async () => {
        const keyless = PROVIDERS.map((row) => (row.id === 'cloudflare'
            ? { ...row, configured: false, credentialFields: row.credentialFields.map((field) => ({ ...field, configured: false })) }
            : row));
        stubCallables({
            listAiProviders: vi.fn().mockResolvedValue({
                data: { providers: keyless, routing: routingFor(keyless), telemetry: [], generatedAt: '2026-08-02T12:00:00Z' },
            }),
        });
        await renderView({ tab: 'Services' });

        // Last, under the services that only lack a key.
        expect(rowNames().slice(-2)).toEqual(['Cerebras', 'Cloudflare Workers AI']);
        const cloudflare = within(serviceRow('Cloudflare Workers AI'));
        expect(cloudflare.queryAllByRole('button')).toEqual([]);
        expect(cloudflare.queryByRole('switch')).toBeNull();
        expect(cloudflare.getByText('No key')).toBeTruthy();
    });

    it('reads the list once when the page opens, and never again on its own', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        await renderView({ tab: 'Services' });

        await act(async () => { vi.advanceTimersByTime(10 * 60 * 1000); });

        expect(callables.listAiProviders).toHaveBeenCalledTimes(1);
    });
});

describe('the list\'s loading and failed states', () => {
    it('shows its rows in grey until the list arrives, never "no services"', async () => {
        let answer;
        callables.listAiProviders = vi.fn(() => new Promise((resolve) => { answer = resolve; }));
        renderInRouter(<AiIntegrationsView />);
        fireEvent.click(screen.getByRole('tab', { name: 'Services' }));

        expect(screen.getByText('Loading the AI services')).toBeTruthy();
        expect(screen.queryByText('No AI services are listed.')).toBeNull();

        await act(async () => {
            answer({ data: { providers: PROVIDERS, routing: routingFor(PROVIDERS), telemetry: [], generatedAt: '2026-08-02T12:00:00Z' } });
        });
        await waitFor(() => expect(serviceRow('Groq')).toBeTruthy());
    });

    it('surfaces a load failure with a retry rather than an empty list', async () => {
        stubCallables({
            listAiProviders: vi.fn().mockRejectedValue({ code: 'functions/internal' }),
        });
        renderInRouter(<AiIntegrationsView />);
        await waitFor(() => expect(screen.getByText(/could not be loaded/i)).toBeTruthy());

        fireEvent.click(screen.getByRole('tab', { name: 'Services' }));

        // The table's own failure, with its own Retry, under the header row.
        const card = servicesTable().closest('.ds-data-table');
        expect(within(card).getByRole('alert').textContent).toMatch(/could not be loaded/i);
        expect(within(card).getByRole('button', { name: 'Retry' })).toBeTruthy();
        expect(screen.queryByText('No AI services are listed.')).toBeNull();
    });

    it('keeps the rows, and the focus, when the list is read again after a change', async () => {
        let answerAgain;
        await renderView({ tab: 'Services' });
        callables.listAiProviders = vi.fn(() => new Promise((resolve) => { answerAgain = resolve; }));
        const use = screen.getByRole('switch', { name: 'Use Groq' });
        use.focus();

        fireEvent.click(use);
        await waitFor(() => expect(callables.listAiProviders).toHaveBeenCalledTimes(1));

        // Reading again draws no grey rows over the list: the switch stays.
        expect(screen.queryByText('Loading the AI services')).toBeNull();
        expect(document.activeElement).toBe(use);
        await act(async () => {
            answerAgain({ data: { providers: PROVIDERS, routing: routingFor(PROVIDERS), telemetry: [], generatedAt: '2026-08-02T12:00:00Z' } });
        });
        expect(document.activeElement).toBe(screen.getByRole('switch', { name: 'Use Groq' }));
    });
});

describe('the blog image sources', () => {
    // They are not AI providers: their keys are on Blog Posts
    // (`BlogPostsView.contract.imageSources.test.jsx`).
    it('are neither loaded nor shown here', async () => {
        await renderView();

        expect(screen.queryByText('Research & Media')).toBeNull();
        expect(screen.queryByText('Pexels')).toBeNull();
        expect(screen.queryByText(/approved SafeHaul illustration/)).toBeNull();
        expect(httpsCallable.mock.calls.map(([, name]) => name)).not.toContain('listMediaProviders');
    });
});

describe('page structure', () => {
    it('starts at h2, because the Super Admin masthead owns the single h1', async () => {
        await renderView();

        expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
        expect(screen.getByRole('heading', { level: 2, name: 'AI Integrations' })).toBeTruthy();
    });

    it('names the Services tab\'s three parts under the page\'s heading', async () => {
        await renderView({ tab: 'Services' });

        expect(screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent))
            .toEqual(['AI services', 'Models', 'How keys are protected']);
    });

    it('says how keys are protected, under the keys', async () => {
        await renderView({ tab: 'Services' });

        const card = screen.getByRole('heading', { name: 'How keys are protected' }).closest('section');
        expect(within(card).getByText(/kept in Google Secret Manager, never in the database, and work without a deployment/)).toBeTruthy();
        expect(within(card).getByText(/Show reveals one key at a time, after a recent sign-in/)).toBeTruthy();
        expect(within(card).getByText(/hides again after 30 seconds/)).toBeTruthy();
        expect(within(card).getByText(/Showing or changing a key is recorded, without the key/)).toBeTruthy();
    });

    it('never says provider or credential where a person reads the list', async () => {
        await renderView({ tab: 'Services' });

        const words = servicesTable().closest('section').textContent;
        expect(words).not.toMatch(/provider/i);
        expect(words).not.toMatch(/credential(?! access)/i);
    });
});
