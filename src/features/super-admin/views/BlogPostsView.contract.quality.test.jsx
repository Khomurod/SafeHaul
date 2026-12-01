/**
 * The editor on Blog Posts: each article's score, the bar a new article must
 * reach and the average it comes from above the list, the standing notes, the
 * editor's outcomes in Publication runs, and a day the editor skipped.
 *
 * Part of the BlogPostsView contract suite. The fixtures, callable stubs and
 * spies live in `BlogPostsView.contract.support.jsx`. Each `vi.mock` below has
 * to stay in this file, because vitest hoists it per file. No `*Once` value is
 * queued here: each server answer comes from the stubs.
 */

import React from 'react';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('firebase/functions', async () => (await import('./BlogPostsView.contract.support')).firebaseFunctionsMock());
vi.mock('@lib/firebase', async () => (await import('./BlogPostsView.contract.support')).libFirebaseMock());
vi.mock('firebase/auth', async () => (await import('./BlogPostsView.contract.support')).firebaseAuthMock());
vi.mock('@shared/components/feedback', async () => (await import('./BlogPostsView.contract.support')).feedbackMock());

import {
    POSTS,
    QUALITY,
    RUNS,
    renderView,
    resetHarness,
    showInfo,
    stubCallables,
} from './BlogPostsView.contract.support';

const answer = (data) => vi.fn(async () => ({ data }));
const withQuality = (quality) => ({ listBlogPosts: answer({ posts: POSTS, quality }) });
const table = () => screen.getByRole('table', { name: 'Published blog posts' });
const rowOf = (title) => within(table()).getByText(title).closest('tr');

const EDITOR_RUNS = [
    {
        id: 'run-quality',
        outcome: 'skipped_quality',
        stage: 'editor',
        slotKey: '2026-08-03_industry-news',
        themeId: 'industry-news',
        publicationDate: '2026-08-03',
        detail: 'The editor scored the revision 6.5 (the first draft 6.0), below the bar of 7.4, so the day has no article.',
        trigger: 'scheduled',
        generationTransactionId: 'txn-gen-revision',
        verificationTransactionId: 'txn-ver-revision',
        editorTransactionIds: ['txn-editor-1', 'txn-editor-2'],
        firstDraftTransactionIds: ['txn-gen-first', 'txn-ver-first'],
        verificationSupported: true,
        unsupportedClaimCount: 0,
        at: '2026-08-03T12:20:00Z',
    },
    {
        id: 'run-unreviewed',
        outcome: 'skipped_unreviewed',
        stage: 'editor',
        slotKey: '2026-08-04_recruitment',
        themeId: 'recruitment',
        publicationDate: '2026-08-04',
        detail: 'The editor could not review the article (anthropic=timeout, groq=rate_limited).',
        trigger: 'scheduled',
        generationTransactionId: 'txn-gen-4',
        verificationTransactionId: 'txn-ver-4',
        editorTransactionIds: ['txn-editor-failed'],
        firstDraftTransactionIds: [],
        verificationSupported: true,
        unsupportedClaimCount: 0,
        at: '2026-08-04T12:20:00Z',
    },
];

beforeEach(() => {
    resetHarness();
});

describe('each article', () => {
    it('shows its editor\'s score, the bar it met and whether it was revised, and a dash for an older one', async () => {
        await renderView();

        const scored = within(rowOf(POSTS[0].title));
        expect(scored.getByText('8.2 / 10')).toBeTruthy();
        expect(scored.getByText('bar 7.4 · revised')).toBeTruthy();
        const unrevised = within(rowOf(POSTS[1].title));
        expect(unrevised.getByText('7.5 / 10')).toBeTruthy();
        expect(unrevised.getByText('bar 7.2')).toBeTruthy();
        expect(within(rowOf(POSTS[2].title)).getByText('—')).toBeTruthy();
        expect(within(table()).getByRole('columnheader', { name: 'Score' })).toBeTruthy();
    });
});

describe('above the list', () => {
    it('shows the bar and the average of the last 10 in plain words, and how the latest article moved it', async () => {
        await renderView();

        expect(screen.getByText('Quality bar now')).toBeTruthy();
        expect(screen.getAllByText('7.6 / 10')).toHaveLength(2);
        expect(screen.getByText('The average of the last 10 scored articles, never below 7.0 or above 8.5.')).toBeTruthy();
        expect(screen.getByText('Average of the last 10 scored articles')).toBeTruthy();
        expect(screen.getByText('Up 0.2 with the latest article.')).toBeTruthy();

        const bar = screen.getByText('Quality bar now');
        expect(bar.compareDocumentPosition(table()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('says the bar starts at 7 before any article has a score', async () => {
        stubCallables(withQuality({ ...QUALITY, bar: 7, average: null, count: 0, previousAverage: null, lessons: [] }));
        await renderView();

        expect(screen.getByText('7.0 / 10')).toBeTruthy();
        expect(screen.getByText('No article has a score yet, so the bar starts at 7.0.')).toBeTruthy();
        expect(screen.getByText('Average score')).toBeTruthy();
        expect(screen.getByText('Each new article is scored from 1 to 10 before it publishes.')).toBeTruthy();
    });

    it('says when the bar holds at its floor or stops at its cap', async () => {
        stubCallables(withQuality({ ...QUALITY, bar: 7, average: 6.4, previousAverage: 6.6 }));
        const view = await renderView();
        expect(screen.getByText('The average is below 7.0, so the bar stays at 7.0.')).toBeTruthy();
        expect(screen.getByText('Down 0.2 with the latest article.')).toBeTruthy();
        view.unmount();

        stubCallables(withQuality({ ...QUALITY, bar: 8.5, average: 8.9, previousAverage: 8.9 }));
        await renderView();
        expect(screen.getByText('The average is above 8.5, so the bar stops at 8.5.')).toBeTruthy();
        expect(screen.getByText('Unchanged by the latest article.')).toBeTruthy();
    });

    it('shows the standing notes as a short read-only list, behind a disclosure that says how many', async () => {
        await renderView();

        const toggle = screen.getByRole('button', { name: /^Editor’s standing notes/ });
        expect(toggle).toHaveAttribute('aria-expanded', 'false');
        expect(toggle).toHaveTextContent('2 of at most 20, given to the author with every article');
        expect(screen.queryByRole('list', { name: 'Editor’s standing notes' })).toBeNull();

        fireEvent.click(toggle);

        const notes = await screen.findByRole('list', { name: 'Editor’s standing notes' });
        expect(toggle).toHaveAttribute('aria-expanded', 'true');
        expect(within(notes).getAllByRole('listitem').map((item) => item.textContent)).toEqual(QUALITY.lessons);
        expect(within(notes).queryByRole('button')).toBeNull();
        expect(within(notes).queryByRole('textbox')).toBeNull();
    });

    it('says when there are no standing notes yet', async () => {
        stubCallables(withQuality({ ...QUALITY, lessons: [] }));
        await renderView();

        const toggle = screen.getByRole('button', { name: /^Editor’s standing notes/ });
        expect(toggle).toHaveTextContent('None yet. Each review adds up to three.');
        fireEvent.click(toggle);
        expect(await screen.findByText(/The editor has not set any yet\./)).toBeTruthy();
    });

    it('says how far days without an article brought the bar down, and when the step-down ends', async () => {
        stubCallables(withQuality({ ...QUALITY, bar: 7.35, baseBar: 7.6, barReduction: 0.25, closedDays: 1 }));
        await renderView();

        expect(screen.getByText('7.35 / 10')).toBeTruthy();
        expect(screen.getByText(
            'Lowered by 0.25 after 1 day without an article. The step-down ends when an article publishes, and the bar is worked out again from the latest scores.',
        )).toBeTruthy();
        // The average is the average's own.
        expect(screen.getByText('7.6 / 10')).toBeTruthy();
    });

    it('keeps the list when the editor\'s figures could not be read, and says so', async () => {
        stubCallables(withQuality(null));
        await renderView();

        expect(screen.getByText(/The quality bar and the editor’s standing notes could not be read/)).toBeTruthy();
        expect(screen.queryByText('Quality bar now')).toBeNull();
        expect(within(table()).getByText('8.2 / 10')).toBeTruthy();
    });

    it('shows nothing of the editor from a server that sends no figures', async () => {
        stubCallables({
            listBlogPosts: answer({
                posts: POSTS.map((post) => ({
                    id: post.id, title: post.title, slug: post.slug, publicationDate: post.publicationDate, status: post.status,
                })),
            }),
        });
        await renderView();

        expect(screen.queryByText('Quality bar now')).toBeNull();
        expect(screen.queryByRole('button', { name: /standing notes/ })).toBeNull();
        expect(screen.queryByText(/could not be read/)).toBeNull();
        expect(within(table()).getAllByText('—')).toHaveLength(3);
    });
});

describe('publication runs', () => {
    const ledger = () => screen.getByRole('list', { name: /Publication runs/i });

    it('names the editor\'s outcomes and stage in plain words, with the score, the bar and every transaction', async () => {
        stubCallables({ listBlogRuns: answer({ runs: [...EDITOR_RUNS, ...RUNS], truncated: false, unavailable: false, retentionDays: 30 }) });
        await renderView();

        await waitFor(() => expect(within(ledger()).getByText('Below the quality bar')).toBeTruthy());
        expect(within(ledger()).getByText('Editor could not review')).toBeTruthy();
        expect(within(ledger()).getAllByText('Editor review')).toHaveLength(2);
        expect(within(ledger()).getByText(EDITOR_RUNS[0].detail)).toBeTruthy();
        expect(within(ledger()).getByText(EDITOR_RUNS[1].detail)).toBeTruthy();
        expect(within(ledger()).getByText(
            'generation txn-gen-revision · fact-check txn-ver-revision · editor txn-editor-1, txn-editor-2 · first draft txn-gen-first, txn-ver-first',
        )).toBeTruthy();
        expect(within(ledger()).getByText('generation txn-gen-4 · fact-check txn-ver-4 · editor txn-editor-failed')).toBeTruthy();
    });

    it('filters to the editor\'s stage', async () => {
        stubCallables({ listBlogRuns: answer({ runs: [...EDITOR_RUNS, ...RUNS], truncated: false, unavailable: false, retentionDays: 30 }) });
        await renderView();
        await waitFor(() => expect(within(ledger()).getByText('Below the quality bar')).toBeTruthy());

        fireEvent.change(screen.getByLabelText(/Pipeline stage/i), { target: { value: 'editor' } });

        expect(within(ledger()).getAllByRole('listitem')).toHaveLength(2);
        expect(within(ledger()).queryByText('Unsupported factual claim')).toBeNull();
    });
});

describe('the manual check', () => {
    it('says a day the editor closed has no article, rather than that it is published', async () => {
        stubCallables({
            runBlogPublicationNow: answer({
                dueCount: 1, attempted: 0, published: 0, results: [], daySkipped: true, nextPublicationDate: '2026-08-05',
            }),
        });
        await renderView();

        fireEvent.click(screen.getByRole('button', { name: /Run today’s publication check/i }));

        await waitFor(() => expect(showInfo).toHaveBeenCalledWith(
            'Today has no article: the editor scored it below the quality bar after one revision. '
                + 'The next one is due Wednesday, Aug 5, from 07:00 Chicago time.',
        ));
        expect(showInfo).not.toHaveBeenCalledWith('Today’s article is already published.');
    });
});
