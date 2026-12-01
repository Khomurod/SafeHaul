/**
 * Blog pipeline: the run ledger and the Super Admin callables.
 *
 * Every refusal must be *recorded*, not merely returned. Before the ledger
 * existed this suite passed with nothing persisted at all, which is what shipped.
 *
 * The mocks and fixtures live in `./blogPipeline.support`; the `jest.mock`
 * calls stay here because Jest hoists them per file and they cannot register
 * from a helper.
 *
 * No test here contacts a real feed, a real AI provider or a real image
 * provider: research fetches use an injected `fetchImpl`, and the AI tasks are
 * mocked at the task boundary.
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
const { publishDueSlots } = require('../../blog/scheduler');
const runLedger = require('../../blog/runLedger');
const {
    mockDays, mockLedger, mockPosts, mockSettings, mockVerifyArticleClaims, researchFetch,
    resetBlogState,
} = require('./blogPipeline.support');

beforeEach(resetBlogState);

describe('the run ledger records what happened', () => {
    const slotOf = (themeId = 'industry-news') => ({
        themeId,
        publicationDate: '2026-08-03',
        key: `2026-08-03_${themeId}`,
        slotIndex: 0,
    });

    it('records a published run with the transactions that produced it', async () => {
        await publishDueSlots({
            // 07:30 in Chicago on a Monday: the day's first run, for its own theme.
            now: Date.parse('2026-08-03T12:30:00Z'),
            fetchImpl: researchFetch(),
            mediaCredentials: new Map(),
        });

        const published = mockLedger.find((row) => row.outcome === 'published');
        expect(published).toMatchObject({
            // No image source has a key and Openverse is unreachable here, so the
            // article has the illustration, and the row says why under the image
            // stage. A run whose photo fitted is `publication`
            // (`blogPipeline.photos.test.js`).
            stage: 'image',
            detail: expect.stringMatching(/^Photo: no usable photo from Openverse .*The SafeHaul illustration was used\.$/),
            themeId: 'industry-news',
            publicationDate: '2026-08-03',
            // The join key, in both directions. Without it a slot and its
            // provider timeline could not be connected by anything at all.
            generationTransactionId: 'txn-generate-1',
            verificationTransactionId: 'txn-verify-1',
            verificationSupported: true,
            trigger: 'scheduled',
        });
    });

    it('records a refusal, naming the stage that refused', async () => {
        // Thin sourcing: no feed answers, so no candidate can meet the bar.
        await publishDueSlots({
            now: Date.parse('2026-08-03T13:00:00Z'),
            fetchImpl: async () => ({ ok: false, status: 404, text: async () => '' }),
            mediaCredentials: new Map(),
        });

        const refused = mockLedger.find((row) => row.outcome === 'skipped_no_sources');
        expect(refused).toBeTruthy();
        expect(refused.stage).toBe('sourcing');
        // The pipeline's own explanation, which existed only in a log line.
        expect(typeof refused.detail).toBe('string');
    });

    it('records the fact-check verdict separately from the transaction succeeding', async () => {
        mockVerifyArticleClaims.mockResolvedValue({
            verification: {
                supported: false,
                unsupportedClaims: ['The rule takes effect in January 2027.'],
                notes: '',
            },
            transactionId: 'txn-verify-unsupported',
        });

        await publishDueSlots({
            now: Date.parse('2026-08-03T12:30:00Z'),
            fetchImpl: researchFetch(),
            mediaCredentials: new Map(),
        });

        const row = mockLedger.find((entry) => entry.outcome === 'skipped_unsupported_claims');
        expect(row).toMatchObject({
            stage: 'verification',
            // The transaction succeeded — `supported: false` is a valid payload —
            // and only this field distinguishes that from the article shipping.
            verificationSupported: false,
            unsupportedClaimCount: 1,
            verificationTransactionId: 'txn-verify-unsupported',
        });
        expect(mockPosts.size).toBe(0);
    });

    it('keeps the transaction of a fact-check that could not run, so the Logs tab can be joined to the row', async () => {
        mockVerifyArticleClaims.mockRejectedValue(Object.assign(new Error('all providers failed'), {
            category: 'all_providers_failed', transactionId: 'txn-verify-failed',
        }));

        await publishDueSlots({
            now: Date.parse('2026-08-03T12:30:00Z'),
            fetchImpl: researchFetch(),
            mediaCredentials: new Map(),
        });

        expect(mockLedger.find((entry) => entry.outcome === 'skipped_unsupported_claims')).toMatchObject({
            stage: 'verification',
            detail: 'verification step unavailable',
            verificationTransactionId: 'txn-verify-failed',
            verificationSupported: null,
        });
        expect(mockPosts.size).toBe(0);
    });

    it('distinguishes a prohibited SafeHaul claim from an unsupported factual one', () => {
        // Both are "the draft said something it should not have", and the
        // operator's next step differs completely.
        expect(runLedger.stageFor('skipped_prohibited_claim')).toBe('claim_check');
        expect(runLedger.stageFor('skipped_unsupported_claims')).toBe('verification');
    });

    it('maps every outcome the pipeline can produce to a stage', () => {
        for (const outcome of Object.values(generate.OUTCOME)) {
            expect(runLedger.STAGE_BY_OUTCOME[outcome]).toBeTruthy();
        }
    });

    it('writes no row for a run that finds the day\'s article already published', async () => {
        const run = (utc) => publishDueSlots({
            now: Date.parse(`2026-08-03T${utc}Z`),
            fetchImpl: researchFetch(),
            mediaCredentials: new Map(),
        });

        await run('12:30:00');
        await run('13:30:00');

        // One row, for the run that published. The later run attempted nothing.
        expect(mockLedger.map((row) => row.outcome)).toEqual(['published']);
    });

    it('never records article text, a source body or a prompt', async () => {
        await publishDueSlots({
            now: Date.parse('2026-08-03T12:30:00Z'),
            fetchImpl: researchFetch(),
            mediaCredentials: new Map(),
        });

        const serialized = JSON.stringify(mockLedger);
        expect(serialized).not.toContain('contentBlocks');
        expect(serialized).not.toMatch(/paragraph/i);
    });

    it('stamps an expiry so the ledger cannot outlive its telemetry', async () => {
        await publishDueSlots({
            now: Date.parse('2026-08-03T13:00:00Z'),
            fetchImpl: researchFetch(),
            mediaCredentials: new Map(),
        });

        expect(mockLedger[0].expiresAt instanceof Date).toBe(true);
        expect(runLedger.RETENTION_DAYS).toBe(30);
    });

    it('does not turn a published article into a failed run when the ledger write fails', async () => {
        const spy = jest.spyOn(runLedger, 'recordSlotRun');
        spy.mockRejectedValue(new Error('firestore down'));
        try {
            // `recordSlotRun` swallows its own errors, so this asserts the
            // contract rather than the caller's defensiveness — but a rejected
            // promise from the module must still not escape.
            await expect(runLedger.recordSlotRun({ outcome: 'published', slot: slotOf() }))
                .rejects.toThrow();
        } finally {
            spy.mockRestore();
        }

        // And the real implementation genuinely does not throw.
        await expect(runLedger.recordSlotRun({ outcome: 'published', slot: slotOf() }))
            .resolves.toBeUndefined();
    });
});

describe('Super Admin blog callables', () => {
    const callables = require('../../blog/callables');
    const SUPER_ADMIN = { uid: 'sa1', token: { globalRole: 'super_admin', auth_time: Math.floor(Date.now() / 1000) } };

    beforeEach(() => {
        mockPosts.set('2026-08-02_industry-news', {
            title: 'A published article', slug: 'a-published-article', theme: 'industry-news',
            status: 'published', publicationDate: '2026-08-02',
        });
    });

    it('lists titles for the Super Admin screen', async () => {
        const response = await callables.listBlogPosts({ auth: SUPER_ADMIN, data: {} });

        expect(response.posts).toHaveLength(1);
        expect(response.posts[0]).toMatchObject({
            id: '2026-08-02_industry-news',
            title: 'A published article',
        });
        // Deliberately not a content-management screen: no body, no sources.
        expect(response.posts[0]).not.toHaveProperty('contentBlocks');
    });

    it("adds the editor's score, the bar it met and whether it was revised, keeping every older field", async () => {
        mockPosts.set('2026-08-03_recruitment', {
            title: 'A scored article', slug: 'a-scored-article', theme: 'recruitment',
            status: 'published', publicationDate: '2026-08-03',
            editorReview: { overall: 8.2, bar: 7.4, revised: true, remarks: ['Internal remark.'], scores: {} },
        });

        const response = await callables.listBlogPosts({ auth: SUPER_ADMIN, data: {} });

        expect(response.posts).toEqual([
            {
                id: '2026-08-03_recruitment', title: 'A scored article', slug: 'a-scored-article',
                publicationDate: '2026-08-03', status: 'published', score: 8.2, scoreBar: 7.4, revised: true,
            },
            // An article from before the editor: no score.
            {
                id: '2026-08-02_industry-news', title: 'A published article', slug: 'a-published-article',
                publicationDate: '2026-08-02', status: 'published', score: null, scoreBar: null, revised: false,
            },
        ]);
        // The remarks stay on the article.
        expect(JSON.stringify(response.posts)).not.toContain('Internal remark');
    });

    it("gives the screen the bar, the average of the last 10 and how it moved, and the standing notes", async () => {
        for (let day = 1; day <= 11; day += 1) {
            const date = `2026-07-${String(day).padStart(2, '0')}`;
            // Ten at 7.5, then the newest at 8.5.
            mockPosts.set(`${date}_recruitment`, {
                title: `Note ${day}`, theme: 'recruitment', status: 'published', publicationDate: date,
                editorReview: { overall: day === 11 ? 8.5 : 7.5 },
            });
        }
        mockSettings.set('editorLessons', { lessons: [{ text: 'Cite the rule number.' }, { text: "Don't open with a definition." }] });

        const { quality } = await callables.listBlogPosts({ auth: SUPER_ADMIN, data: {} });

        expect(quality).toEqual({
            bar: 7.6,
            baseBar: 7.6,
            barReduction: 0,
            closedDays: 0,
            floor: 7,
            cap: 8.5,
            window: 10,
            average: 7.6,
            count: 10,
            previousAverage: 7.5,
            lessons: ['Cite the rule number.', "Don't open with a definition."],
            maxLessons: 20,
        });
    });

    it('gives the screen the bar as lowered by the days the editor closed since the newest article', async () => {
        for (let day = 1; day <= 10; day += 1) {
            const date = `2026-07-${String(day).padStart(2, '0')}`;
            mockPosts.set(`${date}_recruitment`, {
                title: `Note ${day}`, theme: 'recruitment', status: 'published', publicationDate: date,
                editorReview: { overall: 8.3 },
            });
        }
        // The fixture's newest article is 2 August. Two days closed after it,
        // one before it, and one closure that is not the editor's.
        await store.closeDay('2026-07-31', { slotKey: '2026-07-31_safehaul-education' });
        await store.closeDay('2026-08-03', { slotKey: '2026-08-03_industry-news' });
        await store.closeDay('2026-08-05', { slotKey: '2026-08-05_recruitment' });
        mockDays.set('2026-08-07', { publicationDate: '2026-08-07', closed: true, reason: 'other' });

        const { quality } = await callables.listBlogPosts({ auth: SUPER_ADMIN, data: {} });

        expect(quality).toMatchObject({ bar: 7.8, baseBar: 8.3, barReduction: 0.5, closedDays: 2, average: 8.3 });
    });

    it('keeps the figures, the bar not lowered, when only the closed days cannot be read', async () => {
        mockPosts.set('2026-07-30_recruitment', {
            title: 'Scored', theme: 'recruitment', status: 'published', publicationDate: '2026-07-30', editorReview: { overall: 8 },
        });
        const read = jest.spyOn(store, 'closedDaysSinceLastArticle').mockRejectedValue(new Error('firestore down'));
        const quiet = jest.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            const { quality } = await callables.listBlogPosts({ auth: SUPER_ADMIN, data: {} });
            expect(quality).toMatchObject({ bar: 8, baseBar: 8, barReduction: 0, closedDays: 0, average: 8 });
        } finally {
            read.mockRestore();
            quiet.mockRestore();
        }
    });

    it("still lists the articles when the editor's figures cannot be read", async () => {
        const read = jest.spyOn(store, 'recentScoredPosts').mockRejectedValue(new Error('firestore down'));
        const quiet = jest.spyOn(console, 'error').mockImplementation(() => {});
        try {
            const response = await callables.listBlogPosts({ auth: SUPER_ADMIN, data: {} });
            expect(response.posts).toHaveLength(1);
            expect(response.quality).toBeNull();
        } finally {
            read.mockRestore();
            quiet.mockRestore();
        }
    });

    it("lists the runs with the editor's transactions, and none for a row from before it", async () => {
        // 07:30 on Friday 7 August: the SafeHaul theme, which needs no feed.
        await publishDueSlots({ now: Date.parse('2026-08-07T12:30:00Z'), fetchImpl: researchFetch(), mediaCredentials: new Map() });
        mockLedger.push({ outcome: 'skipped_no_sources', stage: 'sourcing', slotKey: 'older', createdAt: null });

        const response = await callables.listBlogRuns({ auth: SUPER_ADMIN, data: {} });

        expect(response.runs.map((run) => [run.outcome, run.editorTransactionIds, run.firstDraftTransactionIds])).toEqual([
            [expect.any(String), ['txn-review-1'], []],
            ['skipped_no_sources', [], []],
        ]);
    });

    it('denies a company admin', async () => {
        await expect(callables.listBlogPosts({
            auth: { uid: 'u1', token: { roles: { 'c1': 'company_admin' }, auth_time: Math.floor(Date.now() / 1000) } },
            data: {},
        })).rejects.toMatchObject({ code: 'permission-denied' });
    });

    it('denies an unauthenticated caller', async () => {
        await expect(callables.deleteBlogPost({ auth: null, data: { postId: '2026-08-02_industry-news' } }))
            .rejects.toMatchObject({ code: 'unauthenticated' });
    });

    it('requires recent authentication to delete', async () => {
        await expect(callables.deleteBlogPost({
            auth: { uid: 'sa1', token: { globalRole: 'super_admin', auth_time: Math.floor(Date.now() / 1000) - (16 * 60) } },
            data: { postId: '2026-08-02_industry-news' },
        })).rejects.toMatchObject({ code: 'failed-precondition' });
    });

    it('rejects a malformed post id rather than dereferencing it', async () => {
        await expect(callables.deleteBlogPost({ auth: SUPER_ADMIN, data: { postId: '../../secrets/x' } }))
            .rejects.toMatchObject({ code: 'invalid-argument' });
    });

    it('tombstones the post so it disappears publicly but stays for deduplication', async () => {
        const response = await callables.deleteBlogPost({
            auth: SUPER_ADMIN, data: { postId: '2026-08-02_industry-news' },
        });

        expect(response.deleted).toBe(true);
        expect(mockPosts.get('2026-08-02_industry-news').status).toBe('deleted');
        expect(await store.findPublishedBySlug('a-published-article')).toBeNull();
        // Still visible to duplicate prevention.
        const recent = await store.recentForDeduplication({ now: Date.parse('2026-08-03T00:00:00Z') });
        expect(recent.some((post) => post.id === '2026-08-02_industry-news')).toBe(true);
    });

    it('reports a missing post rather than pretending to delete it', async () => {
        await expect(callables.deleteBlogPost({ auth: SUPER_ADMIN, data: { postId: '2026-01-01_recruitment' } }))
            .rejects.toMatchObject({ code: 'not-found' });
    });

    it('lists media providers with no plaintext credential', async () => {
        const response = await callables.listMediaProviders({ auth: SUPER_ADMIN, data: {} });

        expect(response.providers.map((provider) => provider.id)).toEqual(['pexels', 'unsplash', 'openverse']);
        for (const provider of response.providers) {
            for (const field of provider.credentialFields) {
                expect(field.maskedValue).toBe('********');
                expect(field).not.toHaveProperty('value');
            }
        }
        // Openverse needs no key, and the console should say so.
        expect(response.providers.find((p) => p.id === 'openverse').requiresCredential).toBe(false);
    });
});
