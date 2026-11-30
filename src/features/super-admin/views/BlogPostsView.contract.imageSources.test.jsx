/**
 * The image sources card: where each article's picture comes from, and the
 * keys of Pexels, Unsplash and Openverse. It moved here from AI Integrations
 * with the same callables, the same masked keys (never revealed), the same
 * Add / Replace dialog, a typed-name delete in its own words, and the same
 * recent-sign-in guard.
 *
 * Part of the BlogPostsView contract suite. The fixtures, callable stubs and
 * spies live in `BlogPostsView.contract.support.jsx`. Each `vi.mock` below has
 * to stay in this file, because vitest hoists it per file and cannot register
 * one from a helper.
 */

import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('firebase/functions', async () => (await import('./BlogPostsView.contract.support')).firebaseFunctionsMock());
vi.mock('@lib/firebase', async () => (await import('./BlogPostsView.contract.support')).libFirebaseMock());
vi.mock('firebase/auth', async () => (await import('./BlogPostsView.contract.support')).firebaseAuthMock());
vi.mock('@shared/components/feedback', async () => (await import('./BlogPostsView.contract.support')).feedbackMock());

import { BlogPostsView } from './BlogPostsView';
import {
    callables,
    showSuccess,
    reauthenticateWithCredential,
    POSTS,
    IMAGE_SOURCES,
    IMAGE_SOURCES_WITH_KEY,
    stubCallables,
    renderView,
    resetHarness,
} from './BlogPostsView.contract.support';

beforeEach(() => {
    resetHarness();
});

afterEach(() => {
    vi.useRealTimers();
});

const card = () => screen.getByRole('region', { name: 'Image sources' });

/** The page, once the card's rows have arrived; `overrides` replace other callables. */
async function renderWithSources(providers = IMAGE_SOURCES, overrides = {}) {
    stubCallables({ listMediaProviders: vi.fn(async () => ({ data: { providers } })), ...overrides });
    await renderView();
    await waitFor(() => expect(within(card()).getByRole('heading', { level: 4, name: 'Pexels' })).toBeTruthy());
}

/** A callable whose first call finds the sign-in too old, as the server says it. */
function staleOnce(data) {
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
}

/** Answers each call with the next list, the last one from then on. */
function listsInTurn(...lists) {
    let call = 0;
    return vi.fn(async () => {
        const providers = lists[Math.min(call, lists.length - 1)];
        call += 1;
        return { data: { providers } };
    });
}

describe('the image sources card', () => {
    it('sits on Blog Posts, after the articles, listing the sources in the order articles try them', async () => {
        await renderWithSources();

        expect(screen.getByRole('heading', { level: 3, name: 'Image sources' })).toBeTruthy();
        const names = within(card()).getAllByRole('heading', { level: 4 }).map((heading) => heading.textContent);
        expect(names).toEqual(['Pexels', 'Unsplash', 'Openverse']);
        expect(within(card()).getByText('Priority 1')).toBeTruthy();
        expect(within(card()).getByText('Priority 3')).toBeTruthy();
        // After the article list in the page's order.
        const table = screen.getByRole('table', { name: 'Published blog posts' });
        expect(table.compareDocumentPosition(card()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('says in words whether each source can be used', async () => {
        await renderWithSources();

        expect(within(card()).getAllByText('Not configured')).toHaveLength(2);
        // Openverse answers without a key, so the server reports it available.
        expect(within(card()).getAllByText('Available')).toHaveLength(1);
    });

    it('says which sources need a key and whose pictures may be hosted', async () => {
        await renderWithSources();

        expect(within(card()).getAllByText(/Requires an API credential\./)).toHaveLength(2);
        expect(within(card()).getByText(/Works without a credential; a token raises the rate limit\./)).toBeTruthy();
        expect(within(card()).getByText(/Images may be hosted by SafeHaul\./)).toBeTruthy();
        expect(within(card()).getAllByText(/must be hotlinked, per the provider terms/)).toHaveLength(2);
    });

    it('explains the approved illustration an article gets when no source has a picture', async () => {
        await renderWithSources();
        expect(within(card()).getByText(
            /When no source has a usable\s+picture, the article uses an approved SafeHaul illustration rather than an\s+unlicensed image\./,
        )).toBeTruthy();
    });

    it('masks a stored key and offers no way to reveal it', async () => {
        await renderWithSources(IMAGE_SOURCES_WITH_KEY);

        expect(within(card()).getAllByText('********')).toHaveLength(2);
        expect(within(card()).getByText('none')).toBeTruthy();
        // The server has no reveal for these keys, and the card offers none.
        expect(within(card()).queryByRole('button', { name: /reveal/i })).toBeNull();
    });

    it('names every key control after its source and key', async () => {
        await renderWithSources(IMAGE_SOURCES_WITH_KEY);

        const names = within(card()).getAllByRole('button').map((button) => button.textContent || button.getAttribute('aria-label'));
        expect(names).toEqual([
            'Replace Pexels API key',
            'Delete Pexels API key',
            'Add Unsplash Access key',
            'Replace Openverse Access token (optional)',
            'Delete Openverse Access token (optional)',
        ]);
    });

    it('loads its list once when the page opens, and never again on its own', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        await renderWithSources();

        await act(async () => { vi.advanceTimersByTime(10 * 60 * 1000); });

        expect(callables.listMediaProviders).toHaveBeenCalledTimes(1);
    });
});

describe('adding and replacing a key', () => {
    it('adds a key in the dialog that never shows the current value', async () => {
        await renderWithSources();

        fireEvent.click(within(card()).getByRole('button', { name: 'Add Pexels API key' }));
        const input = await screen.findByLabelText(/New api key/i);
        expect(input.value).toBe('');
        expect(input.type).toBe('password');

        fireEvent.change(input, { target: { value: 'pexels-made-up-value' } });
        fireEvent.click(screen.getByRole('button', { name: 'Add credential' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(callables.saveMediaCredential).toHaveBeenCalledWith({
            providerId: 'pexels', field: 'apiKey', value: 'pexels-made-up-value',
        });
        expect(showSuccess).toHaveBeenCalledWith('Pexels api key added.');
        // Reloaded once, after the change, so the row shows the stored key.
        expect(callables.listMediaProviders).toHaveBeenCalledTimes(2);
    });

    it('replaces a stored key', async () => {
        await renderWithSources(IMAGE_SOURCES_WITH_KEY);

        fireEvent.click(within(card()).getByRole('button', { name: 'Replace Pexels API key' }));
        fireEvent.change(await screen.findByLabelText(/New api key/i), { target: { value: 'replacement' } });
        fireEvent.click(screen.getByRole('button', { name: 'Replace credential' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(showSuccess).toHaveBeenCalledWith('Pexels api key replaced.');
        expect(callables.saveMediaCredential).toHaveBeenCalledWith({
            providerId: 'pexels', field: 'apiKey', value: 'replacement',
        });
    });

    it('keeps the dialog open and says why when the server refuses the key', async () => {
        await renderWithSources(IMAGE_SOURCES, {
            saveMediaCredential: vi.fn(async () => {
                throw Object.assign(new Error('That value is too long to be a credential.'), {
                    code: 'functions/invalid-argument',
                });
            }),
        });

        fireEvent.click(within(card()).getByRole('button', { name: 'Add Unsplash Access key' }));
        fireEvent.change(await screen.findByLabelText(/New access key/i), { target: { value: 'x' } });
        fireEvent.click(screen.getByRole('button', { name: 'Add credential' }));

        await waitFor(() => expect(screen.getByText('That value is too long to be a credential.')).toBeTruthy());
        expect(screen.getByRole('dialog')).toBeTruthy();
        expect(showSuccess).not.toHaveBeenCalled();
    });

    it('asks for the password when the sign-in is too old, then saves once more', async () => {
        reauthenticateWithCredential.mockResolvedValue({});
        await renderWithSources(IMAGE_SOURCES, { saveMediaCredential: staleOnce({ saved: true }) });

        fireEvent.click(within(card()).getByRole('button', { name: 'Add Pexels API key' }));
        fireEvent.change(await screen.findByLabelText(/New api key/i), { target: { value: 'pexels-made-up-value' } });
        fireEvent.click(screen.getByRole('button', { name: 'Add credential' }));

        const prompt = await screen.findByRole('dialog', { name: /Confirm it is you/ });
        fireEvent.change(within(prompt).getByLabelText(/password/i), { target: { value: 'correct-horse' } });
        fireEvent.click(within(prompt).getByRole('button', { name: 'Continue' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(showSuccess).toHaveBeenCalledWith('Pexels api key added.');
        expect(callables.saveMediaCredential).toHaveBeenCalledTimes(2);
    });
});

describe('deleting a key', () => {
    it('never lets an older list answer bring back a key that was just deleted', async () => {
        // The save's reload answers last, with the rows from before the delete.
        let call = 0;
        let releaseSaveReload;
        const saveReload = new Promise((resolve) => { releaseSaveReload = resolve; });
        stubCallables({
            listMediaProviders: vi.fn(async () => {
                call += 1;
                if (call === 2) {
                    await saveReload;
                    return { data: { providers: IMAGE_SOURCES_WITH_KEY } };
                }
                return { data: { providers: call === 1 ? IMAGE_SOURCES_WITH_KEY : IMAGE_SOURCES } };
            }),
        });
        await renderView();
        await waitFor(() => expect(within(card()).getByRole('button', { name: 'Replace Pexels API key' })).toBeTruthy());

        fireEvent.click(within(card()).getByRole('button', { name: 'Replace Pexels API key' }));
        fireEvent.change(await screen.findByLabelText(/New api key/i), { target: { value: 'replacement' } });
        fireEvent.click(screen.getByRole('button', { name: 'Replace credential' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

        fireEvent.click(within(card()).getByRole('button', { name: 'Delete Pexels API key' }));
        const dialog = await screen.findByRole('dialog');
        fireEvent.change(within(dialog).getByLabelText(/Type "Pexels" to confirm/), { target: { value: 'Pexels' } });
        fireEvent.click(within(dialog).getByRole('button', { name: 'Delete key' }));
        await waitFor(() => expect(within(card()).getByRole('button', { name: 'Add Pexels API key' })).toBeTruthy());

        await act(async () => { releaseSaveReload(); });

        expect(within(card()).getByRole('button', { name: 'Add Pexels API key' })).toBeTruthy();
        expect(within(card()).queryByRole('button', { name: 'Replace Pexels API key' })).toBeNull();
    });

    it('needs the source name typed back, and sends no name the server does not take', async () => {
        await renderWithSources(IMAGE_SOURCES_WITH_KEY);

        fireEvent.click(within(card()).getByRole('button', { name: 'Delete Pexels API key' }));
        const dialog = await screen.findByRole('dialog');
        expect(within(dialog).getByRole('button', { name: 'Type the source name to continue' })).toBeTruthy();

        // A near-miss is still refused, pressed or not. (The press settles before
        // the next one: the dialog's double-activation guard holds until then.)
        fireEvent.change(within(dialog).getByLabelText(/Type "Pexels" to confirm/), { target: { value: 'pexels' } });
        await act(async () => {
            fireEvent.click(within(dialog).getByRole('button', { name: 'Type the source name to continue' }));
        });
        expect(callables.deleteMediaCredential).not.toHaveBeenCalled();

        fireEvent.change(within(dialog).getByLabelText(/Type "Pexels" to confirm/), { target: { value: 'Pexels' } });
        fireEvent.click(within(dialog).getByRole('button', { name: 'Delete key' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(callables.deleteMediaCredential).toHaveBeenCalledWith({
            providerId: 'pexels', field: 'apiKey',
        });
    });

    it('speaks of pictures, not of AI, and claims no server check that does not exist', async () => {
        await renderWithSources(IMAGE_SOURCES_WITH_KEY);

        fireEvent.click(within(card()).getByRole('button', { name: 'Delete Pexels API key' }));
        const dialog = await screen.findByRole('dialog', { name: 'Delete the Pexels key?' });

        expect(within(dialog).getByText(/new articles stop taking pictures from Pexels/)).toBeTruthy();
        expect(within(dialog).getByText(/or use an approved SafeHaul illustration/)).toBeTruthy();
        expect(within(dialog).getByText(/Articles already published keep their pictures/)).toBeTruthy();
        expect(dialog.textContent).not.toMatch(/router|\bAI\b|provider|server checks/i);
        expect(within(dialog).getByRole('button', { name: 'Keep key' })).toBeTruthy();
    });

    it('says Openverse keeps working without its optional token', async () => {
        await renderWithSources(IMAGE_SOURCES_WITH_KEY);

        fireEvent.click(within(card()).getByRole('button', { name: 'Delete Openverse Access token (optional)' }));
        const dialog = await screen.findByRole('dialog', { name: 'Delete the Openverse key?' });

        expect(within(dialog).getByText(/Openverse keeps working\s+without it, with a lower limit on requests/)).toBeTruthy();
        expect(within(dialog).queryByText(/stop taking pictures/)).toBeNull();
    });

    it('reloads the list, says so, and puts focus on the key\'s Add button', async () => {
        await renderWithSources(IMAGE_SOURCES_WITH_KEY, {
            listMediaProviders: listsInTurn(IMAGE_SOURCES_WITH_KEY, IMAGE_SOURCES),
        });

        fireEvent.click(within(card()).getByRole('button', { name: 'Delete Pexels API key' }));
        const dialog = await screen.findByRole('dialog');
        fireEvent.change(within(dialog).getByLabelText(/Type "Pexels" to confirm/), { target: { value: 'Pexels' } });
        fireEvent.click(within(dialog).getByRole('button', { name: 'Delete key' }));

        // The Delete that opened the dialog is gone with the key.
        await waitFor(() => expect(
            document.activeElement,
        ).toBe(within(card()).getByRole('button', { name: 'Add Pexels API key' })));
        expect(within(card()).queryByRole('button', { name: 'Delete Pexels API key' })).toBeNull();
        expect(showSuccess).toHaveBeenCalledWith('Pexels api key deleted.');
        expect(callables.listMediaProviders).toHaveBeenCalledTimes(2);
    });

    it('does nothing when the question is answered Keep key', async () => {
        await renderWithSources(IMAGE_SOURCES_WITH_KEY);

        fireEvent.click(within(card()).getByRole('button', { name: 'Delete Pexels API key' }));
        const dialog = await screen.findByRole('dialog');
        fireEvent.click(within(dialog).getByRole('button', { name: 'Keep key' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(callables.deleteMediaCredential).not.toHaveBeenCalled();
    });

    it('reports a refusal inside the dialog and keeps it open', async () => {
        await renderWithSources(IMAGE_SOURCES_WITH_KEY, {
            deleteMediaCredential: vi.fn(async () => {
                throw Object.assign(new Error('Unknown credential field.'), { code: 'functions/not-found' });
            }),
        });

        fireEvent.click(within(card()).getByRole('button', { name: 'Delete Pexels API key' }));
        const dialog = await screen.findByRole('dialog');
        fireEvent.change(within(dialog).getByLabelText(/Type "Pexels" to confirm/), { target: { value: 'Pexels' } });
        fireEvent.click(within(dialog).getByRole('button', { name: 'Delete key' }));

        await waitFor(() => expect(
            within(dialog).getByText('That image source or key is not recognised.'),
        ).toBeTruthy());
        expect(screen.getByRole('dialog')).toBe(dialog);
        expect(showSuccess).not.toHaveBeenCalled();
    });

    it('deletes nothing and reports nothing when the password prompt is dismissed', async () => {
        await renderWithSources(IMAGE_SOURCES_WITH_KEY, { deleteMediaCredential: staleOnce({ deleted: true }) });

        fireEvent.click(within(card()).getByRole('button', { name: 'Delete Pexels API key' }));
        const dialog = await screen.findByRole('dialog');
        fireEvent.change(within(dialog).getByLabelText(/Type "Pexels" to confirm/), { target: { value: 'Pexels' } });
        fireEvent.click(within(dialog).getByRole('button', { name: 'Delete key' }));

        const prompt = await screen.findByRole('dialog', { name: /Confirm it is you/ });
        fireEvent.click(within(prompt).getByRole('button', { name: 'Cancel' }));

        await waitFor(() => expect(screen.queryByRole('dialog', { name: /Confirm it is you/ })).toBeNull());
        expect(callables.deleteMediaCredential).toHaveBeenCalledTimes(1);
        expect(showSuccess).not.toHaveBeenCalled();
    });
});

describe('when the list cannot be read', () => {
    it('announces the load while it waits', async () => {
        let answer;
        stubCallables({
            listMediaProviders: vi.fn(() => new Promise((resolve) => { answer = resolve; })),
        });
        await renderView();

        expect(within(card()).getByRole('status')).toHaveTextContent('Loading image sources');

        await act(async () => { answer({ data: { providers: IMAGE_SOURCES } }); });
        expect(within(card()).getByRole('heading', { level: 4, name: 'Pexels' })).toBeTruthy();
    });

    it('says so with a retry, and the articles still show', async () => {
        stubCallables({
            listMediaProviders: vi.fn(async () => {
                throw Object.assign(new Error('internal'), { code: 'functions/internal' });
            }),
        });
        render(<BlogPostsView />);

        await waitFor(() => expect(
            within(card()).getByRole('alert'),
        ).toHaveTextContent('The image sources could not be loaded.'));
        expect(screen.getByText(POSTS[0].title)).toBeTruthy();

        callables.listMediaProviders = vi.fn(async () => ({ data: { providers: IMAGE_SOURCES } }));
        fireEvent.click(within(card()).getByRole('button', { name: /Try again/ }));

        await waitFor(() => expect(within(card()).getByRole('heading', { level: 4, name: 'Pexels' })).toBeTruthy());
        expect(within(card()).queryByRole('alert')).toBeNull();
    });

    it('says when the server lists no source, and what articles use then', async () => {
        stubCallables({ listMediaProviders: vi.fn(async () => ({ data: { providers: [] } })) });
        render(<BlogPostsView />);

        await waitFor(() => expect(within(card()).getByRole('status')).toHaveTextContent('No image sources are listed.'));
        expect(within(card()).getByText('Articles use an approved SafeHaul illustration.')).toBeTruthy();
        expect(within(card()).getByRole('button', { name: /Try again/ })).toBeTruthy();
    });

    it('names a missing permission rather than showing no sources', async () => {
        stubCallables({
            listMediaProviders: vi.fn(async () => {
                throw Object.assign(new Error('denied'), { code: 'functions/permission-denied' });
            }),
        });
        render(<BlogPostsView />);

        await waitFor(() => expect(
            within(card()).getByText('Super Admin access is required for this action.'),
        ).toBeTruthy());
        expect(within(card()).queryByRole('heading', { level: 4, name: 'Pexels' })).toBeNull();
    });

    it('keeps the rows on screen when the reload after a change fails', async () => {
        let call = 0;
        await renderWithSources(IMAGE_SOURCES, {
            listMediaProviders: vi.fn(async () => {
                call += 1;
                if (call > 1) throw Object.assign(new Error('internal'), { code: 'functions/internal' });
                return { data: { providers: IMAGE_SOURCES } };
            }),
        });

        fireEvent.click(within(card()).getByRole('button', { name: 'Add Pexels API key' }));
        fireEvent.change(await screen.findByLabelText(/New api key/i), { target: { value: 'pexels-made-up-value' } });
        fireEvent.click(screen.getByRole('button', { name: 'Add credential' }));

        await waitFor(() => expect(
            within(card()).getByText('The image sources could not be loaded.'),
        ).toBeTruthy());
        // What the operator could already read stays, with the failure above it.
        expect(within(card()).getByRole('heading', { level: 4, name: 'Pexels' })).toBeTruthy();
        expect(within(card()).getByRole('button', { name: /Try again/ })).toBeTruthy();
    });
});
