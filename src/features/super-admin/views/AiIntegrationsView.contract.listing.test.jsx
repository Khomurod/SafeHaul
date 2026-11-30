/**
 * Listing: every provider on the Services tab, the blog's image sources gone to Blog Posts, and the page's heading structure.
 *
 * Part of the AiIntegrationsView contract suite, split from the original
 * single file by subject. The fixtures, callable stubs, spies and the
 * security-proof context live in `AiIntegrationsView.contract.support.jsx`;
 * the properties pinned across the suite are listed there and in the view.
 * Each `vi.mock` below has to stay in this file, because vitest hoists it
 * per file and cannot register one from a helper.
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
    PROVIDERS,
    httpsCallable,
    stubCallables,
    renderInRouter,
    renderView,
    resetHarness,
} from './AiIntegrationsView.contract.support';

beforeEach(() => {
    resetHarness();
});

afterEach(() => {
    vi.useRealTimers();
});

describe('provider listing', () => {
    it('lists every supported provider', async () => {
        await renderView({ tab: 'Services' });
        for (const row of PROVIDERS) {
            expect(screen.getAllByText(row.displayName).length).toBeGreaterThan(0);
        }
    });

    it('shows each provider its position in the fallback order', async () => {
        await renderView({ tab: 'Services' });
        expect(screen.getByText('Fallback position 1')).toBeTruthy();
        expect(screen.getByText('Fallback position 8')).toBeTruthy();
    });

    it('renders providers in registry priority order, not alphabetically', async () => {
        await renderView({ tab: 'Services' });
        const rendered = screen.getAllByText(/^Fallback position \d$/)
            .map((node) => Number(node.textContent.replace(/\D/g, '')));
        expect(rendered).toEqual([...rendered].sort((a, b) => a - b));
    });

    it('distinguishes configured, unconfigured, disabled and cooldown states in text', async () => {
        await renderView({ tab: 'Services' });
        // Several fixture providers are healthy, so these are "at least one".
        expect(screen.getAllByText('Healthy').length).toBeGreaterThan(0);
        expect(screen.getAllByText('Not configured').length).toBeGreaterThan(0);
        expect(screen.getAllByText('Disabled').length).toBeGreaterThan(0);
        expect(screen.getAllByText('Quota cooldown').length).toBeGreaterThan(0);
    });

    it('names the missing credential rather than just saying unconfigured', async () => {
        await renderView({ tab: 'Services' });
        expect(screen.getByText(/Needs API key/)).toBeTruthy();
    });

    it('lists the capabilities each provider supports', async () => {
        await renderView({ tab: 'Services' });
        expect(screen.getAllByText('Text generation').length).toBeGreaterThan(0);
        expect(screen.getAllByText('Structured JSON output').length).toBeGreaterThan(0);
    });

    it('surfaces a load failure with a retry rather than an empty table', async () => {
        stubCallables({
            listAiProviders: vi.fn().mockRejectedValue({ code: 'functions/internal' }),
        });
        renderInRouter(<AiIntegrationsView />);
        await waitFor(() => expect(screen.getByText(/could not be loaded/i)).toBeTruthy());

        fireEvent.click(screen.getByRole('tab', { name: 'Services' }));

        // The table's own failure, with its own Retry, under the header row.
        const card = screen.getByRole('table', { name: 'AI provider configuration' }).closest('.ds-data-table');
        expect(within(card).getByRole('alert').textContent).toMatch(/could not be loaded/i);
        expect(within(card).getByRole('button', { name: 'Retry' })).toBeTruthy();
        expect(screen.queryByText('No AI providers are registered.')).toBeNull();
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

    it('explains the credential-handling guarantees beside the keys', async () => {
        await renderView({ tab: 'Services' });

        expect(screen.getByText(/masked by default and revealed one at a time/i)).toBeTruthy();
        expect(screen.getByText(/clears after 30 seconds/i)).toBeTruthy();
        expect(screen.getByText(/take effect without a deployment/i)).toBeTruthy();
    });

    it('gives every reveal control a name that identifies its provider and field', async () => {
        await renderView({ tab: 'Services' });

        // A page of identical "Reveal" buttons is unusable with a screen reader.
        const names = screen.getAllByRole('button', { name: /^Reveal / })
            .map((button) => button.getAttribute('aria-label'));
        expect(new Set(names).size).toBe(names.length);
        expect(names).toContain('Reveal Groq API key');
        expect(names).toContain('Reveal Cloudflare Workers AI API token');
    });
});
