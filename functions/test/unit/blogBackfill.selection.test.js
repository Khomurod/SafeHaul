/**
 * Which older articles get a new picture (`blog/backfill/selection.js`), and
 * which capability an older SafeHaul article explains (`blog/backfill/featureMatch.js`).
 *
 * Selection is by the articles' state alone: a picture the current code chose
 * says so (`image.selection`, or a drawn cover), and an article this job
 * replaced carries `imageBackfill`. Firestore is the in-memory double of the
 * data-cleanup suites; the AI router is replaced.
 */
jest.mock('../../firebaseAdmin', () => require('./dataCleanup.support').world.firebaseAdmin);
const mockRunAiTask = jest.fn();
jest.mock('../../ai/router/router', () => ({ runAiTask: (...args) => mockRunAiTask(...args) }));

const { world } = require('./dataCleanup.support');
const {
    article, flickrImage, pexelsImage, pickedIllustration, seed, aiStandIn, routerFailure,
} = require('./blogBackfill.support');
const {
    REPLACE_REASON, isProductCover, needsNewPicture, scanPosts,
} = require('../../blog/backfill/selection');
const { inferFeature, namedIn } = require('../../blog/backfill/featureMatch');
const { PRODUCT_COVERS, productCoverFor } = require('../../blog/media/productCovers');
const { FALLBACK_IMAGE } = require('../../blog/media/imageProviders');
const knowledgePackage = require('../../ai/knowledge/safehaulCapabilities');

const db = () => world.firebaseAdmin.db;

beforeEach(() => {
    mockRunAiTask.mockReset();
    mockRunAiTask.mockImplementation(aiStandIn());
});

describe('which articles still have a picture chosen the old way', () => {
    it('is any picture without the photo check’s verdict that is not a drawn cover', () => {
        expect(needsNewPicture(article('2026-08-02_industry-news'))).toBe(true);
        // The old code's illustration had no verdict either.
        expect(needsNewPicture(article('2026-08-03_recruitment', { image: { ...FALLBACK_IMAGE } }))).toBe(true);
        // An article that never got a picture.
        expect(needsNewPicture(article('2026-08-04_recruitment', { image: null }))).toBe(true);
    });

    it('leaves what the current code chose: a checked photo, the checked illustration, a cover', () => {
        const checked = { ...pexelsImage(7), selection: { chosen: true, score: 8, reason: 'fits', transactionIds: [] } };
        expect(needsNewPicture(article('2026-11-20_industry-news', { image: checked }))).toBe(false);
        expect(needsNewPicture(article('2026-11-21_industry-news', { image: pickedIllustration() }))).toBe(false);
        expect(needsNewPicture(article('2026-11-22_safehaul-education', {
            image: productCoverFor('edoc-signing'), extra: { featureId: 'edoc-signing' },
        }))).toBe(false);
        expect(isProductCover(PRODUCT_COVERS.overview)).toBe(true);
        expect(isProductCover(FALLBACK_IMAGE)).toBe(false);
    });

    it('leaves an article this job already replaced, whatever its picture says', () => {
        const replaced = article('2026-08-05_industry-news', {
            extra: { imageBackfill: { replacedAt: '2026-12-01T12:00:00.000Z', reason: REPLACE_REASON, outcome: 'photo' } },
        });
        expect(needsNewPicture(replaced)).toBe(false);
        expect(needsNewPicture(null)).toBe(false);
    });
});

describe('reading every article once', () => {
    it('lists the old ones newest first, deleted ones included, and counts them all', async () => {
        seed(world, [
            article('2026-08-01_industry-news'),
            article('2026-08-03_recruitment', { extra: { status: 'deleted' } }),
            article('2026-08-03_industry-news'),
            article('2026-11-20_industry-news', { image: { ...pexelsImage(7), selection: { chosen: true } } }),
            article('2026-08-02_safehaul-education'),
        ]);

        const scan = await scanPosts(db());

        expect(scan.total).toBe(5);
        expect(scan.pending.map((post) => post.id)).toEqual([
            '2026-08-03_recruitment', '2026-08-03_industry-news', '2026-08-02_safehaul-education', '2026-08-01_industry-news',
        ]);
        expect(scan.pending[2]).toEqual({ id: '2026-08-02_safehaul-education', theme: 'safehaul-education', publicationDate: '2026-08-02' });
    });

    it('knows every picture any article shows or showed, and what this job asked of the libraries', async () => {
        seed(world, [
            article('2026-08-01_industry-news', { image: flickrImage('f1') }),
            article('2026-08-02_industry-news', {
                image: { ...pexelsImage(9), selection: { chosen: true } },
                extra: {
                    previousImages: [{ image: flickrImage('f2'), replacedAt: '2026-12-01T12:30:00.000Z', reason: REPLACE_REASON }],
                    imageBackfill: {
                        replacedAt: '2026-12-01T12:30:00.000Z', reason: REPLACE_REASON, outcome: 'photo',
                        libraryRequests: { pexels: 2, unsplash: 3, openverse: 0 }, refused: ['unsplash'],
                    },
                },
            }),
            // Searched once and not changed: its cost still counts.
            article('2026-08-03_industry-news', {
                extra: {
                    imageBackfillAttempts: [{
                        at: '2026-12-01T12:40:00.000Z', libraryRequests: { pexels: 2, unsplash: 0, openverse: 1 }, refused: ['openverse'],
                    }],
                },
            }),
        ]);

        const scan = await scanPosts(db());

        expect(scan.usedImages.map((image) => image.sourceUrl)).toEqual([
            flickrImage('f1').sourceUrl, pexelsImage(9).sourceUrl, flickrImage('f2').sourceUrl,
            flickrImage('2026-08-03_industry-news').sourceUrl,
        ]);
        expect(scan.usage).toEqual([
            { at: Date.parse('2026-12-01T12:30:00.000Z'), requests: { pexels: 2, unsplash: 3, openverse: 0 } },
            { at: Date.parse('2026-12-01T12:40:00.000Z'), requests: { pexels: 2, unsplash: 0, openverse: 1 } },
        ]);
        expect(scan.refusals).toEqual([
            { at: Date.parse('2026-12-01T12:30:00.000Z'), library: 'unsplash' },
            { at: Date.parse('2026-12-01T12:40:00.000Z'), library: 'openverse' },
        ]);
        // An attempt does not take an article off the list.
        expect(scan.pending.map((post) => post.id)).toEqual(['2026-08-03_industry-news', '2026-08-01_industry-news']);
    });

});

describe('which capability an older SafeHaul article explains', () => {
    const features = knowledgePackage.availableFeatures();
    const nameOf = (id) => features.find((feature) => feature.id === id).name;

    it('takes a capability named word for word in the title, whatever its case and punctuation', async () => {
        const title = `${nameOf('cdl-autofill').toUpperCase().replace('-', ' ')}: What It Does and Where It Stops`;
        await expect(inferFeature({ title, excerpt: 'Anything.' }))
            .resolves.toEqual({ featureId: 'cdl-autofill', match: 'title', transactionId: null });
        expect(mockRunAiTask).not.toHaveBeenCalled();
    });

    it('then one named in the summary, when the title names none', async () => {
        await expect(inferFeature({
            title: 'Fewer Phone Calls About Missing Paperwork',
            excerpt: `How ${nameOf('document-management')} keeps a driver's file in one place.`,
        })).resolves.toEqual({ featureId: 'document-management', match: 'summary', transactionId: null });
        expect(mockRunAiTask).not.toHaveBeenCalled();
    });

    it('asks the AI, among the capabilities only, when the title and summary name none', async () => {
        mockRunAiTask.mockImplementation(aiStandIn({ covers: { 'Getting a Signed Offer Back the Same Day': 'edoc-signing' } }));

        const found = await inferFeature({
            title: 'Getting a Signed Offer Back the Same Day',
            excerpt: 'Paper slows hiring.',
            contentBlocks: [
                { type: 'paragraph', text: 'Offers wait in glove boxes. Then they get lost.' },
                { type: 'heading', level: 2, text: 'What changes' },
            ],
        });

        expect(found).toEqual({ featureId: 'edoc-signing', match: 'ai', transactionId: expect.stringMatching(/^txn-/) });
        const [task] = mockRunAiTask.mock.calls[0];
        expect(task.taskType).toBe('article_cover_choice');
        expect(task.outputSchema.properties.featureId.enum).toEqual([...features.map((feature) => feature.id), 'overview']);
        expect(task.inputText).toContain('Opening: Offers wait in glove boxes.');
        expect(task.inputText).toContain('- What changes');
    });

    it('asks the AI when the title names two capabilities, rather than taking the first', async () => {
        const title = `${nameOf('lead-intake')} Meets ${nameOf('bulk-messaging')}`;
        expect(namedIn(title, features).map((feature) => feature.id)).toEqual(['bulk-messaging', 'lead-intake']);
        mockRunAiTask.mockImplementation(aiStandIn({ covers: { [title]: 'bulk-messaging' } }));

        await expect(inferFeature({ title, excerpt: `${nameOf('analytics')} too.` }))
            .resolves.toMatchObject({ featureId: 'bulk-messaging', match: 'ai' });
    });

    it('is overview when the AI places the article on no single capability', async () => {
        await expect(inferFeature({ title: 'Why We Built SafeHaul', excerpt: 'A note on hiring.' }))
            .resolves.toMatchObject({ featureId: 'overview', match: 'ai' });
    });

    it('does not replay the date rotation: the date plays no part', async () => {
        const answers = [];
        for (const publicationDate of ['2026-08-02', '2026-09-14']) {
            answers.push(await inferFeature({ title: nameOf('analytics'), excerpt: 'x', publicationDate }));
        }
        expect(answers.map((found) => found.featureId)).toEqual(['analytics', 'analytics']);
    });

    it('passes the AI’s failure on, so nothing is guessed', async () => {
        mockRunAiTask.mockImplementation(async () => { throw routerFailure(); });
        await expect(inferFeature({ title: 'Why We Built SafeHaul', excerpt: 'x' }))
            .rejects.toMatchObject({ category: 'all_providers_failed' });
    });
});
