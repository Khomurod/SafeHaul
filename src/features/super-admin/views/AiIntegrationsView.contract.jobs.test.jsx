/**
 * The page frame and the Jobs tab as read: the four tabs, one read of the
 * list, its loading and failed states, the notice, the default order and each
 * job's order. Changing an order is `.contract.jobOrders`.
 *
 * Part of the AiIntegrationsView contract suite. The fixtures, callable stubs
 * and spies live in `AiIntegrationsView.contract.support.jsx`; in them every
 * job runs on the default order, OpenRouter rests, SambaNova is off and
 * Cerebras has no key. Each `vi.mock` below has to stay in this file, because
 * vitest hoists it per file and cannot register one from a helper.
 */

import React from 'react';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('firebase/functions', async () => (await import('./AiIntegrationsView.contract.support')).firebaseFunctionsMock());
vi.mock('@lib/firebase', async () => (await import('./AiIntegrationsView.contract.support')).libFirebaseMock());
vi.mock('firebase/auth', async () => (await import('./AiIntegrationsView.contract.support')).firebaseAuthMock());
vi.mock('@shared/components/feedback', async () => (await import('./AiIntegrationsView.contract.support')).feedbackMock());

import { AiIntegrationsView } from './AiIntegrationsView';
import {
    callables,
    PROVIDERS,
    renderInRouter,
    renderView,
    resetHarness,
    routingFor,
    stubCallables,
} from './AiIntegrationsView.contract.support';

beforeEach(() => {
    resetHarness();
});

afterEach(() => {
    vi.useRealTimers();
});

/** `listAiProviders` answering with these rows and jobs' own orders. */
const listing = (providers = PROVIDERS, own = {}) => vi.fn(async () => ({
    data: { providers, routing: routingFor(providers, { own }), telemetry: [], generatedAt: '2026-11-30T12:00:00Z' },
}));

const jobCard = (label) => screen.getByRole('article', { name: label });
const chainNames = (list) => within(list).getAllByRole('listitem')
    .map((item) => item.textContent.replace(/^\d+/, ''));

describe('the frame', () => {
    it('opens on Jobs, under a title that says what the page is for', async () => {
        await renderView();

        expect(screen.getByRole('heading', { level: 2, name: 'AI Integrations' })).toBeTruthy();
        expect(screen.getByText(
            'Choose which AI service does each job, and in what order. The first working service answers; the rest are backups.',
        )).toBeTruthy();
        expect(screen.getByRole('tab', { name: 'Jobs' })).toHaveAttribute('aria-selected', 'true');
        expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', screen.getByRole('tab', { name: 'Jobs' }).id);
    });

    it('reads the list once: not again on another tab, and never on a timer', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        await renderView();

        for (const tab of ['Services', 'Log', 'More', 'Jobs']) {
            fireEvent.click(screen.getByRole('tab', { name: tab }));
        }
        await act(async () => { vi.advanceTimersByTime(30 * 60 * 1000); });

        expect(callables.listAiProviders).toHaveBeenCalledTimes(1);
    });

    it('shows the jobs in grey while the list is on its way, and says so once', async () => {
        let answer;
        stubCallables({ listAiProviders: vi.fn(() => new Promise((resolve) => { answer = resolve; })) });
        renderInRouter(<AiIntegrationsView />);

        expect(await screen.findByText('Loading the AI jobs and their order.')).toBeTruthy();
        // Nothing that reads as a fact: no counts, no "no services", no order to edit.
        expect(screen.queryByText(/No service/)).toBeNull();
        expect(screen.queryByRole('button', { name: /Edit default order|Change order/ })).toBeNull();

        await act(async () => {
            answer({ data: { providers: PROVIDERS, routing: routingFor(PROVIDERS), telemetry: [] } });
        });
        expect(await screen.findByRole('list', { name: 'Default order' })).toBeTruthy();
        expect(screen.queryByText('Loading the AI jobs and their order.')).toBeNull();
    });

    it('says the list could not be loaded, offers Try again, and shows no order to edit', async () => {
        let calls = 0;
        stubCallables({
            listAiProviders: vi.fn(async () => {
                calls += 1;
                if (calls === 1) throw Object.assign(new Error('internal'), { code: 'functions/internal' });
                return { data: { providers: PROVIDERS, routing: routingFor(PROVIDERS), telemetry: [] } };
            }),
        });
        renderInRouter(<AiIntegrationsView />);

        const alert = await screen.findByRole('alert');
        expect(alert.textContent).toMatch(/The AI services could not be loaded/);
        expect(screen.queryByRole('list', { name: 'Default order' })).toBeNull();
        expect(screen.queryByRole('button', { name: /Edit default order|Change order/ })).toBeNull();
        expect(screen.queryByText(/jobs are working/)).toBeNull();

        fireEvent.click(screen.getByRole('button', { name: /Try again/ }));

        expect(await screen.findByRole('list', { name: 'Default order' })).toBeTruthy();
        expect(callables.listAiProviders).toHaveBeenCalledTimes(2);
    });
});

describe('the notice', () => {
    it('says every job is working, and names the resting service its backups cover', async () => {
        await renderView();

        expect(screen.getByText('All 5 jobs are working.')).toBeTruthy();
        expect(screen.getByText(/^OpenRouter is resting until \d{1,2}:\d{2}\s?[AP]M; backups cover it\.$/)).toBeTruthy();
    });

    it('names a job no service can answer, and what to do', async () => {
        // Cerebras has no key, so a blog that may use only Cerebras has nobody.
        stubCallables({ listAiProviders: listing(PROVIDERS, { blog: ['cerebras'] }) });
        await renderView();

        expect(screen.getByText('1 job has no working service: Write daily blog articles.')).toBeTruthy();
        expect(screen.getByText(/^Add a key or change its order\./)).toBeTruthy();
        expect(screen.queryByText(/jobs are working/)).toBeNull();
    });
});

describe('the default order', () => {
    it('shows the services with a key, numbered, with what keeps one from answering', async () => {
        await renderView();

        const chain = screen.getByRole('list', { name: 'Default order' });
        expect(chainNames(chain)).toEqual([
            'Groq',
            'Google Gemini',
            'Cloudflare Workers AI',
            'Mistral',
            'SambaNovaOff',
            'OpenRouterResting',
            'Hugging Face',
        ]);
        // Cerebras has no key: it is skipped anyway, and calm, not listed.
        expect(within(chain).queryByText('Cerebras')).toBeNull();
        expect(screen.getByText('Used by all 5 jobs now.')).toBeTruthy();
    });

    it('says which jobs use it once some have their own', async () => {
        stubCallables({ listAiProviders: listing(PROVIDERS, { licence_photo: ['gemini', 'groq'] }) });
        await renderView();

        expect(screen.getByText(
            'Used now by 4 of 5 jobs: Import PSP and MVR reports, Read company documents, Place fields in E-Docs, Write daily blog articles.',
        )).toBeTruthy();
    });
});

describe('the jobs', () => {
    it('shows each of the server\'s jobs with what it needs, its order and who answers first', async () => {
        await renderView();

        expect(screen.getAllByRole('article').map((card) => within(card).getByRole('heading', { level: 4 }).textContent))
            .toEqual([
                "Read a driver's licence photo",
                'Import PSP and MVR reports',
                'Read company documents',
                'Place fields in E-Docs',
                'Write daily blog articles',
            ]);

        const licence = within(jobCard("Read a driver's licence photo"));
        expect(licence.getByText("CDL auto-fill in a driver's application, and a licence a carrier sends as photos.")).toBeTruthy();
        expect(licence.getByText('Needs: Photos')).toBeTruthy();
        expect(licence.getByText('Default order')).toBeTruthy();
        expect(licence.getByText('Working')).toBeTruthy();
        expect(licence.getByText('Groq answers first.')).toBeTruthy();
        // On the default order a job lists the services that can do it and
        // have a key: no Cloudflare, Cerebras or SambaNova for photos.
        expect(chainNames(licence.getByRole('list', { name: "Order for Read a driver's licence photo" })))
            .toEqual(['Groq', 'Google Gemini', 'Mistral', 'OpenRouterResting', 'Hugging Face']);

        const blog = within(jobCard('Write daily blog articles'));
        expect(blog.getByText('Needs: Text')).toBeTruthy();
        expect(chainNames(blog.getByRole('list', { name: 'Order for Write daily blog articles' })))
            .toEqual(['Groq', 'Google Gemini', 'Mistral', 'SambaNovaOff', 'OpenRouterResting', 'Hugging Face']);
    });

    it('marks a job with its own order and shows only the services in it', async () => {
        stubCallables({ listAiProviders: listing(PROVIDERS, { reports: ['openrouter', 'mistral'] }) });
        await renderView();

        const reports = within(jobCard('Import PSP and MVR reports'));
        expect(reports.getByText('Own order')).toBeTruthy();
        expect(chainNames(reports.getByRole('list', { name: 'Order for Import PSP and MVR reports' })))
            .toEqual(['OpenRouterResting', 'Mistral']);
        // The first in its order rests; the next one answers.
        expect(reports.getByText('Mistral answers first.')).toBeTruthy();
    });

    it('offers a named "Change order" on every job', async () => {
        await renderView();

        for (const card of screen.getAllByRole('article')) {
            const label = within(card).getByRole('heading', { level: 4 }).textContent;
            expect(within(card).getByRole('button', { name: `Change order for ${label}` })).toBeTruthy();
        }
    });

    it('keeps what is on screen when a later read fails, and says so', async () => {
        let calls = 0;
        stubCallables({
            listAiProviders: vi.fn(async () => {
                calls += 1;
                if (calls > 1) throw Object.assign(new Error('internal'), { code: 'functions/internal' });
                return { data: { providers: PROVIDERS, routing: routingFor(PROVIDERS), telemetry: [] } };
            }),
        });
        await renderView();
        // A save reads the list again; here that read fails.
        fireEvent.click(screen.getByRole('button', { name: 'Edit default order' }));
        fireEvent.click(screen.getByRole('button', { name: 'Move Google Gemini up' }));
        fireEvent.click(screen.getByRole('button', { name: 'Save order' }));

        const notice = await screen.findByText('The AI services could not be read again.');
        // Said aloud: it lands in a region that was there, empty, before it.
        expect(notice.closest('[role="alert"]')).toBeTruthy();
        expect(screen.getByRole('list', { name: 'Default order' })).toBeTruthy();
        expect(screen.getAllByRole('article')).toHaveLength(5);
        expect(screen.getByRole('button', { name: /Try again/ })).toBeTruthy();
    });
});

describe('the More tab', () => {
    it('says the blog\'s image sources moved, and links to Blog Posts', async () => {
        await renderView({ tab: 'More' });

        expect(screen.getByText('Image sources for the blog are now in Blog Posts.')).toBeTruthy();
        expect(screen.getByRole('link', { name: 'Open Blog Posts' })).toHaveAttribute('href', '/super-admin/blog-posts');
        // The checks it holds are today's.
        expect(screen.getByRole('button', { name: /Verify model pins/ })).toBeTruthy();
        expect(screen.getByRole('button', { name: /Check credential access/ })).toBeTruthy();
    });
});
