/**
 * Blog pipeline: step 11, the editor.
 *
 * A second AI request after the author scores every checked draft against the
 * bar. At or above it the article publishes with its scores; below it the
 * author revises once, guided by the remarks, and the revision passes every
 * check again before the editor scores it again; still below, the day has no
 * article and closes. An editor that cannot answer never lets an article
 * through, and leaves the day open. Each review's lessons become standing
 * notes the author is given, with the best recent articles as examples.
 *
 * The mocks and fixtures live in `./blogPipeline.support`; the `jest.mock`
 * calls stay here because Jest hoists them per file. The writing, fact-check
 * and editor tasks are mocked at their task boundary: no test here contacts a
 * feed, an AI provider or an image provider. Sequences of answers come from
 * implementations, not `*Once` queues, so the support module's `clearAllMocks`
 * reset holds.
 */

jest.mock('firebase-functions/v2/https', () => require('./blogPipeline.support').httpsMock());
jest.mock('firebase-functions/v2/scheduler', () => require('./blogPipeline.support').schedulerMock());
jest.mock('../../firebaseAdmin', () => require('./blogPipeline.support').firebaseAdminMock());
jest.mock('../../shared/rateLimiter', () => require('./blogPipeline.support').rateLimiterMock());
jest.mock('../../ai/tasks/articleGeneration', () => require('./blogPipeline.support').articleGenerationMock());
jest.mock('../../ai/tasks/articleEditorReview', () => require('./blogPipeline.support').articleEditorReviewMock());
jest.mock('../../blog/media/credentials', () => require('./blogPipeline.support').mediaCredentialsMock());

const generate = require('../../blog/pipeline/generate');
const store = require('../../blog/store');
const runLedger = require('../../blog/runLedger');
const { publishDueSlots } = require('../../blog/scheduler');
const { REVISION_ENDS_BY_MS } = require('../../blog/pipeline/editor');
const { availableFeatures } = require('../../ai/knowledge/safehaulCapabilities');
const {
    NEWS_ITEM, draftArticle, editorAnswer, mockDays, mockGenerateArticle, mockLedger, mockPosts, mockReviewArticle,
    mockSettings, mockVerifyArticleClaims, researchFetch, resetBlogState,
} = require('./blogPipeline.support');

const FIRST_TITLE = draftArticle().title;
const REVISED_TITLE = 'FMCSA Hours-of-Service Records: The Four Things Carriers Must Now Keep';
const SLOT = '2026-08-03_industry-news';
const SUPPORTED = { supported: true, unsupportedClaims: [], notes: '' };

/** Each call's answer in turn, the last repeated; an `Error` is thrown. */
function inTurn(mock, answers, shape) {
    let call = 0;
    mock.mockImplementation(async () => {
        const answer = answers[Math.min(call, answers.length - 1)];
        call += 1;
        if (answer instanceof Error) throw answer;
        return shape(answer, call);
    });
}

const draftsInTurn = (...drafts) => inTurn(mockGenerateArticle, drafts, (article, call) => ({
    article, providerId: 'anthropic', model: `writer-${call}`, fallbackCount: 0, transactionId: `txn-generate-${call}`,
}));
const verdictsInTurn = (...verdicts) => inTurn(mockVerifyArticleClaims, verdicts, (verification, call) => ({
    verification, transactionId: `txn-verify-${call}`,
}));
const reviewsInTurn = (...answers) => inTurn(mockReviewArticle, answers, (answer, call) => ({
    ...answer, transactionId: `txn-review-${call}`,
}));

function aiFailure(detail) {
    return Object.assign(new Error('all providers failed'), {
        category: 'all_providers_failed', detail, transactionId: 'txn-review-failed',
    });
}

/** Ten published articles in July with these overall scores, the last given the newest. */
function seedScored(overalls, { status = 'published' } = {}) {
    overalls.forEach((overall, index) => {
        const day = String(index + 1).padStart(2, '0');
        mockPosts.set(`2026-07-${day}_recruitment`, {
            title: `Yard scheduling note ${index + 1}`,
            theme: 'recruitment',
            status,
            publicationDate: `2026-07-${day}`,
            sources: [],
            contentBlocks: [{ type: 'paragraph', text: `Opening line of note ${index + 1}. Then more.` }],
            ...(overall === null ? {} : { editorReview: { overall, bar: 7, revised: false } }),
        });
    });
}

// 07:30 in Chicago on Monday 2026-08-03: the day's first run, for industry news.
const run = (utc = '12:30:00') => publishDueSlots({
    now: Date.parse(`2026-08-03T${utc}Z`), fetchImpl: researchFetch(), mediaCredentials: new Map(),
});
const rowOf = (outcome) => mockLedger.find((row) => row.outcome === outcome);

beforeEach(() => {
    resetBlogState();
    draftsInTurn(draftArticle(), draftArticle({ title: REVISED_TITLE }));
    verdictsInTurn(SUPPORTED);
});

describe('a draft at or above the bar', () => {
    it('publishes with its six scores, overall, bar and remarks stored on the article, unrevised', async () => {
        reviewsInTurn(editorAnswer(8, { remarks: ['Name the docket number.'], lessons: [] }));

        const summary = await run();

        expect(summary.published).toBe(1);
        expect(mockGenerateArticle).toHaveBeenCalledTimes(1);
        expect(mockPosts.get(SLOT).editorReview).toEqual({
            scores: { usefulness: 8, specifics: 8, clarity: 8, novelty: 8, headline: 8, sources: 8 },
            overall: 8,
            bar: 7,
            revised: false,
            remarks: ['Name the docket number.'],
            transactionIds: ['txn-review-1'],
        });
        expect(rowOf('published')).toMatchObject({
            editorTransactionIds: ['txn-review-1'],
            firstDraftTransactionIds: [],
            generationTransactionId: 'txn-generate-1',
            verificationTransactionId: 'txn-verify-1',
        });
    });

    it('reviews the checked draft with its theme, sources and the recent titles, after the fact-check', async () => {
        await run();

        const [input] = mockReviewArticle.mock.calls[0];
        expect(input).toMatchObject({
            article: { title: FIRST_TITLE, excerpt: draftArticle().excerpt, blocks: expect.any(Array) },
            theme: expect.objectContaining({ id: 'industry-news' }),
            sources: expect.arrayContaining([expect.objectContaining({ url: NEWS_ITEM.url })]),
            recentTitles: [],
            writtenFromKnowledge: false,
            bar: 7,
        });
        expect(input.deadlineMs).toBeGreaterThanOrEqual(20000);
        expect(mockVerifyArticleClaims.mock.invocationCallOrder[0]).toBeLessThan(mockReviewArticle.mock.invocationCallOrder[0]);
    });

    it('publishes at exactly the bar', async () => {
        reviewsInTurn(editorAnswer(7));
        expect((await run()).published).toBe(1);
        expect(mockPosts.get(SLOT).editorReview).toMatchObject({ overall: 7, bar: 7, revised: false });
    });

    it('tells the editor an article about SafeHaul is written from the capability package, and gives it that capability', async () => {
        // 09:30 in Chicago: the day passes to the SafeHaul theme.
        await run('14:30:00');

        const post = mockPosts.get('2026-08-03_safehaul-education');
        const feature = availableFeatures().find((each) => each.id === post.featureId);
        expect(mockReviewArticle.mock.calls[0][0]).toMatchObject({
            writtenFromKnowledge: true,
            sources: [],
            capability: { name: feature.name, status: feature.status, description: feature.description, limitations: feature.limitations },
        });
        expect(post.editorReview.overall).toBe(8);
    });

    it('gives the editor no capability for an article from outside sources', async () => {
        await run();
        expect(mockReviewArticle.mock.calls[0][0].capability).toBeNull();
    });
});

describe('a draft below the bar', () => {
    it('is revised once, guided by the remarks, checked again in full, and published when the revision passes', async () => {
        reviewsInTurn(
            editorAnswer(6, { remarks: ['Open with the new rule, not a definition.'] }),
            editorAnswer(8, { remarks: ['Shorten the last section.'] }),
        );

        await run();

        expect(mockGenerateArticle).toHaveBeenCalledTimes(2);
        const [revision] = mockGenerateArticle.mock.calls[1];
        expect(revision.revision).toEqual({
            title: FIRST_TITLE,
            excerpt: draftArticle().excerpt,
            text: expect.stringContaining('Carriers need to understand the practical effect'),
            remarks: ['Open with the new rule, not a definition.'],
        });
        expect(revision.deadlineMs).toBeGreaterThanOrEqual(60000);
        expect(revision.deadlineMs).toBeLessThanOrEqual(180000);
        // The same brief as the first draft, with the revision added.
        expect(revision).toMatchObject({ topic: mockGenerateArticle.mock.calls[0][0].topic, sources: mockGenerateArticle.mock.calls[0][0].sources });

        // The revision is fact-checked again and scored again.
        expect(mockVerifyArticleClaims).toHaveBeenCalledTimes(2);
        expect(mockVerifyArticleClaims.mock.calls[1][0].articleText).toMatch(new RegExp(`^${REVISED_TITLE}`));
        expect(mockReviewArticle).toHaveBeenCalledTimes(2);
        expect(mockReviewArticle.mock.calls[1][0].article.title).toBe(REVISED_TITLE);

        const post = mockPosts.get(SLOT);
        expect(post.title).toBe(REVISED_TITLE);
        expect(post.editorReview).toEqual({
            scores: expect.objectContaining({ usefulness: 8 }),
            overall: 8,
            bar: 7,
            revised: true,
            remarks: ['Shorten the last section.'],
            firstReview: {
                scores: expect.objectContaining({ usefulness: 6 }),
                overall: 6,
                remarks: ['Open with the new rule, not a definition.'],
            },
            firstDraftTransactionIds: ['txn-generate-1', 'txn-verify-1'],
            transactionIds: ['txn-review-1', 'txn-review-2'],
        });
        // The article's own record is the revision's, which is what published.
        expect(post.generation).toMatchObject({
            model: 'writer-2', generationTransactionId: 'txn-generate-2', verificationTransactionId: 'txn-verify-2',
        });
        expect(rowOf('published')).toMatchObject({
            generationTransactionId: 'txn-generate-2',
            verificationTransactionId: 'txn-verify-2',
            firstDraftTransactionIds: ['txn-generate-1', 'txn-verify-1'],
            editorTransactionIds: ['txn-review-1', 'txn-review-2'],
        });
        expect(mockDays.size).toBe(0);
    });

    it('is never revised twice: still below, nothing publishes and the ledger names the score and the bar', async () => {
        reviewsInTurn(editorAnswer(6), editorAnswer(6.5));

        const summary = await run();

        expect(summary).toMatchObject({ attempted: 1, published: 0 });
        expect(mockGenerateArticle).toHaveBeenCalledTimes(2);
        expect(mockReviewArticle).toHaveBeenCalledTimes(2);
        expect(mockPosts.size).toBe(0);
        expect(rowOf('skipped_quality')).toMatchObject({
            stage: 'editor',
            detail: 'The editor scored the revision 6.5 (the first draft 6.0), below the bar of 7.0, so the day has no article.',
            editorTransactionIds: ['txn-review-1', 'txn-review-2'],
            firstDraftTransactionIds: ['txn-generate-1', 'txn-verify-1'],
        });
    });

    it('closes the day: no other theme is offered it later that day, and the next day opens as usual', async () => {
        reviewsInTurn(editorAnswer(6), editorAnswer(6));
        await run();

        expect(mockDays.get('2026-08-03')).toMatchObject({
            closed: true, reason: 'quality', slotKey: SLOT, themeId: 'industry-news',
            detail: expect.stringMatching(/^The editor scored the revision 6\.0/),
        });

        const calls = mockGenerateArticle.mock.calls.length;
        for (const utc of ['13:30:00', '14:30:00', '23:30:00']) {
            expect(await run(utc)).toMatchObject({ attempted: 0, published: 0, results: [], daySkipped: true });
        }
        expect(mockGenerateArticle.mock.calls.length).toBe(calls);
        expect(mockLedger).toHaveLength(1);

        // The next publication day, Wednesday, is offered to its own theme at
        // 07:30, as any is.
        const tomorrow = await publishDueSlots({
            now: Date.parse('2026-08-05T12:30:00Z'), fetchImpl: researchFetch(), mediaCredentials: new Map(),
        });
        expect(tomorrow.attempted).toBe(1);
        expect(tomorrow).not.toHaveProperty('daySkipped');
    });

    it('stands down an article written while the day closed', async () => {
        mockDays.set('2026-08-03', { closed: true });
        const post = { title: 'A', slug: 'a', theme: 'recruitment', publicationDate: '2026-08-03' };

        expect(await store.createPost(post)).toEqual({ created: false, id: '2026-08-03_recruitment', dayClosed: true });
        expect(mockPosts.size).toBe(0);

        const result = await generate.runSlot(
            { themeId: 'industry-news', publicationDate: '2026-08-03', key: SLOT, slotIndex: 0 },
            { store, fetchImpl: researchFetch(), now: Date.parse('2026-08-03T12:30:00Z') },
        );
        expect(result).toMatchObject({
            outcome: 'skipped_slot_taken', detail: 'The editor closed this day while the article was being written.',
        });
    });

    it('says so when the day could not be closed, and leaves it to a later run', async () => {
        reviewsInTurn(editorAnswer(6), editorAnswer(6));
        const close = jest.spyOn(store, 'closeDay').mockRejectedValue(new Error('firestore down'));
        try {
            await run();
        } finally {
            close.mockRestore();
        }

        expect(rowOf('skipped_quality').detail).toMatch(/The day could not be closed, so a later run may try another theme\.$/);
        expect(mockDays.size).toBe(0);
    });

    it('counts the run\'s time from the scheduler\'s start, its own reads included', async () => {
        let now = 0;
        // Reading the day's state takes 405 of the run's seconds: 15 are left
        // before the editor's 420, under the 20 a review needs.
        const closed = jest.spyOn(store, 'dayIsClosed').mockImplementation(async () => {
            now += 405000;
            return false;
        });
        try {
            const summary = await publishDueSlots({
                now: Date.parse('2026-08-03T12:30:00Z'), clock: () => now, fetchImpl: researchFetch(), mediaCredentials: new Map(),
            });
            expect(summary.results.map((entry) => [entry.outcome, entry.detail]))
                .toEqual([['skipped_unreviewed', 'No time was left to review the article.']]);
        } finally {
            closed.mockRestore();
        }
        expect(mockReviewArticle).not.toHaveBeenCalled();
        expect(mockPosts.size).toBe(0);
    });

    it('counts a manual check\'s time from the callable\'s start, its guard included', async () => {
        const callables = require('../../blog/callables');
        const at = Date.parse('2026-08-03T12:30:00Z');
        // The callable's first reading of the clock is its start; every later
        // one, from the guard on, is 405 seconds later.
        let readings = 0;
        const clock = jest.spyOn(Date, 'now').mockImplementation(() => {
            readings += 1;
            return readings === 1 ? at : at + 405000;
        });
        let response;
        try {
            response = await callables.runBlogPublicationNow({
                auth: { uid: 'sa1', token: { globalRole: 'super_admin', auth_time: Math.floor(at / 1000) } },
                data: {},
            });
        } finally {
            clock.mockRestore();
        }
        expect(response.results.map((entry) => [entry.outcome, entry.detail]))
            .toEqual([['skipped_unreviewed', 'No time was left to review the article.']]);
        expect(mockReviewArticle).not.toHaveBeenCalled();
    });

    it('is not revised when no time is left for it; the day stays open for a later run', async () => {
        let now = 0;
        // The first review ends with 20 seconds left of the editor's time.
        mockReviewArticle.mockImplementation(async () => {
            now = REVISION_ENDS_BY_MS - 20000;
            return { ...editorAnswer(6), transactionId: 'txn-review-1' };
        });

        const result = await generate.runSlot(
            { themeId: 'industry-news', publicationDate: '2026-08-03', key: SLOT, slotIndex: 0 },
            { store, fetchImpl: researchFetch(), now: Date.parse('2026-08-03T12:30:00Z'), clock: () => now },
        );

        expect(result).toMatchObject({
            outcome: 'skipped_quality',
            detail: 'The editor scored it 6.0, below the bar of 7.0, and no time was left for a revision; a later run tries again.',
        });
        expect(result.closesDay).toBeUndefined();
        expect(mockGenerateArticle).toHaveBeenCalledTimes(1);
    });
});

describe('a revision that does not pass its checks', () => {
    it('is not published when the fact-check refuses it, and the day stays open', async () => {
        reviewsInTurn(editorAnswer(6), editorAnswer(9));
        verdictsInTurn(SUPPORTED, { supported: false, unsupportedClaims: ['The rule takes effect in 2027.'], notes: '' });

        await run();

        expect(mockPosts.size).toBe(0);
        expect(mockReviewArticle).toHaveBeenCalledTimes(1);
        expect(rowOf('skipped_unsupported_claims')).toMatchObject({
            stage: 'verification',
            detail: 'revision: The rule takes effect in 2027.',
            verificationSupported: false,
            unsupportedClaimCount: 1,
            verificationTransactionId: 'txn-verify-2',
            firstDraftTransactionIds: ['txn-generate-1', 'txn-verify-1'],
        });
        expect(mockDays.size).toBe(0);
        // The next hour offers the day to the next theme.
        expect((await run('13:30:00')).attempted).toBe(1);
    });

    it('is not published when it fails validation', async () => {
        reviewsInTurn(editorAnswer(6), editorAnswer(9));
        draftsInTurn(draftArticle(), draftArticle({ title: REVISED_TITLE, blocks: [{ type: 'paragraph', text: 'Too short.' }] }));

        await run();

        expect(mockPosts.size).toBe(0);
        expect(rowOf('skipped_validation')).toMatchObject({ stage: 'validation', detail: expect.stringMatching(/^revision: /) });
    });

    it('records a revision that could not be written as a failed generation, under its own transaction', async () => {
        reviewsInTurn(editorAnswer(6));
        draftsInTurn(draftArticle(), Object.assign(new Error('x'), {
            category: 'all_providers_failed', detail: 'anthropic=timeout', transactionId: 'txn-generate-failed',
        }));

        await run();

        expect(mockPosts.size).toBe(0);
        // The first draft's writing and fact-check stand apart; nothing of
        // them is shown as the revision's.
        expect(rowOf('failed_generation')).toMatchObject({
            stage: 'generation',
            detail: 'revision: anthropic=timeout',
            firstDraftTransactionIds: ['txn-generate-1', 'txn-verify-1'],
            generationTransactionId: 'txn-generate-failed',
            verificationTransactionId: null,
            verificationSupported: null,
            providerId: null,
            model: null,
        });
        expect(mockDays.size).toBe(0);
    });

    it('is not fact-checked on the first draft\'s verdict when no time is left to check it', async () => {
        let now = 0;
        reviewsInTurn(editorAnswer(6));
        let written = 0;
        mockGenerateArticle.mockImplementation(async () => {
            written += 1;
            // The revision comes back with 25 seconds of the editor's time left.
            if (written === 2) now = REVISION_ENDS_BY_MS - 25000;
            return {
                article: written === 1 ? draftArticle() : draftArticle({ title: REVISED_TITLE }),
                providerId: 'anthropic', model: `writer-${written}`, fallbackCount: 0, transactionId: `txn-generate-${written}`,
            };
        });

        const result = await generate.runSlot(
            { themeId: 'industry-news', publicationDate: '2026-08-03', key: SLOT, slotIndex: 0 },
            { store, fetchImpl: researchFetch(), now: Date.parse('2026-08-03T12:30:00Z'), clock: () => now },
        );

        expect(result).toMatchObject({
            outcome: 'skipped_unsupported_claims',
            detail: 'revision: no time was left to fact-check it',
            verification: null,
            transactions: {
                generation: 'txn-generate-2', verification: null, firstDraft: ['txn-generate-1', 'txn-verify-1'], editor: ['txn-review-1'],
            },
        });
        expect(mockVerifyArticleClaims).toHaveBeenCalledTimes(1);
        expect(mockPosts.size).toBe(0);
    });
});

describe('an editor that cannot answer', () => {
    it('never lets the article publish unreviewed, says why, and leaves the day open', async () => {
        reviewsInTurn(aiFailure('anthropic=timeout, groq=rate_limited'));

        await run();

        expect(mockPosts.size).toBe(0);
        expect(rowOf('skipped_unreviewed')).toMatchObject({
            stage: 'editor',
            detail: 'The editor could not review the article (anthropic=timeout, groq=rate_limited).',
            editorTransactionIds: ['txn-review-failed'],
        });
        expect(mockDays.size).toBe(0);
        // The next hour offers the day to the next theme.
        expect((await run('13:30:00')).attempted).toBe(1);
    });

    it('never lets a revision publish unreviewed', async () => {
        reviewsInTurn(editorAnswer(6), aiFailure('anthropic=timeout'));

        await run();

        expect(mockPosts.size).toBe(0);
        expect(rowOf('skipped_unreviewed').detail).toBe('The editor could not review the revision (anthropic=timeout).');
    });

    it('writes nothing when the bar cannot be read', async () => {
        const read = jest.spyOn(store, 'recentScoredPosts').mockRejectedValue(new Error('firestore down'));
        try {
            await run();
        } finally {
            read.mockRestore();
        }

        expect(mockGenerateArticle).not.toHaveBeenCalled();
        expect(mockReviewArticle).not.toHaveBeenCalled();
        expect(rowOf('skipped_unreviewed')).toMatchObject({
            stage: 'editor', detail: 'The quality bar could not be read, so no article was written.',
        });
    });

    it('still reviews against the bar when the standing notes cannot be read', async () => {
        const read = jest.spyOn(store, 'readEditorLessons').mockRejectedValue(new Error('firestore down'));
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            expect((await run()).published).toBe(1);
        } finally {
            read.mockRestore();
            warn.mockRestore();
        }
        expect(mockGenerateArticle.mock.calls[0][0].standingNotes).toEqual([]);
    });
});

describe('the bar', () => {
    it('is the average of the latest published scored articles: a draft under it is revised', async () => {
        seedScored([8.2, 8.2, 8.2, 8.2, 8.2, 8.2, 8.2, 8.2, 8.2, 8.2]);
        reviewsInTurn(editorAnswer(8), editorAnswer(8.3));

        await run();

        expect(mockReviewArticle.mock.calls[0][0].bar).toBe(8.2);
        expect(mockGenerateArticle).toHaveBeenCalledTimes(2);
        expect(mockPosts.get(SLOT).editorReview).toMatchObject({ overall: 8.3, bar: 8.2, revised: true });
    });

    it('never rises above 8.5', async () => {
        seedScored([9.6, 9.6, 9.6, 9.6, 9.6, 9.6, 9.6, 9.6, 9.6, 9.6]);
        reviewsInTurn(editorAnswer(8.5));

        await run();

        expect(mockPosts.get(SLOT).editorReview).toMatchObject({ overall: 8.5, bar: 8.5, revised: false });
    });

    it('counts no deleted and no unscored article', async () => {
        seedScored([9, 9, 9], { status: 'deleted' });
        mockPosts.set('2026-07-20_recruitment', {
            title: 'An older article', theme: 'recruitment', status: 'published', publicationDate: '2026-07-20', sources: [],
        });

        await run();

        expect(mockReviewArticle.mock.calls[0][0].bar).toBe(7);
    });
});

describe('the bar while no article publishes', () => {
    const TEN = Array(10).fill(8.3);

    it('comes down 0.25 for each day the editor closed since the newest article, and the article keeps both bars', async () => {
        seedScored(TEN);
        await store.closeDay('2026-07-27', { slotKey: '2026-07-27_industry-news' });
        await store.closeDay('2026-07-29', { slotKey: '2026-07-29_recruitment' });
        reviewsInTurn(editorAnswer(7.9));

        expect((await run()).published).toBe(1);

        expect(mockReviewArticle.mock.calls[0][0].bar).toBe(7.8);
        expect(mockGenerateArticle).toHaveBeenCalledTimes(1);
        expect(mockPosts.get(SLOT).editorReview).toMatchObject({
            overall: 7.9, bar: 7.8, barDecay: { base: 8.3, closedDays: 2, reduction: 0.5 }, revised: false,
        });
    });

    it('goes back to the average as soon as an article publishes', async () => {
        seedScored(TEN);
        await store.closeDay('2026-07-27', { slotKey: '2026-07-27_industry-news' });
        reviewsInTurn(editorAnswer(8.1), editorAnswer(8.4));

        await run();
        expect(mockReviewArticle.mock.calls[0][0].bar).toBe(8.05);

        // Wednesday at 08:30, for the SafeHaul theme: the newest article is
        // Monday's, so no closed day counts.
        await publishDueSlots({ now: Date.parse('2026-08-05T13:30:00Z'), fetchImpl: researchFetch(), mediaCredentials: new Map() });
        // The average of the latest ten, Monday's 8.1 among them.
        expect(mockReviewArticle.mock.calls[1][0].bar).toBe(8.3);
        expect(mockPosts.get('2026-08-05_safehaul-education').editorReview).not.toHaveProperty('barDecay');
    });

    it('names the lowered bar to two decimals when the day closes below it', async () => {
        seedScored(TEN);
        await store.closeDay('2026-07-31', { slotKey: '2026-07-31_safehaul-education' });
        reviewsInTurn(editorAnswer(7), editorAnswer(7.5));

        await run();

        expect(rowOf('skipped_quality').detail)
            .toBe('The editor scored the revision 7.5 (the first draft 7.0), below the bar of 8.05, so the day has no article.');
        expect(mockDays.get('2026-08-03')).toMatchObject({ closed: true, reason: 'quality' });
    });

    it('never comes below 7, and counts only the editor\'s closures after the newest published article', async () => {
        seedScored(Array(10).fill(7.2));
        // A deleted article is not the newest published one.
        mockPosts.set('2026-07-28_industry-news', {
            title: 'Removed', theme: 'industry-news', status: 'deleted', publicationDate: '2026-07-28', editorReview: { overall: 9 },
        });
        await store.closeDay('2026-07-05', { slotKey: 'before-the-newest' });
        await store.closeDay('2026-07-27', { slotKey: 'one' });
        await store.closeDay('2026-07-29', { slotKey: 'two' });
        await store.closeDay('2026-07-31', { slotKey: 'three' });
        mockDays.set('2026-07-30', { publicationDate: '2026-07-30', closed: true, reason: 'something-else' });

        expect(await store.closedDaysSinceLastArticle()).toBe(3);
        reviewsInTurn(editorAnswer(7));
        await run();

        expect(mockReviewArticle.mock.calls[0][0].bar).toBe(7);
        expect(mockPosts.get(SLOT).editorReview).toMatchObject({
            bar: 7, barDecay: { base: 7.2, closedDays: 3, reduction: 0.2 },
        });
    });

    it('is the average\'s own when the closed days cannot be read, and the run goes on', async () => {
        seedScored(TEN);
        const read = jest.spyOn(store, 'closedDaysSinceLastArticle').mockRejectedValue(new Error('firestore down'));
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
        reviewsInTurn(editorAnswer(8.3));
        try {
            expect((await run()).published).toBe(1);
        } finally {
            read.mockRestore();
            warn.mockRestore();
        }
        expect(mockReviewArticle.mock.calls[0][0].bar).toBe(8.3);
        expect(mockPosts.get(SLOT).editorReview).not.toHaveProperty('barDecay');
    });
});

describe('the standing notes and the examples', () => {
    it('merges each review\'s lessons into the standing notes, newest first', async () => {
        mockSettings.set('editorLessons', {
            lessons: [{ text: 'Cite the rule number.', addedAt: '2026-07-01T00:00:00.000Z', lastSeenAt: '2026-07-01T00:00:00.000Z', times: 1 }],
        });
        reviewsInTurn(
            editorAnswer(6, { lessons: ["Don't open with a definition."] }),
            editorAnswer(8, { lessons: ['cite the rule number', 'Name the agency.'] }),
        );

        await run();

        expect(mockSettings.get('editorLessons').lessons.map((lesson) => [lesson.text, lesson.times])).toEqual([
            ['cite the rule number', 2],
            ['Name the agency.', 1],
            ["Don't open with a definition.", 1],
        ]);
    });

    it('gives the author the standing notes and the two best recent articles as examples', async () => {
        mockSettings.set('editorLessons', { lessons: [{ text: 'Cite the rule number.' }, { text: 'Lead with the deadline.' }] });
        seedScored([7.2, 8.6, 7.9, 9.1]);
        reviewsInTurn(editorAnswer(9));

        await run();

        expect(mockGenerateArticle.mock.calls[0][0]).toMatchObject({
            standingNotes: ['Cite the rule number.', 'Lead with the deadline.'],
            examples: [
                { title: 'Yard scheduling note 4', opening: 'Opening line of note 4.' },
                { title: 'Yard scheduling note 2', opening: 'Opening line of note 2.' },
            ],
        });
    });

    it('keeps a lesson-less review from touching the notes, and a failed write from failing the run', async () => {
        reviewsInTurn(editorAnswer(8, { lessons: ['Cite the rule number.'] }));
        const merge = jest.spyOn(store, 'mergeEditorLessons').mockRejectedValue(new Error('firestore down'));
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            expect((await run()).published).toBe(1);
        } finally {
            merge.mockRestore();
            warn.mockRestore();
        }

        resetBlogState();
        draftsInTurn(draftArticle());
        verdictsInTurn(SUPPORTED);
        await run();
        expect(mockSettings.has('editorLessons')).toBe(false);
    });
});

describe('the ledger and the manual check', () => {
    it('files both editor outcomes under the editor stage', () => {
        expect(runLedger.stageFor('skipped_quality')).toBe('editor');
        expect(runLedger.stageFor('skipped_unreviewed')).toBe('editor');
        expect(generate.OUTCOME).toMatchObject({ SKIPPED_QUALITY: 'skipped_quality', SKIPPED_UNREVIEWED: 'skipped_unreviewed' });
    });

    it('tells the console a closed day was skipped, not published', async () => {
        const callables = require('../../blog/callables');
        const at = Date.parse('2026-08-03T15:30:00Z');
        mockDays.set('2026-08-03', { closed: true, reason: 'quality' });
        const clock = jest.spyOn(Date, 'now').mockReturnValue(at);
        try {
            const response = await callables.runBlogPublicationNow({
                auth: { uid: 'sa1', token: { globalRole: 'super_admin', auth_time: Math.floor(at / 1000) } },
                data: {},
            });
            expect(response).toMatchObject({ dueCount: 1, attempted: 0, published: 0, daySkipped: true, results: [] });
        } finally {
            clock.mockRestore();
        }
        expect(mockGenerateArticle).not.toHaveBeenCalled();
    });
});
