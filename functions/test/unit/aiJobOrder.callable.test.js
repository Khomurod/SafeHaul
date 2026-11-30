/**
 * `setAiJobProviderOrder`, and the job orders `listAiProviders` reports.
 *
 * A job's own order decides who may do that job at all, so the callable is
 * guarded and audited exactly as the default order's is (`setAiProviderPriority`)
 * and refuses a list it would have to shorten: an unknown, repeated or unsuitable
 * provider rejects the whole write.
 *
 * The property the feature would be dangerous without is proven here through
 * both callables: the one routing document has two writers, and neither undoes
 * the other. The Production screen saves only the default order, and keeps
 * saving it after this ships. The Firestore double merges as Firestore does (a
 * nested map key by key, a delete sentinel at any depth) and replaces the whole
 * document when a write does not ask to merge.
 *
 * Uses the `aiCredentials` harness. No real credential appears anywhere.
 */

jest.mock('firebase-functions/v2/https', () => require('./aiCredentials.support').httpsMock());
jest.mock('../../firebaseAdmin', () => require('./aiCredentials.support').firebaseAdminMock());
jest.mock('../../shared/rateLimiter', () => require('./aiCredentials.support').rateLimiterMock());
jest.mock('../../ai/tasks/healthCheck', () => require('./aiCredentials.support').healthCheckMock());
jest.mock('@google-cloud/secret-manager', () => require('./aiCredentials.support').secretManagerMock());

const { checkRateLimit } = require('../../shared/rateLimiter');
const routingOrder = require('../../ai/router/order');
const { AUDIT_COLLECTION } = require('../../environmentVault/audit');
const { DEFAULT_FALLBACK_ORDER, PROVIDERS } = require('../../ai/registry/providers');
const { JOBS, canDoJob } = require('../../ai/registry/jobs');
const {
    SUPER_ADMIN, mockAuditWrites, mockConfigDocs, requestOf, resetCredentialState,
} = require('./aiCredentials.support');

const callables = require('../../ai/callables');

const ORDER_PATH = `${routingOrder.COLLECTION}/${routingOrder.ORDER_DOC}`;
const stored = () => mockConfigDocs.get(ORDER_PATH);
const auditRows = () => mockAuditWrites
    .filter((write) => write.collection === AUDIT_COLLECTION)
    .map((write) => write.row);
const setJob = (jobId, providerIds, auth) => callables.setAiJobProviderOrder(requestOf({ jobId, providerIds }, auth));
const setDefault = (providerIds) => callables.setAiProviderPriority(requestOf({ providerIds }));
const capableOf = (jobId) => PROVIDERS
    .filter((provider) => canDoJob(provider, JOBS.find((job) => job.id === jobId)))
    .map((provider) => provider.id);

beforeEach(() => {
    resetCredentialState();
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
    console.warn.mockRestore();
    console.error.mockRestore();
});

describe('authorization', () => {
    const nowSeconds = () => Math.floor(Date.now() / 1000);

    it.each([
        ['an unauthenticated caller', null, 'unauthenticated'],
        ['an ordinary user', { uid: 'u1', token: { auth_time: nowSeconds() } }, 'permission-denied'],
        ['a company admin', { uid: 'u2', token: { roles: { 'company-1': 'company_admin' }, auth_time: nowSeconds() } }, 'permission-denied'],
    ])('refuses %s and writes nothing', async (_label, auth, code) => {
        await expect(setJob('licence_photo', ['groq'], auth)).rejects.toMatchObject({ code });
        expect(stored()).toBeUndefined();
    });

    it('requires recent authentication, with the contract the frontend keys off', async () => {
        const stale = { uid: 'sa1', token: { globalRole: 'super_admin', auth_time: nowSeconds() - (16 * 60) } };
        await expect(setJob('licence_photo', ['groq'], stale)).rejects.toMatchObject({
            code: 'failed-precondition',
            message: expect.stringContaining('REAUTH_REQUIRED'),
        });
        expect(stored()).toBeUndefined();
    });

    it('spends the mutate budget, and fails closed when it is spent', async () => {
        checkRateLimit.mockResolvedValue(false);

        await expect(setJob('licence_photo', ['groq'])).rejects.toMatchObject({ code: 'resource-exhausted' });

        expect(checkRateLimit).toHaveBeenCalledWith('envvault_mutate_sa1', 10, 300, 'closed');
        expect(stored()).toBeUndefined();
    });

    it('records a value-free denial naming which order was refused', async () => {
        await expect(setJob('reports', ['groq'], { uid: 'u1', token: { auth_time: nowSeconds() } }))
            .rejects.toMatchObject({ code: 'permission-denied' });

        expect(auditRows()).toEqual([expect.objectContaining({
            action: 'update', result: 'denied', reason: 'not-super-admin', setting: 'routing-order:reports',
        })]);
    });

    it('names an unknown job as unknown in a denial, never the string it was sent', async () => {
        await expect(setJob('x'.repeat(40), ['groq'], null)).rejects.toMatchObject({ code: 'unauthenticated' });

        expect(auditRows()[0].setting).toBe('routing-order:unknown');
    });
});

describe('validation', () => {
    it.each([['an unknown id', 'licence'], ['a missing id', undefined], ['a number', 5], ['an inherited name', 'constructor']])(
        'refuses %s for the job', async (_label, jobId) => {
            await expect(setJob(jobId, ['groq'])).rejects.toMatchObject({ code: 'invalid-argument', message: 'Unknown AI job.' });
            expect(stored()).toBeUndefined();
        },
    );

    it.each([['a string', 'groq,gemini'], ['an object', { 0: 'groq' }], ['a number', 3], ['nothing', undefined]])(
        'refuses %s as the order', async (_label, providerIds) => {
            await expect(setJob('licence_photo', providerIds)).rejects.toMatchObject({ code: 'invalid-argument' });
            expect(stored()).toBeUndefined();
        },
    );

    it('refuses an empty list rather than reading it as "nobody" or as the default', async () => {
        await expect(setJob('licence_photo', [])).rejects.toMatchObject({
            code: 'invalid-argument',
            message: expect.stringContaining('null'),
        });
        expect(stored()).toBeUndefined();
    });

    it('refuses a list longer than the registry', async () => {
        await expect(setJob('blog', [...DEFAULT_FALLBACK_ORDER, 'gemini'])).rejects.toMatchObject({ code: 'invalid-argument' });
    });

    it.each([['an id not in the registry', 'openai'], ['a removed provider', 'github-models'], ['a non-string', 4], ['null', null]])(
        'refuses %s rather than dropping it', async (_label, unknown) => {
            await expect(setJob('reports', ['groq', unknown])).rejects.toMatchObject({
                code: 'invalid-argument',
                message: 'That order names a provider that does not exist.',
            });
            expect(stored()).toBeUndefined();
        },
    );

    it('refuses a repeated provider', async () => {
        await expect(setJob('reports', ['groq', 'gemini', 'groq'])).rejects.toMatchObject({
            code: 'invalid-argument',
            message: 'That order lists the same provider twice.',
        });
        expect(stored()).toBeUndefined();
    });

    it.each([
        ['licence_photo', 'cerebras', 'Cerebras', 'image understanding'],
        ['company_documents', 'sambanova', 'SambaNova', 'image understanding'],
        ['edoc_fields', 'cloudflare', 'Cloudflare', 'image understanding'],
        ['blog', 'cloudflare', 'Cloudflare', 'long context'],
    ])('refuses a provider that cannot do %s, naming it (%s)', async (jobId, providerId, name, lacking) => {
        const error = await setJob(jobId, ['gemini', providerId]).catch((thrown) => thrown);

        expect(error).toMatchObject({ code: 'invalid-argument' });
        expect(error.message).toContain(name);
        expect(error.message).toContain(JOBS.find((job) => job.id === jobId).label);
        expect(error.message).toContain(lacking);
        expect(stored()).toBeUndefined();
    });

    it.each([
        ['edoc_fields', ['groq']],
        ['reports', ['huggingface', 'groq']],
        ['licence_photo', ['huggingface']],
        ['company_documents', ['groq', 'huggingface']],
    ])('refuses a %s order in which no provider reads its largest request (%p)', async (jobId, providerIds) => {
        // Groq reads three pages at once and Hugging Face one, and these jobs are
        // sent up to five: such an order would fail every longer document that
        // the default order serves.
        const error = await setJob(jobId, providerIds).catch((thrown) => thrown);

        expect(error).toMatchObject({ code: 'invalid-argument' });
        expect(error.message).toContain(JOBS.find((job) => job.id === jobId).label);
        expect(error.message).toContain('5 pages');
        // It names who would do, and not the providers that would not.
        for (const able of ['Google Gemini', 'Mistral', 'OpenRouter']) expect(error.message).toContain(able);
        for (const unable of ['Groq', 'Hugging Face', 'Cerebras']) expect(error.message).not.toContain(unable);
        expect(stored()).toBeUndefined();
    });

    it('accepts a provider that reads fewer pages beside one that reads them all', async () => {
        await expect(setJob('edoc_fields', ['groq', 'huggingface', 'gemini']))
            .resolves.toMatchObject({ ownOrder: ['groq', 'huggingface', 'gemini'] });
    });

    it.each(JOBS.map((job) => [job.id]))('accepts every provider that can do %s, in any order', async (jobId) => {
        const capable = [...capableOf(jobId)].reverse();
        await expect(setJob(jobId, capable)).resolves.toMatchObject({ ownOrder: capable, saved: true });
    });
});

describe('saving a job order', () => {
    it('stores the job\'s list in the one routing document, with who saved it', async () => {
        await setJob('licence_photo', ['groq', 'gemini']);

        expect(stored()).toEqual({
            byJob: { licence_photo: ['groq', 'gemini'] },
            updatedAt: '__ts__',
            updatedBy: 'sa1',
        });
        expect([...mockConfigDocs.keys()].filter((key) => key.startsWith(`${routingOrder.COLLECTION}/`)))
            .toEqual([ORDER_PATH]);
    });

    it('returns the job\'s own order and the order its tasks now walk', async () => {
        await expect(setJob('reports', ['mistral', 'groq'])).resolves.toEqual({
            jobId: 'reports',
            ownOrder: ['mistral', 'groq'],
            effectiveOrder: ['mistral', 'groq'],
            saved: true,
        });
    });

    it('clears it with null, and returns the default order as the walk', async () => {
        await setDefault(['mistral']);
        await setJob('reports', ['groq', 'gemini']);

        await expect(setJob('reports', null)).resolves.toEqual({
            jobId: 'reports',
            ownOrder: null,
            effectiveOrder: ['mistral', ...DEFAULT_FALLBACK_ORDER.filter((id) => id !== 'mistral')],
            saved: true,
        });
        expect(stored().byJob).toEqual({});
        expect(stored().providerIds).toEqual(['mistral']);
    });

    it('clears a job that never had an order without error', async () => {
        await expect(setJob('blog', null)).resolves.toMatchObject({ ownOrder: null, effectiveOrder: DEFAULT_FALLBACK_ORDER });
    });

    it('writes an audit record naming the job and the order, and no value', async () => {
        await setJob('licence_photo', ['groq', 'gemini']);

        expect(auditRows()).toEqual([expect.objectContaining({
            actorUid: 'sa1',
            action: 'update',
            result: 'success',
            integration: 'AI providers',
            setting: 'routing-order:licence_photo',
            entryCount: 2,
            providerOrder: 'groq,gemini',
            reason: null,
        })]);
    });

    it('audits a clear as a return to the default order', async () => {
        await setJob('blog', null);

        expect(auditRows()).toEqual([expect.objectContaining({
            result: 'success', setting: 'routing-order:blog', entryCount: 0, providerOrder: null, reason: 'default-order',
        })]);
    });

    it('writes nothing when the document cannot be read first', async () => {
        const read = jest.spyOn(routingOrder, 'loadRoutingOrders').mockRejectedValue(new Error('unavailable'));
        try {
            await expect(setJob('licence_photo', ['gemini'])).rejects.toMatchObject({ code: 'internal' });
            expect(stored()).toBeUndefined();
            expect(auditRows().filter((row) => row.result === 'success')).toEqual([]);
        } finally {
            read.mockRestore();
        }
    });
});

describe('the default order and the job orders never undo each other', () => {
    it('saving the default order, as the Production screen does, keeps every job order', async () => {
        await setJob('licence_photo', ['groq', 'gemini']);
        await setJob('blog', ['mistral']);

        await setDefault(['mistral', 'gemini']);

        expect(stored().providerIds).toEqual(['mistral', 'gemini']);
        expect(stored().byJob).toEqual({ licence_photo: ['groq', 'gemini'], blog: ['mistral'] });
    });

    it('saving a job order keeps the default order and every other job order', async () => {
        await setDefault(['openrouter']);
        await setJob('reports', ['mistral']);

        await setJob('edoc_fields', ['mistral', 'gemini']);

        expect(stored().providerIds).toEqual(['openrouter']);
        expect(stored().byJob).toEqual({ reports: ['mistral'], edoc_fields: ['mistral', 'gemini'] });
    });

    it('replacing one job order replaces that list whole, not merged into the old one', async () => {
        await setJob('licence_photo', ['groq', 'gemini', 'mistral']);
        await setJob('licence_photo', ['openrouter']);

        expect(stored().byJob.licence_photo).toEqual(['openrouter']);
    });

    it('clearing one job leaves the others and the default order', async () => {
        await setDefault(['groq']);
        await setJob('licence_photo', ['mistral']);
        await setJob('blog', ['cerebras']);

        await setJob('licence_photo', null);

        expect(stored().providerIds).toEqual(['groq']);
        expect(stored().byJob).toEqual({ blog: ['cerebras'] });
    });
});

describe('listAiProviders reports the jobs', () => {
    const list = () => callables.listAiProviders(requestOf({}));
    const jobOf = (result, jobId) => result.routing.jobs.find((job) => job.id === jobId);

    it('adds the jobs beside what it already returned, and changes nothing else', async () => {
        const result = await list();

        expect(Object.keys(result).sort()).toEqual(['generatedAt', 'providers', 'routing', 'telemetry']);
        expect(Object.keys(result.routing).sort()).toEqual(['jobs', 'lanes', 'order', 'usingDefaultOrder']);
        expect(result.routing.order).toEqual(DEFAULT_FALLBACK_ORDER);
        expect(result.routing.usingDefaultOrder).toBe(true);
        expect(result.providers.map((row) => row.id)).toEqual(DEFAULT_FALLBACK_ORDER);
    });

    it('describes every job: what it covers and needs, and who can do it', async () => {
        const result = await list();

        expect(result.routing.jobs.map((job) => job.id)).toEqual(JOBS.map((job) => job.id));
        for (const job of JOBS) {
            expect(jobOf(result, job.id)).toEqual({
                id: job.id,
                label: job.label,
                description: job.description,
                taskTypes: [...job.taskTypes],
                needs: job.needs,
                capabilities: [...job.capabilities],
                maxPages: job.maxPages,
                capableProviderIds: capableOf(job.id),
                maxPagesProviderIds: expect.any(Array),
                ownOrder: null,
                effectiveOrder: DEFAULT_FALLBACK_ORDER,
            });
        }
        const licence = jobOf(result, 'licence_photo').capableProviderIds;
        expect(licence).toEqual(expect.arrayContaining(['gemini', 'groq', 'mistral', 'openrouter', 'huggingface']));
        for (const textOnly of ['cloudflare', 'cerebras', 'sambanova']) expect(licence).not.toContain(textOnly);
        expect(jobOf(result, 'blog').capableProviderIds).not.toContain('cloudflare');
    });

    it('says how many pages a job is sent at once, and who reads that many', async () => {
        const result = await list();

        for (const jobId of ['licence_photo', 'reports', 'company_documents', 'edoc_fields']) {
            const job = jobOf(result, jobId);
            expect(job.maxPages).toBe(5);
            // Groq reads three pages at once and Hugging Face one, so an own
            // order needs one of the others beside them.
            expect(job.maxPagesProviderIds).toEqual(expect.arrayContaining(['gemini', 'mistral', 'openrouter']));
            expect(job.maxPagesProviderIds).not.toContain('groq');
            expect(job.maxPagesProviderIds).not.toContain('huggingface');
            expect(job.capableProviderIds).toEqual(expect.arrayContaining(job.maxPagesProviderIds));
        }
        expect(jobOf(result, 'blog')).toMatchObject({ maxPages: 0, maxPagesProviderIds: capableOf('blog') });
    });

    it("reports a job's own order as its walk, and leaves the others on the default order", async () => {
        await setDefault(['mistral']);
        await setJob('licence_photo', ['groq', 'gemini']);

        const result = await list();

        expect(jobOf(result, 'licence_photo')).toMatchObject({ ownOrder: ['groq', 'gemini'], effectiveOrder: ['groq', 'gemini'] });
        expect(jobOf(result, 'reports')).toMatchObject({ ownOrder: null, effectiveOrder: result.routing.order });
        expect(result.routing.order[0]).toBe('mistral');
        // The default order's own report is unchanged by a job order.
        expect(result.routing.usingDefaultOrder).toBe(false);
        expect(result.providers.map((row) => row.id)).toEqual(result.routing.order);
    });

    it('reads a stored job order naming no current provider as no own order', async () => {
        mockConfigDocs.set(ORDER_PATH, { byJob: { reports: ['github-models'], unknown_job: ['groq'] } });

        const result = await list();

        expect(jobOf(result, 'reports')).toMatchObject({ ownOrder: null, effectiveOrder: DEFAULT_FALLBACK_ORDER });
        expect(result.routing.jobs.map((job) => job.id)).not.toContain('unknown_job');
    });

    it('still answers a super admin with no recent sign-in, as a read', async () => {
        const stale = { ...SUPER_ADMIN, token: { ...SUPER_ADMIN.token, auth_time: SUPER_ADMIN.token.auth_time - (60 * 60) } };
        await expect(callables.listAiProviders(requestOf({}, stale))).resolves.toHaveProperty('routing.jobs');
    });
});
