/**
 * Changing an order on the Jobs tab: the default order's editor and a job's,
 * one at a time, saved through the page's recent-sign-in guard.
 *
 * Part of the AiIntegrationsView contract suite. The fixtures, callable stubs
 * and spies live in `AiIntegrationsView.contract.support.jsx`; in them every
 * job runs on the default order (Groq, Google Gemini, Cloudflare Workers AI,
 * Mistral, Cerebras, SambaNova, OpenRouter, Hugging Face), OpenRouter rests,
 * SambaNova is off and Cerebras has no key. Each `vi.mock` below has to stay in
 * this file, because vitest hoists it per file and cannot register one from a
 * helper.
 */

import React from 'react';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('firebase/functions', async () => (await import('./AiIntegrationsView.contract.support')).firebaseFunctionsMock());
vi.mock('@lib/firebase', async () => (await import('./AiIntegrationsView.contract.support')).libFirebaseMock());
vi.mock('firebase/auth', async () => (await import('./AiIntegrationsView.contract.support')).firebaseAuthMock());
vi.mock('@shared/components/feedback', async () => (await import('./AiIntegrationsView.contract.support')).feedbackMock());

import {
    callables,
    PROVIDERS,
    reauthenticateWithCredential,
    renderView,
    resetHarness,
    routingFor,
    showError,
    showSuccess,
    stubCallables,
} from './AiIntegrationsView.contract.support';

beforeEach(() => {
    resetHarness();
});

afterEach(() => {
    vi.useRealTimers();
});

const LICENCE = "Read a driver's licence photo";
const BLOG = 'Write daily blog articles';

const STALE = () => Object.assign(new Error('failed-precondition: REAUTH_REQUIRED'), {
    code: 'functions/failed-precondition',
    message: 'REAUTH_REQUIRED: re-enter your password.',
});

/** `listAiProviders` answering with jobs' own orders. */
const listing = (own = {}) => vi.fn(async () => ({
    data: { providers: PROVIDERS, routing: routingFor(PROVIDERS, { own }), telemetry: [] },
}));

const card = (label) => within(screen.getByRole('article', { name: label }));
const defaultCard = () => within(screen.getByRole('region', { name: 'Default order' }));
const rowNames = (name) => within(screen.getByRole('list', { name }))
    .getAllByRole('listitem')
    .map((item) => item.querySelector('.font-medium')?.textContent);
const openJob = (label) => fireEvent.click(screen.getByRole('button', { name: `Change order for ${label}` }));
const chooseOwn = (label) => fireEvent.click(card(label).getByRole('radio', { name: /Give this job its own order/ }));

describe('the default order editor', () => {
    async function openDefault() {
        await renderView();
        fireEvent.click(screen.getByRole('button', { name: 'Edit default order' }));
        return screen.getByRole('list', { name: 'Default order, editing' });
    }

    it('opens in place, lists the services with a key, and takes focus', async () => {
        await openDefault();

        expect(rowNames('Default order, editing')).toEqual([
            'Groq', 'Google Gemini', 'Cloudflare Workers AI', 'Mistral', 'SambaNova', 'OpenRouter', 'Hugging Face',
        ]);
        // Its button gives way to the editor; focus lands on the first move.
        expect(screen.queryByRole('button', { name: 'Edit default order' })).toBeNull();
        expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Move Groq down' }));
        // Each row says what state its service is in.
        const rows = within(screen.getByRole('list', { name: 'Default order, editing' })).getAllByRole('listitem');
        expect(within(rows[4]).getByText('Off')).toBeTruthy();
        expect(within(rows[5]).getByText(/^Resting until /)).toBeTruthy();
    });

    it('moves a service, says so, keeps focus on the pressed control, and marks the change unsaved', async () => {
        await openDefault();
        expect(screen.queryByText('Unsaved changes')).toBeNull();

        const up = screen.getByRole('button', { name: 'Move Mistral up' });
        up.focus();
        fireEvent.click(up);

        expect(rowNames('Default order, editing').slice(0, 4))
            .toEqual(['Groq', 'Google Gemini', 'Mistral', 'Cloudflare Workers AI']);
        expect(document.activeElement.getAttribute('aria-label')).toBe('Move Mistral up');
        expect(screen.getByText('Mistral moved to position 3 of 7. Not saved yet.')).toBeTruthy();
        expect(screen.getByText('Unsaved changes')).toBeTruthy();
        expect(callables.setAiProviderPriority).not.toHaveBeenCalled();
    });

    it('keeps the end moves in place and in reach, refusing the press', async () => {
        await openDefault();

        const firstUp = screen.getByRole('button', { name: 'Move Groq up' });
        const lastDown = screen.getByRole('button', { name: 'Move Hugging Face down' });
        expect(firstUp).toHaveAttribute('aria-disabled', 'true');
        expect(lastDown).toHaveAttribute('aria-disabled', 'true');
        expect(firstUp.disabled).toBe(false);

        fireEvent.click(firstUp);
        fireEvent.click(lastDown);

        expect(rowNames('Default order, editing')[0]).toBe('Groq');
        expect(screen.queryByText('Unsaved changes')).toBeNull();
    });

    it('cancels back to what is saved, and returns focus to "Edit default order"', async () => {
        await openDefault();
        fireEvent.click(screen.getByRole('button', { name: 'Move Mistral up' }));

        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

        expect(screen.queryByRole('list', { name: 'Default order, editing' })).toBeNull();
        expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Edit default order' }));
        expect(screen.getByRole('list', { name: 'Default order' }).textContent).toMatch(/^1Groq.*2Google Gemini.*3Cloudflare/);
        expect(callables.setAiProviderPriority).not.toHaveBeenCalled();
    });

    it('saves through the default-order callable, as the whole list of ids it always took', async () => {
        await openDefault();
        fireEvent.click(screen.getByRole('button', { name: 'Move Google Gemini up' }));

        fireEvent.click(screen.getByRole('button', { name: 'Save order' }));

        // Moved first, then the rest where they were, Cerebras (no key) included.
        await waitFor(() => expect(callables.setAiProviderPriority).toHaveBeenCalledWith({
            providerIds: [
                'gemini', 'groq', 'cloudflare', 'mistral', 'sambanova', 'openrouter', 'huggingface', 'cerebras',
            ],
        }));
        await waitFor(() => expect(screen.queryByRole('list', { name: 'Default order, editing' })).toBeNull());
        expect(callables.listAiProviders).toHaveBeenCalledTimes(2);
        expect(showSuccess).toHaveBeenCalledWith('Default order saved. It applies to the next AI request.');
        expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Edit default order' }));
    });

    it('closes without saving when nothing changed', async () => {
        await openDefault();

        fireEvent.click(screen.getByRole('button', { name: 'Save order' }));

        expect(screen.queryByRole('list', { name: 'Default order, editing' })).toBeNull();
        expect(callables.setAiProviderPriority).not.toHaveBeenCalled();
    });

    it('shows a refused save in place and keeps the draft', async () => {
        callables.setAiProviderPriority = vi.fn(async () => {
            throw Object.assign(new Error('x'), {
                code: 'functions/invalid-argument',
                message: 'That order lists the same provider twice.',
            });
        });
        await openDefault();
        fireEvent.click(screen.getByRole('button', { name: 'Move Mistral up' }));

        fireEvent.click(screen.getByRole('button', { name: 'Save order' }));

        const alert = await defaultCard().findByRole('alert');
        expect(alert.textContent).toBe('That order lists the same provider twice.');
        expect(rowNames('Default order, editing')[2]).toBe('Mistral');
        expect(screen.getByText('Unsaved changes')).toBeTruthy();
        expect(showSuccess).not.toHaveBeenCalled();
        expect(showError).not.toHaveBeenCalled();
    });

    it('asks for the password on a stale sign-in, then saves once more', async () => {
        let calls = 0;
        callables.setAiProviderPriority = vi.fn(async () => {
            calls += 1;
            if (calls === 1) throw STALE();
            return { data: { saved: true, order: [] } };
        });
        reauthenticateWithCredential.mockResolvedValue({});
        await openDefault();
        fireEvent.click(screen.getByRole('button', { name: 'Move Mistral up' }));
        fireEvent.click(screen.getByRole('button', { name: 'Save order' }));

        fireEvent.change(await screen.findByLabelText(/password/i), { target: { value: 'artificial-password' } });
        fireEvent.click(screen.getByRole('button', { name: /Continue/i }));

        await waitFor(() => expect(screen.queryByRole('list', { name: 'Default order, editing' })).toBeNull());
        await waitFor(() => expect(screen.getByRole('button', { name: 'Edit default order' })).toHaveFocus());
        expect(callables.setAiProviderPriority).toHaveBeenCalledTimes(2);
        expect(showSuccess).toHaveBeenCalledWith('Default order saved. It applies to the next AI request.');
    });

    it('disables its rows while the order saves, then closes on what was sent', async () => {
        let finish;
        callables.setAiProviderPriority = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
        await openDefault();
        fireEvent.click(screen.getByRole('button', { name: 'Move Mistral up' }));

        fireEvent.click(screen.getByRole('button', { name: 'Save order' }));

        await waitFor(() => expect(screen.getByRole('button', { name: 'Move Mistral down' })).toBeDisabled());
        expect(screen.getByRole('button', { name: 'Move Groq down' })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();

        finish({ data: { saved: true, order: [] } });

        await waitFor(() => expect(screen.getByRole('button', { name: 'Edit default order' })).toHaveFocus());
        expect(screen.queryByRole('list', { name: 'Default order, editing' })).toBeNull();
        expect(callables.setAiProviderPriority).toHaveBeenCalledTimes(1);
        // Mistral moved up one place, ahead of Cloudflare Workers AI.
        expect(callables.setAiProviderPriority.mock.calls[0][0].providerIds.slice(0, 4))
            .toEqual(['groq', 'gemini', 'mistral', 'cloudflare']);
    });

    it('reports nothing, and keeps the draft, when the password prompt is dismissed', async () => {
        callables.setAiProviderPriority = vi.fn(async () => { throw STALE(); });
        await openDefault();
        fireEvent.click(screen.getByRole('button', { name: 'Move Mistral up' }));
        fireEvent.click(screen.getByRole('button', { name: 'Save order' }));

        await screen.findByLabelText(/password/i);
        fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^Cancel$/ }));

        await waitFor(() => expect(screen.queryByLabelText(/password/i)).toBeNull());
        expect(callables.setAiProviderPriority).toHaveBeenCalledTimes(1);
        expect(showSuccess).not.toHaveBeenCalled();
        expect(defaultCard().queryByRole('alert')).toBeNull();
        expect(rowNames('Default order, editing')[2]).toBe('Mistral');
    });

    it('asks before the browser tab closes on an unsaved change', async () => {
        await openDefault();
        const clean = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(clean);
        expect(clean.defaultPrevented).toBe(false);

        fireEvent.click(screen.getByRole('button', { name: 'Move Mistral up' }));
        const dirty = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(dirty);

        expect(dirty.defaultPrevented).toBe(true);
    });
});

describe('a job\'s order editor', () => {
    it('opens on the order the job follows, with focus on that choice', async () => {
        await renderView();
        openJob(LICENCE);

        const choice = card(LICENCE).getByRole('radio', { name: /Use the default order/ });
        expect(choice).toBeChecked();
        expect(document.activeElement).toBe(choice);
        expect(card(LICENCE).getByText('Tries Groq, Google Gemini, Mistral, OpenRouter and Hugging Face, in that order.'))
            .toBeTruthy();
        expect(screen.queryByRole('button', { name: `Change order for ${LICENCE}` })).toBeNull();
    });

    it('starts an own order from the services the default order tries for it', async () => {
        await renderView();
        openJob(LICENCE);
        chooseOwn(LICENCE);

        expect(rowNames(`Own order for ${LICENCE}, editing`))
            .toEqual(['Groq', 'Google Gemini', 'Mistral', 'OpenRouter', 'Hugging Face']);
        expect(card(LICENCE).getByText('Only these services will be tried for this job.')).toBeTruthy();
        expect(card(LICENCE).getByText('Unsaved changes')).toBeTruthy();
    });

    it('offers to add only the services that can do the job and have a key, and names those that cannot', async () => {
        await renderView();
        openJob(LICENCE);
        chooseOwn(LICENCE);
        fireEvent.click(screen.getByRole('button', { name: 'Remove Google Gemini' }));
        fireEvent.click(screen.getByRole('button', { name: 'Remove Hugging Face' }));

        const add = card(LICENCE).getByRole('combobox', { name: 'Add a service' });
        expect(within(add).getAllByRole('option').map((option) => option.textContent))
            .toEqual(['Choose a service', 'Google Gemini', 'Hugging Face']);
        expect(card(LICENCE).getByText(
            "Cloudflare Workers AI, Cerebras and SambaNova can't read photos."
            + ' Services without a key are not listed; add keys in Services.',
        )).toBeTruthy();

        fireEvent.change(add, { target: { value: 'huggingface' } });
        const addButton = card(LICENCE).getByRole('button', { name: 'Add' });
        addButton.focus();
        fireEvent.click(addButton);

        expect(rowNames(`Own order for ${LICENCE}, editing`))
            .toEqual(['Groq', 'Mistral', 'OpenRouter', 'Hugging Face']);
        expect(screen.getByText('Hugging Face added at position 4. Not saved yet.')).toBeTruthy();
        // Google Gemini can still join, so the list and Add stay, and so does focus.
        expect(addButton).toHaveFocus();
    });

    it('says to choose a service when Add is pressed with none chosen', async () => {
        await renderView();
        openJob(LICENCE);
        chooseOwn(LICENCE);
        fireEvent.click(screen.getByRole('button', { name: 'Remove Hugging Face' }));

        fireEvent.click(card(LICENCE).getByRole('button', { name: 'Add' }));

        expect(card(LICENCE).getByRole('alert').textContent).toBe('Choose a service to add.');
        expect(document.activeElement).toBe(card(LICENCE).getByRole('combobox', { name: 'Add a service' }));
    });

    it('moves focus to the note in its place when the last service that can join is added', async () => {
        await renderView();
        openJob(LICENCE);
        chooseOwn(LICENCE);
        fireEvent.click(screen.getByRole('button', { name: 'Remove Hugging Face' }));
        fireEvent.change(card(LICENCE).getByRole('combobox', { name: 'Add a service' }), { target: { value: 'huggingface' } });
        const addButton = card(LICENCE).getByRole('button', { name: 'Add' });
        addButton.focus();

        fireEvent.click(addButton);

        const note = card(LICENCE).getByText('Every service with a key that can do this job is in the order.');
        await waitFor(() => expect(note).toHaveFocus());
        expect(card(LICENCE).queryByRole('combobox', { name: 'Add a service' })).toBeNull();
        expect(rowNames(`Own order for ${LICENCE}, editing`))
            .toEqual(['Groq', 'Google Gemini', 'Mistral', 'OpenRouter', 'Hugging Face']);
    });

    it('saves its own order as the ids in it', async () => {
        await renderView();
        openJob(BLOG);
        chooseOwn(BLOG);
        fireEvent.click(screen.getByRole('button', { name: 'Move Google Gemini up' }));
        fireEvent.click(screen.getByRole('button', { name: 'Remove SambaNova' }));

        fireEvent.click(card(BLOG).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(callables.setAiJobProviderOrder).toHaveBeenCalledWith({
            jobId: 'blog',
            providerIds: ['gemini', 'groq', 'mistral', 'openrouter', 'huggingface'],
        }));
        await waitFor(() => expect(screen.queryByRole('list', { name: `Own order for ${BLOG}, editing` })).toBeNull());
        expect(showSuccess).toHaveBeenCalledWith(`Saved. "${BLOG}" now follows its own order.`);
        expect(callables.listAiProviders).toHaveBeenCalledTimes(2);
        expect(document.activeElement).toBe(screen.getByRole('button', { name: `Change order for ${BLOG}` }));
        expect(callables.setAiProviderPriority).not.toHaveBeenCalled();
    });

    it('sends a job back to the default order with null', async () => {
        stubCallables({ listAiProviders: listing({ reports: ['mistral', 'gemini'] }) });
        await renderView();
        openJob('Import PSP and MVR reports');
        expect(card('Import PSP and MVR reports').getByRole('radio', { name: /Give this job its own order/ })).toBeChecked();

        fireEvent.click(card('Import PSP and MVR reports').getByRole('radio', { name: /Use the default order/ }));
        fireEvent.click(card('Import PSP and MVR reports').getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(card('Import PSP and MVR reports')
            .queryByRole('group', { name: 'Which order should this job follow?' })).toBeNull());
        await waitFor(() => expect(screen.getByRole('button', { name: 'Change order for Import PSP and MVR reports' }))
            .toHaveFocus());
        expect(callables.setAiJobProviderOrder).toHaveBeenCalledWith({ jobId: 'reports', providerIds: null });
        expect(showSuccess).toHaveBeenCalledWith('Saved. "Import PSP and MVR reports" now follows the default order.');
    });

    it('refuses an empty own order before sending it', async () => {
        stubCallables({ listAiProviders: listing({ blog: ['groq'] }) });
        await renderView();
        openJob(BLOG);
        fireEvent.click(screen.getByRole('button', { name: 'Remove Groq' }));
        expect(document.activeElement).toBe(card(BLOG).getByRole('combobox', { name: 'Add a service' }));

        fireEvent.click(card(BLOG).getByRole('button', { name: 'Save' }));

        expect((await card(BLOG).findByRole('alert')).textContent)
            .toBe('Add at least one service, or choose the default order.');
        expect(callables.setAiJobProviderOrder).not.toHaveBeenCalled();
    });

    it('refuses a photo order with no service that reads five pages, naming those that do', async () => {
        await renderView();
        openJob(LICENCE);
        chooseOwn(LICENCE);
        for (const name of ['Google Gemini', 'Mistral', 'OpenRouter']) {
            fireEvent.click(screen.getByRole('button', { name: `Remove ${name}` }));
        }

        fireEvent.click(card(LICENCE).getByRole('button', { name: 'Save' }));

        expect((await card(LICENCE).findByRole('alert')).textContent).toBe(
            'This job can send up to 5 pages at once, and none of these services reads that many.'
            + ' Add one that does: Google Gemini, Mistral or OpenRouter.',
        );
        expect(callables.setAiJobProviderOrder).not.toHaveBeenCalled();
        expect(document.activeElement).toBe(card(LICENCE).getByRole('combobox', { name: 'Add a service' }));
    });

    it('shows the server\'s refusal whole, in place, and keeps the draft', async () => {
        const refusal = 'Cerebras cannot do "Read a driver\'s licence photo": it does not offer image understanding.';
        callables.setAiJobProviderOrder = vi.fn(async () => {
            throw Object.assign(new Error('x'), { code: 'functions/invalid-argument', message: refusal });
        });
        await renderView();
        openJob(LICENCE);
        chooseOwn(LICENCE);

        fireEvent.click(card(LICENCE).getByRole('button', { name: 'Save' }));

        expect((await card(LICENCE).findByRole('alert')).textContent).toBe(refusal);
        expect(rowNames(`Own order for ${LICENCE}, editing`)).toHaveLength(5);
        expect(showSuccess).not.toHaveBeenCalled();
    });

    it('asks for the password on a stale sign-in, then saves the job once more', async () => {
        let calls = 0;
        callables.setAiJobProviderOrder = vi.fn(async ({ jobId, providerIds }) => {
            calls += 1;
            if (calls === 1) throw STALE();
            return { data: { jobId, ownOrder: providerIds, effectiveOrder: providerIds, saved: true } };
        });
        reauthenticateWithCredential.mockResolvedValue({});
        await renderView();
        openJob(LICENCE);
        chooseOwn(LICENCE);
        fireEvent.click(card(LICENCE).getByRole('button', { name: 'Save' }));

        fireEvent.change(await screen.findByLabelText(/password/i), { target: { value: 'artificial-password' } });
        fireEvent.click(screen.getByRole('button', { name: /Continue/i }));

        await waitFor(() => expect(card(LICENCE)
            .queryByRole('group', { name: 'Which order should this job follow?' })).toBeNull());
        await waitFor(() => expect(screen.getByRole('button', { name: `Change order for ${LICENCE}` })).toHaveFocus());
        expect(callables.setAiJobProviderOrder).toHaveBeenCalledTimes(2);
        expect(showSuccess).toHaveBeenCalledWith(`Saved. "${LICENCE}" now follows its own order.`);
    });

    it('disables its controls while the order saves, then closes on what was sent', async () => {
        let finish;
        callables.setAiJobProviderOrder = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
        await renderView();
        openJob(LICENCE);
        chooseOwn(LICENCE);
        fireEvent.click(screen.getByRole('button', { name: 'Remove Hugging Face' }));

        fireEvent.click(card(LICENCE).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(card(LICENCE).getByRole('radio', { name: /Use the default order/ })).toBeDisabled());
        expect(card(LICENCE).getByRole('radio', { name: /Give this job its own order/ })).toBeDisabled();
        expect(card(LICENCE).getByRole('button', { name: 'Move Groq down' })).toBeDisabled();
        expect(card(LICENCE).getByRole('button', { name: 'Remove Groq' })).toBeDisabled();
        expect(card(LICENCE).getByRole('combobox', { name: 'Add a service' })).toBeDisabled();
        expect(card(LICENCE).getByRole('button', { name: 'Add' })).toBeDisabled();
        expect(card(LICENCE).getByRole('button', { name: 'Cancel' })).toBeDisabled();

        const sent = ['groq', 'gemini', 'mistral', 'openrouter'];
        finish({ data: { jobId: 'licence_photo', ownOrder: sent, effectiveOrder: sent, saved: true } });

        await waitFor(() => expect(screen.getByRole('button', { name: `Change order for ${LICENCE}` })).toHaveFocus());
        expect(callables.setAiJobProviderOrder).toHaveBeenCalledTimes(1);
        expect(callables.setAiJobProviderOrder).toHaveBeenCalledWith({ jobId: 'licence_photo', providerIds: sent });
    });

    it('returns focus to "Change order" on Cancel, with the job as it was', async () => {
        await renderView();
        openJob(LICENCE);
        chooseOwn(LICENCE);

        fireEvent.click(card(LICENCE).getByRole('button', { name: 'Cancel' }));

        expect(document.activeElement).toBe(screen.getByRole('button', { name: `Change order for ${LICENCE}` }));
        expect(card(LICENCE).getByText('Default order')).toBeTruthy();
        expect(callables.setAiJobProviderOrder).not.toHaveBeenCalled();
    });
});

describe('one editor at a time', () => {
    it('switches straight to another job when the open editor has no change', async () => {
        await renderView();
        openJob(LICENCE);

        openJob(BLOG);

        expect(screen.queryByRole('dialog')).toBeNull();
        expect(card(LICENCE).queryByRole('radio')).toBeNull();
        expect(card(BLOG).getByRole('radio', { name: /Use the default order/ })).toBeChecked();
    });

    it('asks before discarding a change, and keeps it on "Keep editing"', async () => {
        await renderView();
        openJob(LICENCE);
        chooseOwn(LICENCE);

        openJob(BLOG);

        const dialog = screen.getByRole('dialog', { name: 'Discard your changes?' });
        fireEvent.click(within(dialog).getByRole('button', { name: 'Keep editing' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(card(LICENCE).getByRole('radio', { name: /Give this job its own order/ })).toBeChecked();
        expect(card(BLOG).queryByRole('radio')).toBeNull();
    });

    it('opens the other editor once the change is discarded', async () => {
        await renderView();
        fireEvent.click(screen.getByRole('button', { name: 'Edit default order' }));
        fireEvent.click(screen.getByRole('button', { name: 'Move Mistral up' }));

        openJob(BLOG);
        fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Discard changes' }));

        await waitFor(() => expect(card(BLOG).getByRole('radio', { name: /Use the default order/ })).toBeChecked());
        expect(screen.queryByRole('list', { name: 'Default order, editing' })).toBeNull();
        expect(screen.getByRole('list', { name: 'Default order' }).textContent).toMatch(/^1Groq.*2Google Gemini.*3Cloudflare/);
    });

    it('keeps a draft while another tab is open', async () => {
        await renderView();
        fireEvent.click(screen.getByRole('button', { name: 'Edit default order' }));
        fireEvent.click(screen.getByRole('button', { name: 'Move Mistral up' }));

        fireEvent.click(screen.getByRole('tab', { name: 'Services' }));
        const jobs = screen.getByRole('tab', { name: 'Jobs' });
        jobs.focus();
        fireEvent.click(jobs);

        expect(rowNames('Default order, editing')[2]).toBe('Mistral');
        expect(screen.getByText('Unsaved changes')).toBeTruthy();
        // Coming back does not move focus into the editor.
        expect(document.activeElement).toBe(jobs);
    });
});
