/**
 * Pictures of older articles: the count when the page opens, the warning when
 * only Openverse can be searched, the confirmation, round after round while the
 * page is open with its progress in a live region, Stop (during a round and
 * during a wait), waiting as long as a round says, the summary, a failed round,
 * the re-authentication prompt, and the stop after rounds a failure left empty.
 *
 * Part of the BlogPostsView contract suite. The fixtures, callable stubs and
 * spies live in `BlogPostsView.contract.support.jsx`. Each `vi.mock` below has
 * to stay in this file, because vitest hoists it per file. No `*Once` value is
 * queued here: each server answer comes from the test's own table.
 */

import React from 'react';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('firebase/functions', async () => (await import('./BlogPostsView.contract.support')).firebaseFunctionsMock());
vi.mock('@lib/firebase', async () => (await import('./BlogPostsView.contract.support')).libFirebaseMock());
vi.mock('firebase/auth', async () => (await import('./BlogPostsView.contract.support')).firebaseAuthMock());
vi.mock('@shared/components/feedback', async () => (await import('./BlogPostsView.contract.support')).feedbackMock());

import {
    callables,
    reauthenticateWithCredential,
    OLD_PICTURES_CHECK,
    stubCallables,
    renderView,
    resetHarness,
} from './BlogPostsView.contract.support';

const CHECK = Object.freeze({
    ...OLD_PICTURES_CHECK, done: false, remaining: 4, covers: 2, photos: 2, total: 9,
});

const roundAnswer = (over = {}) => ({
    mode: 'run',
    done: false,
    remaining: 2,
    replaced: { photos: 1, covers: 1, illustrations: 0 },
    illustrationReasons: { noPhotos: 0, noFit: 0 },
    libraries: { pexels: true, unsplash: false },
    limited: [],
    failed: [],
    stopped: 'batch',
    waitSeconds: 0,
    ...over,
});

function deferred() {
    let resolve;
    const promise = new Promise((done) => { resolve = done; });
    return { promise, resolve };
}

function reauthRequired() {
    const error = new Error('failed: REAUTH_REQUIRED');
    error.code = 'functions/failed-precondition';
    return error;
}

/**
 * `replaceArticleImages`: a check answers `checks[n]` (the last from then on),
 * a round `rounds[n]`. A round may be an answer, an `Error` (thrown), or a
 * function returning either, for a test that holds a round open.
 */
function server({ checks = [CHECK], rounds = [] } = {}) {
    let checked = 0;
    let ran = 0;
    return vi.fn(async ({ mode }) => {
        if (mode === 'check') {
            const answer = checks[Math.min(checked, checks.length - 1)];
            checked += 1;
            return { data: answer };
        }
        const step = rounds[Math.min(ran, rounds.length - 1)];
        ran += 1;
        const answer = typeof step === 'function' ? await step() : step;
        if (answer instanceof Error) throw answer;
        return { data: answer };
    });
}

const card = () => screen.getByRole('region', { name: 'Pictures of older articles' });
const runs = () => callables.replaceArticleImages.mock.calls.filter(([data]) => data.mode === 'run').length;
const checks = () => callables.replaceArticleImages.mock.calls.filter(([data]) => data.mode === 'check').length;

/** The page, once the card has its count. */
async function renderCard(replaceArticleImages = server()) {
    stubCallables({ replaceArticleImages });
    await renderView();
    await waitFor(() => expect(within(card()).queryByText('Counting older articles')).toBeNull());
}

/** Replace pictures, then the dialog's own button. */
async function startRun() {
    fireEvent.click(within(card()).getByRole('button', { name: 'Replace pictures' }));
    const dialog = await screen.findByRole('dialog', { name: /^Replace the pictures of/ });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Replace pictures' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
}

beforeEach(() => {
    resetHarness();
});

afterEach(() => {
    vi.useRealTimers();
});

describe('the count', () => {
    it('is read when the page opens, the SafeHaul articles apart, under Image sources', async () => {
        await renderCard();

        expect(within(card()).getByText('4 articles still have a picture chosen the old way.')).toBeTruthy();
        const counts = within(card()).getAllByRole('definition').map((node) => node.textContent);
        expect(counts).toEqual(['2', '2']);
        expect(within(card()).getByText('About SafeHaul: the drawing of their screen')).toBeTruthy();
        expect(within(card()).getByRole('button', { name: 'Replace pictures' })).toBeTruthy();
        expect(callables.replaceArticleImages).toHaveBeenCalledWith({ mode: 'check' });
        expect(within(card()).queryByText(/only Openverse/)).toBeNull();
        const sources = screen.getByRole('region', { name: 'Image sources' });
        expect(sources.compareDocumentPosition(card()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('warns when no Pexels or Unsplash key is set, as only Openverse will be searched', async () => {
        await renderCard(server({ checks: [{ ...CHECK, libraries: { pexels: false, unsplash: false } }] }));
        expect(within(card()).getByText(/No Pexels or Unsplash key is set, so only Openverse will be searched/)).toBeTruthy();
    });

    it('does not warn when only SafeHaul articles are left, which need no photo', async () => {
        await renderCard(server({ checks: [{ ...CHECK, photos: 0, covers: 4, libraries: { pexels: false, unsplash: false } }] }));
        expect(within(card()).queryByText(/only Openverse/)).toBeNull();
    });

    it('offers nothing to replace when every picture was chosen the new way', async () => {
        await renderCard(server({ checks: [OLD_PICTURES_CHECK] }));
        expect(within(card()).getByText('Every article’s picture was chosen the new way.')).toBeTruthy();
        expect(within(card()).queryByRole('button', { name: 'Replace pictures' })).toBeNull();
    });

    it('says when the count cannot be read, and reads it again', async () => {
        let calls = 0;
        await renderCard(vi.fn(async () => {
            calls += 1;
            if (calls === 1) throw Object.assign(new Error('x'), { code: 'functions/internal' });
            return { data: CHECK };
        }));

        expect(within(card()).getByRole('alert')).toHaveTextContent('Check again to see what is left.');
        fireEvent.click(within(card()).getByRole('button', { name: /Check again/ }));
        await waitFor(() => expect(within(card()).getByText('4 articles still have a picture chosen the old way.')).toBeTruthy());
    });

    it('is read again when an image-source key is added', async () => {
        await renderCard(server({ checks: [CHECK, { ...CHECK, remaining: 5, photos: 3 }] }));
        expect(checks()).toBe(1);

        fireEvent.click(screen.getByRole('button', { name: 'Add Pexels API key' }));
        fireEvent.change(await screen.findByLabelText(/^New key/), { target: { value: 'made-up' } });
        fireEvent.click(screen.getByRole('button', { name: 'Save key' }));

        // The second answer differs, so its text on the card proves it was read.
        await waitFor(() => expect(within(card()).getByText('5 articles still have a picture chosen the old way.')).toBeTruthy());
        expect(checks()).toBe(2);
    });
});

describe('replacing the pictures', () => {
    it('asks first, says what it means, and Not now changes nothing', async () => {
        await renderCard(server({ checks: [{ ...CHECK, libraries: { pexels: false, unsplash: false } }] }));

        fireEvent.click(within(card()).getByRole('button', { name: 'Replace pictures' }));
        const dialog = await screen.findByRole('dialog', { name: 'Replace the pictures of 4 articles?' });
        expect(dialog).toHaveTextContent('no review');
        expect(dialog).toHaveTextContent('an hour or more');
        expect(dialog).toHaveTextContent('may ask for your password again');
        expect(dialog).toHaveTextContent('only Openverse will be searched');

        fireEvent.click(within(dialog).getByRole('button', { name: 'Not now' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(runs()).toBe(0);
    });

    it('goes round after round until nothing is left, then sums up and counts again', async () => {
        await renderCard(server({
            checks: [CHECK, OLD_PICTURES_CHECK],
            rounds: [
                roundAnswer(),
                roundAnswer({
                    done: true, remaining: 0, stopped: null,
                    replaced: { photos: 0, covers: 1, illustrations: 1 },
                    illustrationReasons: { noPhotos: 0, noFit: 1 },
                }),
            ],
        }));

        await startRun();

        const summary = await within(card()).findByRole('heading', { level: 4, name: 'All pictures replaced' });
        expect(runs()).toBe(2);
        const status = within(card()).getByRole('status');
        expect(status).toHaveTextContent('4 articles have new pictures: 1 new photo, 2 SafeHaul screens and 1 SafeHaul illustration.');
        expect(status).toHaveTextContent('None of the photos found fitted the article well enough: 1');
        await waitFor(() => expect(within(card()).getByText('Every article’s picture was chosen the new way.')).toBeTruthy());
        expect(checks()).toBe(2);
        // Stop went with the run; the focus it had moved to the summary.
        expect(within(card()).queryByRole('button', { name: 'Stop' })).toBeNull();
        await waitFor(() => expect(summary.closest('[tabindex="-1"]')).toBe(document.activeElement));
    });

    it('shows its progress and each round in a live region, with Stop in place of Replace pictures', async () => {
        const first = deferred();
        const second = deferred();
        await renderCard(server({ rounds: [() => first.promise, () => second.promise] }));

        await startRun();

        const stop = within(card()).getByRole('button', { name: 'Stop' });
        await waitFor(() => expect(stop).toBe(document.activeElement));
        expect(within(card()).queryByRole('button', { name: 'Replace pictures' })).toBeNull();
        expect(within(card()).getByRole('status')).toHaveTextContent('The first round has started.');
        const bar = within(card()).getByRole('progressbar', { name: 'Pictures replaced' });
        expect(bar).toHaveAttribute('aria-valuenow', '0');
        expect(bar).toHaveAttribute('aria-valuemax', '4');

        await act(async () => { first.resolve(roundAnswer({ replaced: { photos: 2, covers: 0, illustrations: 0 } })); });

        await waitFor(() => expect(within(card()).getByRole('status'))
            .toHaveTextContent('Round 1: 2 more articles have new pictures. 2 to go.'));
        expect(within(card()).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '2');
        expect(within(card()).getByText('2 of 4 articles have a new picture.')).toBeTruthy();

        await act(async () => { second.resolve(roundAnswer({ done: true, remaining: 0, stopped: null })); });
        await within(card()).findByRole('heading', { level: 4, name: 'All pictures replaced' });
    });

    it('does not warn of Openverse during a run of SafeHaul articles alone, which search no library', async () => {
        const noKeys = { pexels: false, unsplash: false };
        const covers = (over) => roundAnswer({ replaced: { photos: 0, covers: 2, illustrations: 0 }, libraries: noKeys, ...over });
        const first = deferred();
        const second = deferred();
        await renderCard(server({
            checks: [{ ...CHECK, covers: 4, photos: 0, libraries: noKeys }, OLD_PICTURES_CHECK],
            rounds: [() => first.promise, () => second.promise],
        }));

        await startRun();
        // Four left, every one about SafeHaul: they get their drawn screen.
        expect(within(card()).getByRole('status')).toHaveTextContent('The first round has started.');
        expect(within(card()).queryByText(/only Openverse/)).toBeNull();

        await act(async () => { first.resolve(covers({ remaining: 2 })); });
        await waitFor(() => expect(within(card()).getByRole('status'))
            .toHaveTextContent('Round 1: 2 more articles have new pictures. 2 to go.'));
        expect(within(card()).queryByText(/only Openverse/)).toBeNull();

        await act(async () => { second.resolve(covers({ done: true, remaining: 0, stopped: null })); });
        await within(card()).findByRole('heading', { level: 4, name: 'All pictures replaced' });
    });

    it('names a library that refused, while the rounds go on without it', async () => {
        const second = deferred();
        await renderCard(server({ rounds: [roundAnswer({ limited: ['unsplash'] }), () => second.promise] }));

        await startRun();

        await waitFor(() => expect(within(card())
            .getByText('Unsplash refused more searches for now. The last round went on without it.')).toBeTruthy());
        await act(async () => { second.resolve(roundAnswer({ done: true, remaining: 0, stopped: null })); });
        await within(card()).findByRole('heading', { level: 4, name: 'All pictures replaced' });
    });
});

describe('stopping and waiting', () => {
    it('Stop ends the run after the round in progress', async () => {
        const first = deferred();
        await renderCard(server({ checks: [CHECK, { ...CHECK, remaining: 2 }], rounds: [() => first.promise] }));

        await startRun();
        fireEvent.click(within(card()).getByRole('button', { name: 'Stop' }));

        expect(within(card()).getByRole('status')).toHaveTextContent('Stopping after this round.');
        expect(within(card()).getByRole('button', { name: 'Stop' })).toBeDisabled();

        await act(async () => { first.resolve(roundAnswer()); });

        await within(card()).findByRole('heading', { level: 4, name: 'Stopped' });
        expect(runs()).toBe(1);
        expect(within(card()).getByRole('status')).toHaveTextContent(
            '2 articles have new pictures: 1 new photo and 1 SafeHaul screen. 2 articles still have the old picture; press Replace pictures to go on.',
        );
        await waitFor(() => expect(within(card()).getByRole('button', { name: 'Replace pictures' })).toBeTruthy());
    });

    it('Stop ends a wait at once', async () => {
        await renderCard(server({
            rounds: [roundAnswer({ stopped: 'hourly-limit', waitSeconds: 600 }), roundAnswer({ done: true, remaining: 0 })],
        }));

        await startRun();
        await waitFor(() => expect(within(card()).getByRole('status')).toHaveTextContent(
            'The photo libraries’ hourly limit is reached. The next round starts in about 10 minutes.',
        ));
        fireEvent.click(within(card()).getByRole('button', { name: 'Stop' }));

        await within(card()).findByRole('heading', { level: 4, name: 'Stopped' });
        expect(runs()).toBe(1);
    });

    it('waits as long as a round says before the next one', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        await renderCard(server({
            rounds: [roundAnswer({ stopped: 'ai', waitSeconds: 60, replaced: { photos: 1, covers: 0, illustrations: 0 } }),
                roundAnswer({ done: true, remaining: 0, stopped: null })],
        }));

        await startRun();
        await waitFor(() => expect(within(card()).getByRole('status')).toHaveTextContent('The AI did not answer.'));
        await act(async () => { await vi.advanceTimersByTimeAsync(50 * 1000); });
        expect(runs()).toBe(1);

        await act(async () => { await vi.advanceTimersByTimeAsync(10 * 1000); });
        await within(card()).findByRole('heading', { level: 4, name: 'All pictures replaced' });
        expect(runs()).toBe(2);
    });
});

describe('when something goes wrong', () => {
    it('says a round failed, in an alert, and offers to go on', async () => {
        await renderCard(server({
            checks: [CHECK, { ...CHECK, remaining: 2 }],
            rounds: [roundAnswer(), Object.assign(new Error('x'), { code: 'functions/internal' })],
        }));

        await startRun();

        const alert = await waitFor(() => {
            const region = within(card()).getByRole('alert');
            expect(region).toHaveTextContent('Stopped by a problem');
            return region;
        });
        expect(alert).toHaveTextContent('The pictures could not be checked or replaced. Check again to see what is left.');
        expect(alert).toHaveTextContent('2 articles have new pictures');
        await waitFor(() => expect(within(card()).getByRole('button', { name: 'Replace pictures' })).toBeTruthy());
    });

    it('asks for the password when the sign-in has grown old, then goes on', async () => {
        reauthenticateWithCredential.mockResolvedValue({});
        await renderCard(server({ rounds: [reauthRequired(), roundAnswer({ done: true, remaining: 0, stopped: null })] }));

        await startRun();
        fireEvent.change(await screen.findByLabelText(/password/i), { target: { value: 'correct-horse' } });
        fireEvent.click(screen.getByRole('button', { name: /confirm|continue|verify/i }));

        await within(card()).findByRole('heading', { level: 4, name: 'All pictures replaced' });
        expect(runs()).toBe(2);
    });

    it('stops without an error when the password prompt is dismissed', async () => {
        await renderCard(server({ rounds: [reauthRequired()] }));

        await startRun();
        await screen.findByLabelText(/password/i);
        fireEvent.click(screen.getByRole('button', { name: /cancel/i }));

        await within(card()).findByRole('heading', { level: 4, name: 'Stopped' });
        expect(within(card()).getByRole('alert')).toBeEmptyDOMElement();
        expect(runs()).toBe(1);
    });

    it('stops asking after rounds that a failure left empty', async () => {
        await renderCard(server({
            rounds: [roundAnswer({ replaced: { photos: 0, covers: 0, illustrations: 0 }, remaining: 4, stopped: 'ai', waitSeconds: 0 })],
        }));

        await startRun();

        await waitFor(() => expect(within(card()).getByRole('alert')).toHaveTextContent(
            'Nothing could be replaced in the last 3 rounds: the AI did not answer. Try again later.',
        ));
        expect(runs()).toBe(3);
    });
});
