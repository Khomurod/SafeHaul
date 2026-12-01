/**
 * `replaceArticleImages` itself (`blog/imageBackfill.js`): Super Admin only; a
 * check needs no fresh sign-in and writes nothing, a round needs a recent one;
 * one round at a time; and each round leaves a value-free audit record.
 *
 * Firestore is the data-cleanup suites' in-memory double; the image-source
 * keys, the rate limiter and the AI router are replaced. Every account and
 * article below is made up.
 */
jest.mock('firebase-functions/v2/https', () => require('./dataCleanup.support').httpsMock());
jest.mock('../../firebaseAdmin', () => require('./dataCleanup.support').world.firebaseAdmin);
const mockReadAllMediaCredentials = jest.fn();
jest.mock('../../blog/media/credentials', () => ({ readAllMediaCredentials: (...args) => mockReadAllMediaCredentials(...args) }));
const mockCheckRateLimit = jest.fn();
jest.mock('../../shared/rateLimiter', () => ({ checkRateLimit: (...args) => mockCheckRateLimit(...args) }));
const mockRunAiTask = jest.fn();
jest.mock('../../ai/router/router', () => ({ runAiTask: (...args) => mockRunAiTask(...args) }));

const { onCall } = require('firebase-functions/v2/https');
const { world, request, SUPER_ADMIN } = require('./dataCleanup.support');
const { article, seed } = require('./blogBackfill.support');
const { replaceArticleImages } = require('../../blog/imageBackfill');
const replaceImages = require('../../blog/backfill/replaceImages');

const TITLE = 'Recruiting Analytics: What It Does and Where It Stops';
const posts = () => [
    article('2026-08-02_safehaul-education', { title: TITLE }),
    article('2026-08-05_safehaul-education', { title: TITLE }),
];
const options = onCall.mock.calls[0][0];

beforeEach(() => {
    seed(world, posts());
    mockReadAllMediaCredentials.mockReset();
    mockReadAllMediaCredentials.mockImplementation(async () => new Map([['pexels', { apiKey: 'k' }]]));
    mockCheckRateLimit.mockReset();
    mockCheckRateLimit.mockImplementation(async () => true);
    mockRunAiTask.mockReset();
});

afterEach(() => jest.restoreAllMocks());

describe('who may ask', () => {
    it.each([
        ['nobody signed in', undefined, 'unauthenticated'],
        ['a company admin', { uid: 'admin-1', token: { roles: { c1: 'company_admin' }, auth_time: Math.floor(Date.now() / 1000) } }, 'permission-denied'],
    ])('refuses %s, a check and a round, without changing an article', async (_label, auth, code) => {
        for (const mode of ['check', 'run']) {
            await expect(replaceArticleImages({ auth, data: { mode } })).rejects.toMatchObject({ code });
        }
        expect(world.writes).toBe(0);
        expect(world.doc('blog_posts/2026-08-02_safehaul-education')).not.toHaveProperty('imageBackfill');
        // Each refusal is on the record, with no article in it.
        expect(world.audit).toHaveLength(2);
        expect(world.audit.every((entry) => entry.result === 'denied' && entry.integration === 'Blog images')).toBe(true);
    });

    it('refuses a mode it does not know', async () => {
        for (const data of [{}, { mode: 'delete' }, { mode: '__proto__' }, null]) {
            await expect(replaceArticleImages(request(data))).rejects.toMatchObject({ code: 'invalid-argument' });
        }
        expect(world.writes).toBe(0);
    });

    it('runs a round only after a recent sign-in; a check does not need one', async () => {
        const stale = { uid: 'owner-uid', token: { globalRole: 'super_admin', auth_time: Math.floor(Date.now() / 1000) - 3600 } };

        await expect(replaceArticleImages(request({ mode: 'run' }, stale)))
            .rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringContaining('REAUTH_REQUIRED') });
        expect(world.writes).toBe(0);

        await expect(replaceArticleImages(request({ mode: 'check' }, stale))).resolves.toMatchObject({ remaining: 2 });
    });

    it('holds a check to the console’s read budget', async () => {
        mockCheckRateLimit.mockImplementation(async () => false);
        await expect(replaceArticleImages(request({ mode: 'check' }))).rejects.toMatchObject({ code: 'resource-exhausted' });
        expect(mockReadAllMediaCredentials).not.toHaveBeenCalled();
    });
});

describe('a check and a round', () => {
    it('checks without writing, and says which keys are set', async () => {
        await expect(replaceArticleImages(request({ mode: 'check' }))).resolves.toEqual({
            mode: 'check', done: false, remaining: 2, covers: 2, photos: 0, total: 2,
            libraries: { pexels: true, unsplash: false },
        });
        expect(world.writes).toBe(0);
        expect(world.audit).toEqual([]);
    });

    it('replaces a round and records it with counts and no value', async () => {
        const result = await replaceArticleImages(request({ mode: 'run' }));

        expect(result).toMatchObject({ mode: 'run', done: true, remaining: 0, replaced: { covers: 2 } });
        expect(world.doc('blog_posts/2026-08-05_safehaul-education')).toMatchObject({ featureId: 'analytics' });
        expect(world.audit).toEqual([expect.objectContaining({
            collection: 'environment_audit_log',
            actorUid: SUPER_ADMIN().uid,
            action: 'update',
            result: 'success',
            integration: 'Blog images',
            setting: 'replace-old-pictures',
            mode: 'run',
            count: 2,
            done: true,
        })]);
        const recorded = JSON.stringify(world.audit);
        for (const value of ['Recruiting', 'staticflickr', '/news/covers/', 'analytics']) expect(recorded).not.toContain(value);
    });

    it('records why a round stopped', async () => {
        world.reset({
            firestore: Object.fromEntries(Array.from({ length: replaceImages.MAX_POSTS_PER_RUN + 1 }, (_, index) => {
                const id = `2026-09-${String(index + 1).padStart(2, '0')}_safehaul-education`;
                return [`blog_posts/${id}`, article(id, { title: TITLE })];
            })),
        });

        await expect(replaceArticleImages(request({ mode: 'run' }))).resolves.toMatchObject({ done: false, stopped: 'batch' });
        expect(world.audit).toEqual([expect.objectContaining({ count: replaceImages.MAX_POSTS_PER_RUN, done: false, reason: 'batch' })]);
    });

    it('reports a failure without its detail, and audits it', async () => {
        jest.spyOn(console, 'error').mockImplementation(() => {});
        // A store that fails mid-round, with an article's words in its message.
        jest.spyOn(world.firebaseAdmin.db, 'runTransaction').mockImplementation(async () => {
            throw new Error(`write failed for ${TITLE}`);
        });

        const failure = replaceArticleImages(request({ mode: 'run' }));

        await expect(failure).rejects.toMatchObject({ code: 'internal' });
        await expect(failure).rejects.not.toMatchObject({ message: expect.stringContaining('Recruiting') });
        expect(world.audit).toEqual([expect.objectContaining({ result: 'failed', mode: 'run', integration: 'Blog images' })]);
    });
});

describe('how it is deployed', () => {
    it('runs one round at a time, inside the 540 s a callable may take', () => {
        expect(options).toMatchObject({ maxInstances: 1, concurrency: 1, timeoutSeconds: 540 });
        expect(replaceImages.TIME_BUDGET_MS).toBeLessThan(options.timeoutSeconds * 1000);
    });
});
