/**
 * Changes on the Services tab: a key added, replaced and deleted (typed back),
 * the More menu, the Use switch, a service's settings, and re-authentication.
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
    showSuccess,
    showError,
    reauthenticateWithCredential,
    PROVIDERS,
    REAL_SECRET,
    routingFor,
    stubCallables,
    renderView,
    revealButton,
    resetHarness,
    serviceRow,
    openMoreMenu,
} from './AiIntegrationsView.contract.support';

beforeEach(() => {
    resetHarness();
});

afterEach(() => {
    vi.useRealTimers();
});

/**
 * `listAiProviders` answering from `rows`, which a test changes as the server
 * would after a save, so the list read again shows it.
 */
function liveList(rows) {
    const state = { rows };
    callables.listAiProviders = vi.fn(async () => ({
        data: { providers: state.rows, routing: routingFor(state.rows), telemetry: [], generatedAt: '2026-08-02T12:00:00Z' },
    }));
    return state;
}

const withKey = (row, configured) => ({
    ...row,
    configured,
    missingCredentials: configured ? [] : ['apiKey'],
    credentialFields: row.credentialFields.map((field) => ({ ...field, configured })),
});

/** A callable that first answers "sign in again", then `data`. */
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

describe('adding and replacing a key', () => {
    it('opens an empty, masked field when replacing a key', async () => {
        await renderView({ tab: 'Services' });

        fireEvent.click(screen.getByRole('button', { name: 'Replace key for Groq' }));

        const dialog = await screen.findByRole('dialog', { name: 'Replace the Groq key' });
        const input = within(dialog).getByLabelText(/^New key/);
        // Preloading the current value would put a key on screen with no
        // Show, no timer and no audit record.
        expect(input.value).toBe('');
        expect(input.type).toBe('password');
        // What to paste, in the vendor's own words.
        expect(within(dialog).getByText('Groq API key.')).toBeTruthy();
    });

    it('saves a replacement key and reads the list again', async () => {
        await renderView({ tab: 'Services' });
        fireEvent.click(screen.getByRole('button', { name: 'Replace key for Groq' }));

        fireEvent.change(await screen.findByLabelText(/^New key/), { target: { value: 'new-value' } });
        fireEvent.click(screen.getByRole('button', { name: 'Save key' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(showSuccess).toHaveBeenCalledWith('Groq key replaced.');
        expect(callables.saveAiCredential).toHaveBeenCalledWith({ providerId: 'groq', field: 'apiKey', value: 'new-value' });
        await waitFor(() => expect(callables.listAiProviders).toHaveBeenCalledTimes(2));
    });

    it('adds a key to a service that has none, which then joins those with a key', async () => {
        const list = liveList(PROVIDERS);
        callables.saveAiCredential = vi.fn(async () => {
            list.rows = list.rows.map((row) => (row.id === 'cerebras' ? withKey(row, true) : row));
            return { data: { saved: true } };
        });
        await renderView({ tab: 'Services' });

        const add = screen.getByRole('button', { name: 'Add key for Cerebras' });
        add.focus();
        fireEvent.click(add);
        const dialog = await screen.findByRole('dialog', { name: 'Add the Cerebras key' });
        fireEvent.change(within(dialog).getByLabelText(/^New key/), { target: { value: 'made-up-value' } });
        fireEvent.click(within(dialog).getByRole('button', { name: 'Save key' }));

        await waitFor(() => expect(within(serviceRow('Cerebras')).getByRole('button', { name: 'Replace key for Cerebras' })).toBeTruthy());
        expect(showSuccess).toHaveBeenCalledWith('Cerebras key added.');
        // The focus stays with the key's button, now Replace key.
        expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Replace key for Cerebras' }));
        expect(within(serviceRow('Cerebras')).getByRole('switch', { name: 'Use Cerebras' })).toBeTruthy();
    });

    it('refuses to submit an empty key', async () => {
        await renderView({ tab: 'Services' });
        fireEvent.click(screen.getByRole('button', { name: 'Replace key for Groq' }));
        const input = await screen.findByLabelText(/^New key/);

        // The field is marked required, so the browser's own constraint
        // validation blocks an empty submission before the handler runs. That is
        // the mechanism; what matters is that nothing is saved and the dialog
        // stays open. The handler keeps its own guard as defence for any caller
        // that submits the form programmatically.
        expect(input.hasAttribute('required')).toBe(true);

        fireEvent.click(screen.getByRole('button', { name: 'Save key' }));

        await waitFor(() => expect(screen.getByLabelText(/^New key/)).toBeTruthy());
        expect(callables.saveAiCredential).not.toHaveBeenCalled();
    });

    it('reports an empty value if the form is submitted programmatically', async () => {
        await renderView({ tab: 'Services' });
        fireEvent.click(screen.getByRole('button', { name: 'Replace key for Groq' }));
        const input = await screen.findByLabelText(/^New key/);

        // Bypasses constraint validation the way a scripted submit would, which
        // is the path the handler's own guard exists for.
        fireEvent.submit(input.form);

        await waitFor(() => expect(screen.getByText('Paste the key.')).toBeTruthy());
        expect(callables.saveAiCredential).not.toHaveBeenCalled();
    });

    it('keeps the dialog open and shows why when the server refuses the key', async () => {
        callables.saveAiCredential = vi.fn(async () => {
            throw Object.assign(new Error('That value is too long to be a key.'), { code: 'functions/invalid-argument' });
        });
        await renderView({ tab: 'Services' });
        fireEvent.click(screen.getByRole('button', { name: 'Replace key for Groq' }));
        fireEvent.change(await screen.findByLabelText(/^New key/), { target: { value: 'x' } });
        fireEvent.click(screen.getByRole('button', { name: 'Save key' }));

        await waitFor(() => expect(screen.getByText('That value is too long to be a key.')).toBeTruthy());
        expect(screen.getByRole('dialog', { name: 'Replace the Groq key' })).toBeTruthy();
        expect(showSuccess).not.toHaveBeenCalled();
    });

    it('stays open and quiet, with the key still in it, when the password prompt is dismissed', async () => {
        stubCallables({ saveAiCredential: staleOnce({ saved: true }) });
        await renderView({ tab: 'Services' });
        fireEvent.click(screen.getByRole('button', { name: 'Replace key for Groq' }));
        fireEvent.change(await screen.findByLabelText(/^New key/), { target: { value: 'new-value' } });
        fireEvent.click(screen.getByRole('button', { name: 'Save key' }));

        const prompt = (await screen.findByLabelText(/password/i)).closest('[role="dialog"]');
        fireEvent.click(within(prompt).getByRole('button', { name: /cancel/i }));

        await waitFor(() => expect(screen.queryByLabelText(/password/i)).toBeNull());
        const dialog = screen.getByRole('dialog', { name: 'Replace the Groq key' });
        // As everywhere else, a dismissed prompt means nothing happened: no message.
        expect(within(dialog).queryByText(/cancelled/i)).toBeNull();
        expect(within(dialog).getByLabelText(/^New key/).value).toBe('new-value');
        expect(callables.saveAiCredential).toHaveBeenCalledTimes(1);
        expect(showError).not.toHaveBeenCalled();
        expect(showSuccess).not.toHaveBeenCalled();
    });
});

describe('the More menu', () => {
    it('is a menu button, and holds Settings only for a service that has settings', async () => {
        await renderView({ tab: 'Services' });

        const trigger = screen.getByRole('button', { name: 'More actions for Groq' });
        expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
        expect(trigger.getAttribute('aria-expanded')).toBe('false');

        const groq = openMoreMenu('Groq');
        expect(trigger.getAttribute('aria-expanded')).toBe('true');
        expect(trigger.getAttribute('aria-controls')).toBe(groq.id);
        expect(within(groq).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Delete key']);
        fireEvent.keyDown(document.activeElement, { key: 'Escape' });

        const cloudflare = openMoreMenu('Cloudflare Workers AI');
        expect(within(cloudflare).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Settings', 'Delete key']);
    });

    it('is offered only to a service with a key', async () => {
        await renderView({ tab: 'Services' });
        expect(screen.queryByRole('button', { name: 'More actions for Cerebras' })).toBeNull();
    });

    it('opens from the keyboard on its first item and moves with the arrows, Home and End', async () => {
        await renderView({ tab: 'Services' });
        const trigger = screen.getByRole('button', { name: 'More actions for Cloudflare Workers AI' });
        trigger.focus();

        fireEvent.keyDown(trigger, { key: 'ArrowDown' });
        const menu = screen.getByRole('menu', { name: 'More actions for Cloudflare Workers AI' });
        const [settings, remove] = within(menu).getAllByRole('menuitem');
        expect(document.activeElement).toBe(settings);
        // One tab stop for the whole menu: the arrows move inside it.
        expect(settings.getAttribute('tabindex')).toBe('-1');

        fireEvent.keyDown(document.activeElement, { key: 'ArrowDown' });
        expect(document.activeElement).toBe(remove);
        fireEvent.keyDown(document.activeElement, { key: 'ArrowDown' });
        expect(document.activeElement).toBe(settings);
        fireEvent.keyDown(document.activeElement, { key: 'ArrowUp' });
        expect(document.activeElement).toBe(remove);
        fireEvent.keyDown(document.activeElement, { key: 'Home' });
        expect(document.activeElement).toBe(settings);
        fireEvent.keyDown(document.activeElement, { key: 'End' });
        expect(document.activeElement).toBe(remove);
    });

    it('opens on its last item with ArrowUp', async () => {
        await renderView({ tab: 'Services' });
        const trigger = screen.getByRole('button', { name: 'More actions for Cloudflare Workers AI' });
        trigger.focus();

        fireEvent.keyDown(trigger, { key: 'ArrowUp' });

        expect(document.activeElement.textContent).toBe('Delete key');
    });

    it('closes on Escape and on Tab, and gives the focus back to its trigger', async () => {
        await renderView({ tab: 'Services' });
        const trigger = screen.getByRole('button', { name: 'More actions for Groq' });

        openMoreMenu('Groq');
        fireEvent.keyDown(document.activeElement, { key: 'Escape' });
        expect(screen.queryByRole('menu')).toBeNull();
        expect(document.activeElement).toBe(trigger);
        expect(trigger.getAttribute('aria-expanded')).toBe('false');

        openMoreMenu('Groq');
        fireEvent.keyDown(document.activeElement, { key: 'Tab' });
        expect(screen.queryByRole('menu')).toBeNull();
        expect(document.activeElement).toBe(trigger);
    });

    it('closes on a press outside it', async () => {
        await renderView({ tab: 'Services' });

        openMoreMenu('Groq');
        fireEvent.mouseDown(document.body);

        await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    });
});

describe('deleting a key', () => {
    it('needs the service\'s name typed back, which the server checks too', async () => {
        await renderView({ tab: 'Services' });
        const menu = openMoreMenu('Groq');
        fireEvent.click(within(menu).getByRole('menuitem', { name: 'Delete key' }));

        const dialog = await screen.findByRole('dialog', { name: 'Delete the Groq key?' });
        expect(within(dialog).getByText(/jobs skip Groq until a new key is added/)).toBeTruthy();
        // Nothing typed yet: the confirm control says what is still needed.
        expect(within(dialog).getByRole('button', { name: 'Type the service name to continue' })).toBeTruthy();

        // A near-miss is still refused.
        fireEvent.change(within(dialog).getByLabelText(/Type "Groq" to confirm/), { target: { value: 'groq' } });
        expect(within(dialog).getByRole('button', { name: 'Type the service name to continue' })).toBeTruthy();
        expect(callables.deleteAiCredential).not.toHaveBeenCalled();

        fireEvent.change(within(dialog).getByLabelText(/Type "Groq" to confirm/), { target: { value: 'Groq' } });
        fireEvent.click(within(dialog).getByRole('button', { name: 'Delete key' }));

        await waitFor(() => expect(callables.deleteAiCredential).toHaveBeenCalledWith({
            providerId: 'groq', field: 'apiKey', confirmation: 'Groq',
        }));
        await waitFor(() => expect(showSuccess).toHaveBeenCalledWith('Groq key deleted.'));
    });

    it('gives the focus back to More when the question is put away', async () => {
        await renderView({ tab: 'Services' });
        const trigger = screen.getByRole('button', { name: 'More actions for Groq' });
        trigger.focus();
        fireEvent.keyDown(trigger, { key: 'ArrowDown' });
        fireEvent.click(document.activeElement);

        const dialog = await screen.findByRole('dialog', { name: 'Delete the Groq key?' });
        // The safe choice is under the finger.
        expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Keep key' }));
        fireEvent.click(within(dialog).getByRole('button', { name: 'Keep key' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(document.activeElement).toBe(trigger);
        expect(callables.deleteAiCredential).not.toHaveBeenCalled();
    });

    it('moves the focus to the service\'s Add key once its key and its More are gone', async () => {
        const list = liveList(PROVIDERS);
        callables.deleteAiCredential = vi.fn(async () => {
            list.rows = list.rows.map((row) => (row.id === 'groq' ? withKey(row, false) : row));
            return { data: { deleted: true } };
        });
        await renderView({ tab: 'Services' });

        fireEvent.click(within(openMoreMenu('Groq')).getByRole('menuitem', { name: 'Delete key' }));
        const dialog = await screen.findByRole('dialog', { name: 'Delete the Groq key?' });
        fireEvent.change(within(dialog).getByLabelText(/Type "Groq" to confirm/), { target: { value: 'Groq' } });
        fireEvent.click(within(dialog).getByRole('button', { name: 'Delete key' }));

        await waitFor(() => expect(screen.queryByRole('button', { name: 'More actions for Groq' })).toBeNull());
        expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add key for Groq' }));
        expect(within(serviceRow('Groq')).getByText('Not set up')).toBeTruthy();
    });

    it('shows the server\'s refusal in the question and keeps it open', async () => {
        callables.deleteAiCredential = vi.fn(async () => {
            throw Object.assign(new Error('nope'), { code: 'functions/internal' });
        });
        await renderView({ tab: 'Services' });
        fireEvent.click(within(openMoreMenu('Groq')).getByRole('menuitem', { name: 'Delete key' }));
        const dialog = await screen.findByRole('dialog', { name: 'Delete the Groq key?' });
        fireEvent.change(within(dialog).getByLabelText(/Type "Groq" to confirm/), { target: { value: 'Groq' } });
        fireEvent.click(within(dialog).getByRole('button', { name: 'Delete key' }));

        await waitFor(() => expect(within(dialog).getByText('That key could not be deleted.')).toBeTruthy());
        expect(showSuccess).not.toHaveBeenCalled();
    });
});

describe('the Use switch', () => {
    it('turns a service off through the enable callable, and says so', async () => {
        await renderView({ tab: 'Services' });
        const use = screen.getByRole('switch', { name: 'Use Groq' });
        expect(use.getAttribute('aria-checked')).toBe('true');

        fireEvent.click(use);

        await waitFor(() => expect(callables.setAiProviderEnabled).toHaveBeenCalledWith({ providerId: 'groq', enabled: false }));
        await waitFor(() => expect(showSuccess).toHaveBeenCalledWith('Groq turned off.'));
        await waitFor(() => expect(callables.listAiProviders).toHaveBeenCalledTimes(2));
    });

    it('turns a service that is off back on', async () => {
        await renderView({ tab: 'Services' });

        fireEvent.click(screen.getByRole('switch', { name: 'Use SambaNova' }));

        await waitFor(() => expect(callables.setAiProviderEnabled).toHaveBeenCalledWith({ providerId: 'sambanova', enabled: true }));
        await waitFor(() => expect(showSuccess).toHaveBeenCalledWith('SambaNova turned on.'));
    });

    it('moves at once, keeps the focus, and goes back when the change is refused', async () => {
        let refuse;
        callables.setAiProviderEnabled = vi.fn(() => new Promise((_, reject) => {
            refuse = () => reject(Object.assign(new Error('nope'), { code: 'functions/internal' }));
        }));
        await renderView({ tab: 'Services' });
        const use = screen.getByRole('switch', { name: 'Use Groq' });
        use.focus();

        fireEvent.click(use);
        await waitFor(() => expect(use.getAttribute('aria-checked')).toBe('false'));
        expect(document.activeElement).toBe(use);
        // A second press while the first is saved changes nothing.
        fireEvent.click(use);
        expect(callables.setAiProviderEnabled).toHaveBeenCalledTimes(1);

        await act(async () => { refuse(); });
        await waitFor(() => expect(use.getAttribute('aria-checked')).toBe('true'));
        expect(showError).toHaveBeenCalledWith('That service could not be turned on or off.');
        expect(showSuccess).not.toHaveBeenCalled();
    });

    it('is not offered to a service without a key', async () => {
        await renderView({ tab: 'Services' });
        expect(within(serviceRow('Cerebras')).queryByRole('switch')).toBeNull();
    });
});

describe('a service\'s settings', () => {
    it('opens from the More menu with the service\'s own fields, and saves only what changed', async () => {
        await renderView({ tab: 'Services' });
        const trigger = screen.getByRole('button', { name: 'More actions for Cloudflare Workers AI' });
        fireEvent.click(trigger);
        fireEvent.click(screen.getByRole('menuitem', { name: 'Settings' }));

        const dialog = await screen.findByRole('dialog', { name: 'Cloudflare Workers AI settings' });
        const accountId = within(dialog).getByLabelText('Account ID');
        expect(accountId.value).toBe('a'.repeat(32));
        expect(document.activeElement).toBe(accountId);
        // Nothing changed yet, so nothing to save.
        expect(within(dialog).getByRole('button', { name: 'Save settings' }).disabled).toBe(true);

        fireEvent.change(accountId, { target: { value: 'b'.repeat(32) } });
        fireEvent.click(within(dialog).getByRole('button', { name: 'Save settings' }));

        await waitFor(() => expect(showSuccess).toHaveBeenCalledWith('Cloudflare Workers AI settings saved.'));
        expect(callables.updateAiProviderConfig).toHaveBeenCalledWith({
            providerId: 'cloudflare',
            settings: { accountId: 'b'.repeat(32) },
        });
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        // Back where the person started.
        expect(document.activeElement).toBe(trigger);
    });

    it('shows the server\'s refusal in the dialog, whole, and keeps it open', async () => {
        callables.updateAiProviderConfig = vi.fn(async () => {
            throw Object.assign(new Error('Account ID is not in the expected format.'), { code: 'functions/invalid-argument' });
        });
        await renderView({ tab: 'Services' });
        fireEvent.click(within(openMoreMenu('Cloudflare Workers AI')).getByRole('menuitem', { name: 'Settings' }));
        const dialog = await screen.findByRole('dialog', { name: 'Cloudflare Workers AI settings' });

        fireEvent.change(within(dialog).getByLabelText('Account ID'), { target: { value: 'not-an-id' } });
        fireEvent.click(within(dialog).getByRole('button', { name: 'Save settings' }));

        await waitFor(() => expect(within(dialog).getByText('Account ID is not in the expected format.')).toBeTruthy());
        expect(screen.getByRole('dialog', { name: 'Cloudflare Workers AI settings' })).toBeTruthy();
        expect(showSuccess).not.toHaveBeenCalled();
    });

    it('changes nothing when it is put away', async () => {
        await renderView({ tab: 'Services' });
        fireEvent.click(within(openMoreMenu('Cloudflare Workers AI')).getByRole('menuitem', { name: 'Settings' }));
        const dialog = await screen.findByRole('dialog', { name: 'Cloudflare Workers AI settings' });

        fireEvent.change(within(dialog).getByLabelText('Account ID'), { target: { value: 'b'.repeat(32) } });
        fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(callables.updateAiProviderConfig).not.toHaveBeenCalled();
    });
});

describe('re-authentication', () => {
    const staleReveal = () => {
        let called = false;
        return vi.fn(async (payload) => {
            if (!called) {
                called = true;
                const error = new Error('failed: REAUTH_REQUIRED');
                error.code = 'functions/failed-precondition';
                throw error;
            }
            return { data: { providerId: payload.providerId, field: payload.field, value: REAL_SECRET } };
        });
    };

    it('prompts for the password and retries the Show once', async () => {
        stubCallables({ revealAiCredential: staleReveal() });
        reauthenticateWithCredential.mockResolvedValue({});
        await renderView({ tab: 'Services' });

        fireEvent.click(revealButton('Groq'));

        const password = await screen.findByLabelText(/password/i);
        fireEvent.change(password, { target: { value: 'correct-horse' } });
        // Scoped to the dialog. A page-wide match picks up any button whose
        // label happens to contain "verify", which is a property of the rest of
        // the page rather than of the re-authentication flow being asserted.
        const dialog = screen.getByRole('dialog');
        fireEvent.click(within(dialog).getByRole('button', { name: /confirm|continue|verify/i }));

        await waitFor(() => expect(screen.getByText(REAL_SECRET)).toBeTruthy());
        expect(callables.revealAiCredential).toHaveBeenCalledTimes(2);
    });

    it('shows nothing when the prompt is dismissed', async () => {
        stubCallables({ revealAiCredential: staleReveal() });
        await renderView({ tab: 'Services' });

        fireEvent.click(revealButton('Groq'));
        await screen.findByLabelText(/password/i);

        fireEvent.click(screen.getByRole('button', { name: /cancel/i }));

        await waitFor(() => expect(screen.queryByLabelText(/password/i)).toBeNull());
        expect(screen.queryByText(REAL_SECRET)).toBeNull();
        // A dismissed prompt means nothing happened, so nothing is announced.
        expect(showSuccess).not.toHaveBeenCalled();
        expect(showError).not.toHaveBeenCalled();
    });

    it('does not report a switch whose prompt was dismissed, and puts it back', async () => {
        stubCallables({ setAiProviderEnabled: staleOnce({ enabled: false }) });
        await renderView({ tab: 'Services' });
        const use = screen.getByRole('switch', { name: 'Use Groq' });

        fireEvent.click(use);
        await screen.findByLabelText(/password/i);
        fireEvent.click(screen.getByRole('button', { name: /cancel/i }));

        await waitFor(() => expect(screen.queryByLabelText(/password/i)).toBeNull());
        await waitFor(() => expect(use.getAttribute('aria-checked')).toBe('true'));
        expect(showSuccess).not.toHaveBeenCalled();
        expect(showError).not.toHaveBeenCalled();
    });

    it('saves settings once the password is given, and says nothing when it is not', async () => {
        stubCallables({ updateAiProviderConfig: staleOnce({ settings: {} }) });
        await renderView({ tab: 'Services' });
        fireEvent.click(within(openMoreMenu('Cloudflare Workers AI')).getByRole('menuitem', { name: 'Settings' }));
        const settings = await screen.findByRole('dialog', { name: 'Cloudflare Workers AI settings' });
        fireEvent.change(within(settings).getByLabelText('Account ID'), { target: { value: 'b'.repeat(32) } });

        fireEvent.click(within(settings).getByRole('button', { name: 'Save settings' }));
        await screen.findByLabelText(/password/i);
        fireEvent.click(within(screen.getByRole('dialog', { name: /Confirm it is you/ })).getByRole('button', { name: /cancel/i }));

        // Dismissed: the settings stay open, with no error and no success.
        await waitFor(() => expect(screen.queryByLabelText(/password/i)).toBeNull());
        expect(screen.getByRole('dialog', { name: 'Cloudflare Workers AI settings' })).toBeTruthy();
        expect(within(settings).queryByRole('alert')).toBeNull();
        expect(showSuccess).not.toHaveBeenCalled();

        reauthenticateWithCredential.mockResolvedValue({});
        callables.updateAiProviderConfig = staleOnce({ settings: {} });
        fireEvent.click(within(settings).getByRole('button', { name: 'Save settings' }));
        fireEvent.change(await screen.findByLabelText(/password/i), { target: { value: 'correct-horse' } });
        fireEvent.click(within(screen.getByRole('dialog', { name: /Confirm it is you/ })).getByRole('button', { name: /confirm|continue|verify/i }));

        await waitFor(() => expect(showSuccess).toHaveBeenCalledWith('Cloudflare Workers AI settings saved.'));
        expect(callables.updateAiProviderConfig).toHaveBeenCalledTimes(2);
    });
});
