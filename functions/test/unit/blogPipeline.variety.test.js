/**
 * Blog pipeline: variety and the one structure, run whole.
 *
 * A headline that repeats a recent pattern, key points that are not three
 * short sentences, and an article without "What this means for your fleet"
 * are failed points of the editor stage: the draft goes through its one
 * revision whatever it scored, and a revision still breaking one is refused,
 * the day left open. The format differs from the theme's previous article's;
 * an article about SafeHaul explains the capability covered least recently,
 * never one covered in the last 30 days; key points and the format are stored
 * and the key points shown on the page; excerpts are whole sentences.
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
const publicApi = require('../../blog/publicApi');
const { publishDueSlots } = require('../../blog/scheduler');
const { REVISION_ENDS_BY_MS } = require('../../blog/pipeline/editor');
const { availableFeatures } = require('../../ai/knowledge/safehaulCapabilities');
const { PRODUCT_COVERS } = require('../../blog/media/productCovers');
const {
    KEY_POINTS, draftArticle, editorAnswer, mockDays, mockGenerateArticle, mockLedger, mockPosts, mockReviewArticle,
    mockVerifyArticleClaims, researchFetch, resetBlogState,
} = require('./blogPipeline.support');

const SLOT = '2026-08-03_industry-news';
const FORMULA = 'Driver Applicant Tracking: What It Does and Where It Stops';
const REPEAT = 'FMCSA Hours-of-Service Records: What It Does and Where It Stops';
const REVISED = 'FMCSA Hours-of-Service Records: The Four Things Carriers Must Now Keep';
const NO_FLEET = draftArticle().blocks.slice(0, 7);
const SUPPORTED = { supported: true, unsupportedClaims: [], notes: '' };

/** Each call's answer in turn, the last repeated. */
function inTurn(mock, answers, shape) {
    let call = 0;
    mock.mockImplementation(async (...args) => {
        const answer = answers[Math.min(call, answers.length - 1)];
        call += 1;
        return shape(answer, call, ...args);
    });
}

const draftsInTurn = (...drafts) => inTurn(mockGenerateArticle, drafts, (article, call) => ({
    article, providerId: 'anthropic', model: `writer-${call}`, fallbackCount: 0, transactionId: `txn-generate-${call}`,
}));
const reviewsInTurn = (...answers) => inTurn(mockReviewArticle, answers, (answer, call) => ({
    ...answer, transactionId: `txn-review-${call}`,
}));

/** An earlier article, as the store keeps one. */
function published(date, themeId, title, extra = {}) {
    mockPosts.set(`${date}_${themeId}`, {
        title, theme: themeId, status: 'published', publicationDate: date, sources: [], ...extra,
    });
}

// Monday 3 August 2026 in Chicago: 07:30 for industry news, 08:30 recruiting.
const run = (utc = '12:30:00', fetchImpl = researchFetch()) => publishDueSlots({
    now: Date.parse(`2026-08-03T${utc}Z`), fetchImpl, mediaCredentials: new Map(),
});
// Friday 7 August 2026, 07:30: the SafeHaul theme's own day.
const friday = (utc = '12:30:00') => publishDueSlots({
    now: Date.parse(`2026-08-07T${utc}Z`), fetchImpl: researchFetch(), mediaCredentials: new Map(),
});
const rowOf = (outcome) => mockLedger.find((row) => row.outcome === outcome);

beforeEach(() => {
    resetBlogState();
    mockVerifyArticleClaims.mockResolvedValue({ verification: SUPPORTED, transactionId: 'txn-verify-1' });
});

describe('a headline that repeats a recent pattern', () => {
    beforeEach(() => published('2026-07-31', 'safehaul-education', FORMULA, { featureId: 'applicant-tracking' }));

    it('is a failed point: the draft is revised though it scored above the bar, the rule its first remark', async () => {
        draftsInTurn(draftArticle({ title: REPEAT }), draftArticle({ title: REVISED }));
        reviewsInTurn(editorAnswer(8, { remarks: ['Name the docket.'] }), editorAnswer(8));

        expect((await run()).published).toBe(1);

        expect(mockGenerateArticle).toHaveBeenCalledTimes(2);
        expect(mockGenerateArticle.mock.calls[1][0].revision.remarks).toEqual([
            `Write a headline in a pattern of your own: it shares the same words after the colon with the recent headline "${FORMULA}".`,
            'Name the docket.',
        ]);
        expect(mockReviewArticle).toHaveBeenCalledTimes(2);
        const post = mockPosts.get(SLOT);
        expect(post.title).toBe(REVISED);
        expect(post.editorReview).toMatchObject({
            overall: 8,
            bar: 7,
            revised: true,
            firstReview: { overall: 8, houseRules: [`the headline repeats the pattern of a recent one, "${FORMULA}" (the same words after the colon)`] },
        });
    });

    it('gives the author the last ten headlines, newest first, and the editor stage checks the same ten', async () => {
        for (let day = 10; day <= 20; day += 1) published(`2026-07-${day}`, 'recruitment', `Yard Note Number ${day} for Dispatchers`);

        await run();

        const brief = mockGenerateArticle.mock.calls[0][0];
        expect(brief.lastTitles).toHaveLength(10);
        expect(brief.lastTitles[0]).toBe(FORMULA);
        expect(brief.lastTitles[9]).toBe('Yard Note Number 12 for Dispatchers');
    });

    it('is refused when the revision still repeats it, under originality, with the day left open', async () => {
        draftsInTurn(draftArticle({ title: REPEAT }), draftArticle({ title: 'Hours-of-Service Records: What It Does and Where It Stops' }));
        reviewsInTurn(editorAnswer(9));

        const summary = await run();

        expect(summary).toMatchObject({ attempted: 1, published: 0 });
        expect(mockPosts.has(SLOT)).toBe(false);
        // Refused before a second, paid review.
        expect(mockReviewArticle).toHaveBeenCalledTimes(1);
        expect(rowOf('skipped_not_original')).toMatchObject({
            stage: 'originality',
            detail: `revision: the headline repeats the pattern of a recent one, "${FORMULA}" (the same words after the colon)`,
            editorTransactionIds: ['txn-review-1'],
            firstDraftTransactionIds: ['txn-generate-1', 'txn-verify-1'],
        });
        // Not the editor's verdict, so the day is not closed and the bar does not come down.
        expect(mockDays.size).toBe(0);
        expect((await run('13:30:00')).attempted).toBe(1);
    });

    it('is refused at once, with the day open, when no time is left for the revision', async () => {
        let now = 0;
        draftsInTurn(draftArticle({ title: REPEAT }));
        mockReviewArticle.mockImplementation(async () => {
            now = REVISION_ENDS_BY_MS - 20000;
            return { ...editorAnswer(9), transactionId: 'txn-review-1' };
        });

        const result = await generate.runSlot(
            { themeId: 'industry-news', publicationDate: '2026-08-03', key: SLOT, slotIndex: 0 },
            { store, fetchImpl: researchFetch(), now: Date.parse('2026-08-03T12:30:00Z'), clock: () => now },
        );

        expect(result).toMatchObject({
            outcome: 'skipped_not_original',
            detail: `the headline repeats the pattern of a recent one, "${FORMULA}" (the same words after the colon), `
                + 'and no time was left for a revision; a later run tries again.',
        });
        expect(result.closesDay).toBeUndefined();
        expect(mockGenerateArticle).toHaveBeenCalledTimes(1);
    });
});

describe('the one structure', () => {
    it('stores the three key points, cleaned, and shows them on the page, escaped', async () => {
        draftsInTurn(draftArticle({ keyPoints: ['- Carriers & brokers keep records <six> months', '2) Interstate fleets are affected.', KEY_POINTS[2]] }));

        await run();

        const post = mockPosts.get(SLOT);
        expect(post.keyPoints).toEqual(['Carriers & brokers keep records <six> months.', 'Interstate fleets are affected.', KEY_POINTS[2]]);
        // The fact-check read them too.
        expect(mockVerifyArticleClaims.mock.calls[0][0].articleText)
            .toContain('Key points:\nCarriers & brokers keep records <six> months.\nInterstate fleets are affected.');

        const res = {
            headers: {},
            set(key, value) { this.headers[key] = value; return this; },
            status(code) { this.code = code; return this; },
            send(body) { this.body = body; return this; },
        };
        await publicApi.__test.handlePublicBlogRequest({ method: 'GET', path: `/news/${post.slug}`, query: {} }, res);
        expect(res.code).toBe(200);
        expect(res.body).toContain('<h2 class="label" id="points-title">Key points</h2>');
        expect(res.body).toContain('<li>Carriers &amp; brokers keep records &lt;six&gt; months.</li><li>Interstate fleets are affected.</li>');
    });

    it('sends a draft without three key points back once, and publishes the revision that has them', async () => {
        draftsInTurn(draftArticle({ keyPoints: ['Only one point here.'] }), draftArticle({ title: REVISED }));
        reviewsInTurn(editorAnswer(9), editorAnswer(9));

        await run();

        expect(mockGenerateArticle.mock.calls[1][0].revision.remarks[0])
            .toBe('Give exactly 3 key points, each one short sentence a reader should take away.');
        expect(mockPosts.get(SLOT)).toMatchObject({ title: REVISED, keyPoints: [...KEY_POINTS] });
        expect(mockPosts.get(SLOT).editorReview.firstReview.houseRules).toEqual(['key points: 1 key point, exactly 3 needed']);
    });

    it('leaves the day open when a draft that met the bar was sent back for a rule and its revision scores below', async () => {
        draftsInTurn(draftArticle({ keyPoints: undefined }), draftArticle({ title: REVISED }));
        reviewsInTurn(editorAnswer(8.4), editorAnswer(6.8));

        await run();

        expect(mockPosts.size).toBe(0);
        expect(rowOf('skipped_quality')).toMatchObject({
            stage: 'editor',
            detail: 'The editor scored the revision 6.8 (the first draft 8.4, sent back for its house rules), below the bar of 7.0; '
                + 'a later run may try another theme.',
        });
        // Not the editor's verdict on the day: not closed, and the bar does not come down.
        expect(mockDays.size).toBe(0);
        expect(await store.closedDaysSinceLastArticle()).toBe(0);
        expect((await run('13:30:00')).attempted).toBe(1);
    });

    it('refuses a revision still without three key points, as validation, the day left open', async () => {
        const two = draftArticle({ keyPoints: KEY_POINTS.slice(0, 2) });
        draftsInTurn(draftArticle({ keyPoints: undefined }), two);

        await run();

        expect(mockPosts.size).toBe(0);
        expect(rowOf('skipped_validation')).toMatchObject({ stage: 'validation', detail: 'revision: key points: 2 key points, exactly 3 needed' });
        expect(mockDays.size).toBe(0);
    });

    it('sends an article without "What this means for your fleet" back, and refuses a revision still without it', async () => {
        draftsInTurn(draftArticle({ blocks: NO_FLEET }), draftArticle({ blocks: NO_FLEET, title: REVISED }));

        await run();

        expect(mockGenerateArticle.mock.calls[1][0].revision.remarks[0])
            .toBe('End the body with an h2 section headed "What this means for your fleet": a list of three to five concrete steps.');
        expect(rowOf('skipped_validation')).toMatchObject({ detail: 'revision: no "What this means for your fleet" section' });
        expect(mockPosts.size).toBe(0);
    });
});

describe('the format', () => {
    it('is stored, given to the author and the editor, and starts the rotation with an analysis', async () => {
        await run();

        expect(mockPosts.get(SLOT).format).toBe('analysis');
        expect(mockGenerateArticle.mock.calls[0][0].format).toMatchObject({ id: 'analysis', label: 'News analysis' });
        expect(mockReviewArticle.mock.calls[0][0].format).toMatchObject({ id: 'analysis' });
    });

    it('differs from the previous article of its theme, an older one counting as an analysis', async () => {
        published('2026-07-27', 'industry-news', 'An Older Industry Story From July');
        published('2026-07-29', 'recruitment', 'A Recruiting Checklist for July', { format: 'checklist' });

        await run();

        expect(mockPosts.get(SLOT).format).toBe('checklist');
    });

    it('keeps a story led by a Federal Register notice an analysis, after an analysis', async () => {
        published('2026-07-27', 'industry-news', 'An Older Industry Analysis From July', { format: 'analysis' });

        await run('12:30:00', researchFetch(undefined, { type: 'Notice' }));

        expect(mockPosts.get(SLOT).format).toBe('analysis');
    });

    it('is never an analysis for an article about SafeHaul, and moves on from its previous one', async () => {
        published('2026-07-31', 'safehaul-education', 'How Electronic Signatures Close a Hiring File', { format: 'checklist', featureId: 'edoc-signing' });

        await friday();

        expect(mockPosts.get('2026-08-07_safehaul-education').format).toBe('guide');
    });
});

describe('the headlines and formats a new article differs from', () => {
    // More than 60 days before the run: outside the duplicate window, still among the latest articles.
    const SPRING = '2026-05-01';

    it('are the latest articles\', however old: an older headline\'s pattern is still a failed point', async () => {
        published(SPRING, 'recruitment', FORMULA);
        draftsInTurn(draftArticle({ title: REPEAT }), draftArticle({ title: REVISED }));

        expect((await run()).published).toBe(1);

        const brief = mockGenerateArticle.mock.calls[0][0];
        expect(brief.lastTitles).toEqual([FORMULA]);
        // The duplicate window is still 60 days: the subjects not to repeat leave it out.
        expect(brief.recentTitles).toEqual([]);
        expect(mockGenerateArticle).toHaveBeenCalledTimes(2);
        expect(mockPosts.get(SLOT).editorReview.firstReview.houseRules).toEqual([
            `the headline repeats the pattern of a recent one, "${FORMULA}" (the same words after the colon)`,
        ]);
    });

    it('give a theme its previous article\'s format, however old that article is', async () => {
        published(SPRING, 'industry-news', 'An Industry Checklist From the Spring', { format: 'checklist' });

        await run();

        expect(mockPosts.get(SLOT).format).toBe('guide');
    });

    it('are read before any paid AI request, so a failed read costs no written article', async () => {
        const read = jest.spyOn(store, 'latestPosts').mockImplementation(async () => {
            throw new Error('Firestore unavailable');
        });
        try {
            await run();
            expect(read).toHaveBeenCalled();
            expect(mockGenerateArticle).not.toHaveBeenCalled();
            expect(mockLedger.map((row) => row.outcome)).toEqual(['failed_generation']);
        } finally {
            read.mockRestore();
        }
    });

    it('are read newest first, at most as many as asked, deleted ones included, with no date cutoff', async () => {
        published('2025-11-02', 'recruitment', 'A Recruiting Guide From Last Autumn', { format: 'guide' });
        published('2026-07-29', 'recruitment', 'A Deleted Recruiting Checklist', { format: 'checklist', status: 'deleted' });
        published(SPRING, 'industry-news', 'An Industry Analysis From the Spring');

        expect(await store.latestPosts({ limit: 2 })).toEqual([
            { title: 'A Deleted Recruiting Checklist', theme: 'recruitment', format: 'checklist', publicationDate: '2026-07-29' },
            { title: 'An Industry Analysis From the Spring', theme: 'industry-news', format: null, publicationDate: SPRING },
        ]);
        expect((await store.latestPosts()).map((post) => post.publicationDate)).toEqual(['2026-07-29', SPRING, '2025-11-02']);
    });
});

describe('the capability an article about SafeHaul explains', () => {
    const features = availableFeatures();

    /** Every capability covered once, on the days before Friday, the first in the package longest ago. */
    function coverAll({ from = '2026-07-08', except = null, status = 'published' } = {}) {
        features.forEach((feature, index) => {
            if (feature.id === except) return;
            const date = new Date(Date.parse(`${from}T12:00:00Z`) + index * 86400000).toISOString().slice(0, 10);
            published(date, 'safehaul-education', `How ${feature.name} Works`, { featureId: feature.id, status });
        });
    }

    it('is the one covered least recently, with its cover, given as a subject and an angle', async () => {
        coverAll({ from: '2026-06-01' });

        await friday();

        const post = mockPosts.get('2026-08-07_safehaul-education');
        expect(post.featureId).toBe(features[0].id);
        expect(post.image).toEqual(PRODUCT_COVERS[features[0].id]);
        // Covered once before, so the second angle.
        expect(mockGenerateArticle.mock.calls[0][0].topic).toEqual({
            title: `The SafeHaul capability "${features[0].name}"`,
            angle: expect.stringMatching(/^Follow the work .* do with it in a normal week/),
        });
    });

    it('is one never covered before any covered, deleted articles counting as covered', async () => {
        coverAll({ from: '2026-05-01', except: features[5].id, status: 'deleted' });

        await friday();

        expect(mockPosts.get('2026-08-07_safehaul-education').featureId).toBe(features[5].id);
    });

    it('is not guessed when the history cannot be read: the run says so and the day passes on', async () => {
        const read = jest.spyOn(store, 'featureCoverage').mockRejectedValue(new Error('firestore down'));
        const quiet = jest.spyOn(console, 'error').mockImplementation(() => {});
        let summary;
        try {
            summary = await friday();
        } finally {
            read.mockRestore();
            quiet.mockRestore();
        }

        expect(summary.results.map((entry) => [entry.outcome, entry.detail])).toEqual([
            ['skipped_no_sources', 'The capability history could not be read, so no capability was chosen.'],
        ]);
        expect(rowOf('skipped_no_sources').stage).toBe('sourcing');
        expect(mockGenerateArticle).not.toHaveBeenCalled();
        expect(mockDays.size).toBe(0);
    });

    it('is none when every capability was covered in the last 30 days: the day passes on, nothing written', async () => {
        coverAll({ from: '2026-07-10' });

        const summary = await friday();

        expect(summary.results.map((entry) => [entry.slot.themeId, entry.outcome, entry.detail])).toEqual([
            ['safehaul-education', 'skipped_all_duplicates', 'every capability was covered in the last 30 days'],
        ]);
        expect(mockGenerateArticle).not.toHaveBeenCalled();
        expect(mockDays.size).toBe(0);
        // 08:30: industry news is offered the Friday.
        expect((await friday('13:30:00')).results.map((entry) => entry.slot.themeId)).toEqual(['industry-news']);
    });
});

describe('excerpts and meta descriptions', () => {
    it('are stored whole, cut at a sentence or a word, never mid-word', async () => {
        const sentence = 'Carriers that file driver medical cards by mail have until June to move every driver in the fleet to the new upload process online.';
        const meta = 'The agency has revised what carriers must retain to show hours-of-service compliance and what fleets '
            + 'should do next about the tool limits that apply to their compliance checks';
        // What the plain cut at 165 used to store.
        expect(meta.slice(0, 165).endsWith('their complia')).toBe(true);
        draftsInTurn(draftArticle({ excerpt: `${sentence} ${sentence} ${sentence} ${sentence}`, metaDescription: meta }));

        await run();

        const post = mockPosts.get(SLOT);
        // Two of the 131-character sentences fit in 320; a third would not.
        expect(post.excerpt).toBe(`${sentence} ${sentence}`);
        expect(post.seo.metaDescription).toBe('The agency has revised what carriers must retain to show hours-of-service compliance and what fleets '
            + 'should do next about the tool limits that apply to their…');
        expect(post.seo.openGraph.description).toBe(post.seo.metaDescription);
    });
});
