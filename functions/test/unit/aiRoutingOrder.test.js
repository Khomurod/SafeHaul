/**
 * The operator-controlled routing order.
 *
 * The property that matters most here is not that a reorder works — it is that
 * *nothing* an operator or a corrupt document can do switches AI off. This
 * module sits in front of every AI request in the platform, and a Cloud
 * Functions deploy reaches Production immediately, so "the config document was
 * malformed and CDL parsing stopped platform-wide" is the failure these tests
 * exist to make impossible.
 *
 * Every degradation case is therefore asserted explicitly, and the last test in
 * the first block sweeps a battery of malformed inputs so a future change
 * cannot introduce a new one quietly.
 */

const mockGet = jest.fn();
const mockSet = jest.fn().mockResolvedValue(undefined);
const mockDoc = jest.fn(() => ({ get: mockGet, set: mockSet }));
const mockCollection = jest.fn(() => ({ doc: mockDoc }));

jest.mock('../../firebaseAdmin', () => ({
    admin: { firestore: { FieldValue: { serverTimestamp: () => 'ts', delete: () => 'delete-field' } } },
    db: { collection: (...args) => mockCollection(...args) },
}));

const {
    COLLECTION,
    ORDER_DOC,
    MAX_STORED_IDS,
    jobOwnOrder,
    loadRoutingOrders,
    orderProviders,
    orderProvidersForJob,
    readProviderOrder,
    readRoutingOrders,
    sanitizeJobOrders,
    sanitizeOrder,
    writeJobProviderOrder,
    writeProviderOrder,
} = require('../../ai/router/order');
const { PROVIDERS, DEFAULT_FALLBACK_ORDER } = require('../../ai/registry/providers');
const { JOBS } = require('../../ai/registry/jobs');

const ids = (providers) => providers.map((provider) => provider.id);

beforeEach(() => {
    jest.clearAllMocks();
    mockSet.mockResolvedValue(undefined);
    // The degradation cases deliberately provoke the module's own warning. It
    // is captured rather than printed so a passing run stays readable.
    jest.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
    jest.restoreAllMocks();
});

describe('orderProviders — degrading to the registry order', () => {
    it('uses the registry order when no document exists', () => {
        // `readProviderOrder` reports an absent document as `[]`.
        expect(ids(orderProviders(PROVIDERS, []))).toEqual(DEFAULT_FALLBACK_ORDER);
    });

    it.each([
        ['undefined', undefined],
        ['null', null],
        ['a string', 'gemini,groq'],
        ['a number', 7],
        ['an object', { gemini: 1 }],
        ['an array of objects', [{ id: 'gemini' }]],
        ['an array of nulls', [null, null]],
        ['an array of empty strings', ['', '   ']],
    ])('uses the registry order when the stored value is %s', (_label, stored) => {
        expect(ids(orderProviders(PROVIDERS, stored))).toEqual(DEFAULT_FALLBACK_ORDER);
    });

    it('never returns an empty list from a non-empty registry, whatever it is given', () => {
        const hostile = [
            undefined, null, false, 0, '', 'gemini', {}, [], [''], [null],
            ['not-a-provider'], ['not-a-provider', 'also-not-one'],
            [{}], [[]], new Array(500).fill('nope'), Symbol.iterator,
        ];

        for (const stored of hostile) {
            const result = orderProviders(PROVIDERS, stored);
            expect(result.length).toBe(PROVIDERS.length);
            expect(new Set(ids(result)).size).toBe(PROVIDERS.length);
        }
    });

    it('returns an empty list only when the registry itself is empty', () => {
        // Defensive: there is no code path that produces this, and if one ever
        // appears the router should fail loudly on "no providers" rather than
        // silently walking a list this function invented.
        expect(orderProviders([], ['gemini'])).toEqual([]);
        expect(orderProviders(null, ['gemini'])).toEqual([]);
    });
});

describe('orderProviders — applying an order', () => {
    it('puts a fully-specified order in exactly that order', () => {
        const wanted = ['mistral', 'anthropic', 'gemini', 'groq', 'openrouter', 'huggingface',
            'cloudflare', 'cerebras', 'sambanova'];

        expect(ids(orderProviders(PROVIDERS, wanted))).toEqual(wanted);
    });

    it('puts Anthropic after the providers an order saved before it existed names', () => {
        // Every order saved before Anthropic was added names the other eight
        // and not Anthropic. It needs no re-save: Anthropic follows them, and an
        // operator can then place it anywhere.
        const savedBefore = ['mistral', 'gemini', 'groq', 'openrouter', 'huggingface',
            'cloudflare', 'cerebras', 'sambanova'];

        expect(ids(orderProviders(PROVIDERS, savedBefore))).toEqual([...savedBefore, 'anthropic']);
        // A partial order: the providers it does not name keep the registry
        // order, in which Anthropic is last.
        expect(ids(orderProviders(PROVIDERS, ['huggingface'])).at(-1)).toBe('anthropic');
    });

    it('promotes a partial order and leaves the rest in registry order', () => {
        const result = ids(orderProviders(PROVIDERS, ['mistral', 'openrouter']));

        expect(result.slice(0, 2)).toEqual(['mistral', 'openrouter']);
        // The remainder keeps its relative registry order rather than being
        // shuffled, so an operator who ranks two providers has not implicitly
        // reordered the other six.
        expect(result.slice(2)).toEqual(
            DEFAULT_FALLBACK_ORDER.filter((id) => id !== 'mistral' && id !== 'openrouter'),
        );
    });

    it('ignores ids that are not in the registry', () => {
        const result = ids(orderProviders(PROVIDERS, ['not-a-provider', 'mistral', 'openai']));

        expect(result[0]).toBe('mistral');
        expect(result).not.toContain('not-a-provider');
        expect(result).not.toContain('openai');
        expect(result).toHaveLength(PROVIDERS.length);
    });

    it('keeps the first occurrence of a repeated id', () => {
        const result = ids(orderProviders(PROVIDERS, ['mistral', 'gemini', 'mistral']));

        expect(result.slice(0, 2)).toEqual(['mistral', 'gemini']);
        expect(result.filter((id) => id === 'mistral')).toHaveLength(1);
        expect(result).toHaveLength(PROVIDERS.length);
    });

    it('returns every registry provider exactly once, whatever the input', () => {
        for (const stored of [
            [], ['gemini'], ['huggingface', 'gemini'], DEFAULT_FALLBACK_ORDER,
            [...DEFAULT_FALLBACK_ORDER].reverse(), ['x', 'gemini', 'x', 'gemini'],
        ]) {
            expect(ids(orderProviders(PROVIDERS, stored)).sort())
                .toEqual([...DEFAULT_FALLBACK_ORDER].sort());
        }
    });

    it('drops a stored id the registry no longer has, and keeps every current provider', () => {
        // GitHub Models was removed from the registry; an order saved while it
        // was listed still names it.
        const result = ids(orderProviders(PROVIDERS, ['github-models', 'huggingface', 'gemini']));

        expect(result.slice(0, 2)).toEqual(['huggingface', 'gemini']);
        expect(result).not.toContain('github-models');
        expect([...result].sort()).toEqual([...DEFAULT_FALLBACK_ORDER].sort());
    });

    it('does not mutate the registry array it was given', () => {
        const before = ids(PROVIDERS);
        orderProviders(PROVIDERS, ['huggingface', 'sambanova']);
        expect(ids(PROVIDERS)).toEqual(before);
    });
});

describe('sanitizeOrder', () => {
    it('keeps only non-empty strings, trimmed', () => {
        expect(sanitizeOrder([' gemini ', '', null, 3, 'groq', {}])).toEqual(['gemini', 'groq']);
    });

    it('caps how much a stored document can hand the router', () => {
        expect(sanitizeOrder(new Array(500).fill('gemini'))).toHaveLength(MAX_STORED_IDS);
    });
});

describe('readProviderOrder', () => {
    it('reads the single document in the server-only collection', async () => {
        mockGet.mockResolvedValue({ exists: true, data: () => ({ providerIds: ['mistral'] }) });

        await expect(readProviderOrder()).resolves.toEqual(['mistral']);
        expect(mockCollection).toHaveBeenCalledWith(COLLECTION);
        expect(mockDoc).toHaveBeenCalledWith(ORDER_DOC);
    });

    it('reports an absent document as no override', async () => {
        mockGet.mockResolvedValue({ exists: false, data: () => undefined });
        await expect(readProviderOrder()).resolves.toEqual([]);
    });

    it('reports a malformed field as no override', async () => {
        mockGet.mockResolvedValue({ exists: true, data: () => ({ providerIds: 'gemini,groq' }) });
        await expect(readProviderOrder()).resolves.toEqual([]);
    });

    it('reports an unreadable document as no override instead of throwing', async () => {
        // This is the case that would otherwise take AI down platform-wide: a
        // rejected read here must not become a rejected AI request.
        mockGet.mockRejectedValue(new Error('permission denied'));
        await expect(readProviderOrder()).resolves.toEqual([]);
    });

    it('survives a document whose data() is missing entirely', async () => {
        mockGet.mockResolvedValue({ exists: true, data: () => null });
        await expect(readProviderOrder()).resolves.toEqual([]);
    });
});

describe('writeProviderOrder', () => {
    it('writes one document, with the actor and a server timestamp', async () => {
        await writeProviderOrder(['mistral', 'gemini'], 'uid-1');

        expect(mockSet).toHaveBeenCalledTimes(1);
        expect(mockSet).toHaveBeenCalledWith({
            providerIds: ['mistral', 'gemini'],
            updatedAt: 'ts',
            updatedBy: 'uid-1',
        }, { merge: true });
    });

    it('sanitizes what it is asked to store', async () => {
        await expect(writeProviderOrder([' mistral ', 5, ''], null)).resolves.toEqual(['mistral']);
        expect(mockSet.mock.calls[0][0].providerIds).toEqual(['mistral']);
        expect(mockSet.mock.calls[0][0].updatedBy).toBeNull();
    });

    it("merges, and leaves every job's own order out of the write", async () => {
        // The Production screen saves only this. Merged and without `byJob`,
        // Firestore keeps every job's order as it is.
        await writeProviderOrder(['mistral'], 'uid-1');

        const [data, options] = mockSet.mock.calls[0];
        expect(data).not.toHaveProperty('byJob');
        expect(options).toEqual({ merge: true });
    });
});

describe("orderProvidersForJob — a job's own order", () => {
    it('walks only the providers the job lists, in its order', () => {
        // Nothing unlisted is appended: who may do this job is the operator's
        // choice, unlike the default order, which keeps everyone behind it.
        expect(ids(orderProvidersForJob(PROVIDERS, ['gemini'], ['groq', 'mistral']))).toEqual(['groq', 'mistral']);
    });

    it.each([
        ['absent', undefined],
        ['null', null],
        ['empty', []],
        ['a string', 'groq,mistral'],
        ['an object', { 0: 'groq' }],
        ['an array of blanks and non-strings', ['', '  ', null, 7, {}]],
        ['only ids the registry does not have', ['github-models', 'openai']],
    ])('walks the default order when the own order is %s', (_label, own) => {
        expect(ids(orderProvidersForJob(PROVIDERS, ['mistral', 'gemini'], own)))
            .toEqual(ids(orderProviders(PROVIDERS, ['mistral', 'gemini'])));
        expect(ids(orderProvidersForJob(PROVIDERS, [], own))).toEqual(DEFAULT_FALLBACK_ORDER);
    });

    it('ignores ids the registry does not have, and keeps the rest in order', () => {
        expect(ids(orderProvidersForJob(PROVIDERS, [], ['github-models', 'mistral', 'gone', 'groq'])))
            .toEqual(['mistral', 'groq']);
    });

    it('keeps a repeated id at its first place, once', () => {
        expect(ids(orderProvidersForJob(PROVIDERS, [], ['groq', 'mistral', 'groq', ' groq '])))
            .toEqual(['groq', 'mistral']);
    });

    it('never returns an empty list from a non-empty registry, whatever it is given', () => {
        const hostile = [undefined, null, false, 0, '', 'groq', {}, [], [''], [null], ['nope'], [[]], new Array(500).fill('x')];
        for (const own of hostile) {
            for (const defaultOrder of hostile) {
                expect(orderProvidersForJob(PROVIDERS, defaultOrder, own).length).toBeGreaterThan(0);
            }
        }
        expect(orderProvidersForJob([], [], ['groq'])).toEqual([]);
        expect(orderProvidersForJob(null, [], ['groq'])).toEqual([]);
    });

    it('does not mutate the registry array it was given', () => {
        const before = ids(PROVIDERS);
        orderProvidersForJob(PROVIDERS, ['huggingface'], ['sambanova', 'groq']);
        expect(ids(PROVIDERS)).toEqual(before);
    });
});

describe('orderProvidersForJob — an own order must still cover its job', () => {
    const job = (id) => JOBS.find((entry) => entry.id === id);

    it('keeps an own order in which one provider can do the whole job', () => {
        // Cerebras cannot read a photo and Groq reads three pages of five, but
        // Gemini does both, so the list is the operator's to keep, as listed.
        expect(ids(orderProvidersForJob(PROVIDERS, [], ['cerebras', 'groq', 'gemini'], job('licence_photo'))))
            .toEqual(['cerebras', 'groq', 'gemini']);
    });

    it.each([
        ['licence_photo', ['cerebras', 'sambanova'], 'none of them reads a photo'],
        ['edoc_fields', ['groq'], 'it reads three pages of the five it can be sent'],
        ['reports', ['huggingface', 'groq'], 'neither reads five pages at once'],
        ['blog', ['cloudflare'], 'it has no long context'],
    ])('drops a %s order of %p, as %s', (jobId, own) => {
        expect(ids(orderProvidersForJob(PROVIDERS, ['mistral'], own, job(jobId))))
            .toEqual(ids(orderProviders(PROVIDERS, ['mistral'])));
        expect(jobOwnOrder(PROVIDERS, own, job(jobId))).toBeNull();
    });

    it('asks nothing of the providers without a job', () => {
        expect(ids(orderProvidersForJob(PROVIDERS, [], ['cerebras']))).toEqual(['cerebras']);
    });
});

describe('jobOwnOrder', () => {
    it('is the registry ids an own order names, or null when it names none', () => {
        expect(jobOwnOrder(PROVIDERS, ['groq', 'gone', 'groq', 'gemini'])).toEqual(['groq', 'gemini']);
        for (const none of [undefined, null, [], ['gone'], 'groq']) {
            expect(jobOwnOrder(PROVIDERS, none)).toBeNull();
        }
    });

    it('is null for an own order that no longer covers its job', () => {
        const licence = JOBS.find((entry) => entry.id === 'licence_photo');
        expect(jobOwnOrder(PROVIDERS, ['groq', 'gemini'], licence)).toEqual(['groq', 'gemini']);
        expect(jobOwnOrder(PROVIDERS, ['groq'], licence)).toBeNull();
    });
});

describe('sanitizeJobOrders', () => {
    it('keeps each known job with a plausible list', () => {
        expect(sanitizeJobOrders({ licence_photo: [' groq ', 'gemini'], blog: ['mistral'] }))
            .toEqual({ licence_photo: ['groq', 'gemini'], blog: ['mistral'] });
    });

    it('leaves behind keys that name no job, and lists with nothing in them', () => {
        expect(sanitizeJobOrders({
            licence: ['groq'], 'byJob.licence_photo': ['groq'], reports: [], blog: 'mistral', edoc_fields: [null, ''],
        })).toEqual({});
    });

    it.each([
        ['undefined', undefined], ['null', null], ['a string', 'licence_photo'],
        ['a number', 4], ['an array', [['groq']]],
    ])('reads %s as no job orders', (_label, value) => {
        expect(sanitizeJobOrders(value)).toEqual({});
    });

    it('reads only its own keys, never an inherited one', () => {
        const inherited = Object.create({ licence_photo: ['groq'] });
        expect(sanitizeJobOrders(inherited)).toEqual({});
        expect(sanitizeJobOrders(JSON.parse('{"__proto__": {"blog": ["groq"]}}'))).toEqual({});
    });

    it('caps how much one job can hand the router', () => {
        expect(sanitizeJobOrders({ blog: new Array(500).fill('groq') }).blog).toHaveLength(MAX_STORED_IDS);
    });
});

describe('readRoutingOrders', () => {
    it('reads the default order and every job order from the one document, once', async () => {
        mockGet.mockResolvedValue({
            exists: true,
            data: () => ({ providerIds: ['mistral'], byJob: { licence_photo: ['groq'], unknown_job: ['gemini'] } }),
        });

        await expect(readRoutingOrders()).resolves.toEqual({
            providerIds: ['mistral'],
            byJob: { licence_photo: ['groq'] },
        });
        expect(mockGet).toHaveBeenCalledTimes(1);
        expect(mockCollection).toHaveBeenCalledWith(COLLECTION);
        expect(mockDoc).toHaveBeenCalledWith(ORDER_DOC);
    });

    it('reports an absent document as no override for anyone', async () => {
        mockGet.mockResolvedValue({ exists: false, data: () => undefined });
        await expect(readRoutingOrders()).resolves.toEqual({ providerIds: [], byJob: {} });
    });

    it('reads a document saved before job orders existed', async () => {
        mockGet.mockResolvedValue({ exists: true, data: () => ({ providerIds: ['groq', 'gemini'] }) });
        await expect(readRoutingOrders()).resolves.toEqual({ providerIds: ['groq', 'gemini'], byJob: {} });
    });

    it('reports a malformed job map as no job orders, keeping the default order', async () => {
        mockGet.mockResolvedValue({ exists: true, data: () => ({ providerIds: ['groq'], byJob: ['licence_photo'] }) });
        await expect(readRoutingOrders()).resolves.toEqual({ providerIds: ['groq'], byJob: {} });
    });

    it('reports an unreadable document as no override instead of throwing', async () => {
        mockGet.mockRejectedValue(new Error('permission denied'));
        await expect(readRoutingOrders()).resolves.toEqual({ providerIds: [], byJob: {} });
        expect(console.warn).toHaveBeenCalled();
    });

    it('still gives readProviderOrder the default order alone', async () => {
        mockGet.mockResolvedValue({ exists: true, data: () => ({ providerIds: ['mistral'], byJob: { blog: ['groq'] } }) });
        await expect(readProviderOrder()).resolves.toEqual(['mistral']);
    });
});

describe('loadRoutingOrders', () => {
    it('throws when the document cannot be read, for a save that must not guess', async () => {
        mockGet.mockRejectedValue(new Error('unavailable'));
        await expect(loadRoutingOrders()).rejects.toThrow('unavailable');
    });
});

describe('writeJobProviderOrder', () => {
    it("writes the job's entry only, as a nested map, merged", async () => {
        await expect(writeJobProviderOrder('licence_photo', ['groq', 'gemini'], 'uid-1'))
            .resolves.toEqual(['groq', 'gemini']);

        expect(mockSet).toHaveBeenCalledTimes(1);
        // Exactly this, so neither `providerIds` nor another job's entry is in
        // the write: Firestore's merge then changes `byJob.licence_photo` alone.
        expect(mockSet).toHaveBeenCalledWith({
            byJob: { licence_photo: ['groq', 'gemini'] },
            updatedAt: 'ts',
            updatedBy: 'uid-1',
        }, { merge: true });
    });

    it.each([['null', null], ['an empty list', []], ['a list of blanks', ['', ' ']]])(
        'deletes the job\'s entry when given %s, so the job walks the default order',
        async (_label, providerIds) => {
            await expect(writeJobProviderOrder('blog', providerIds, null)).resolves.toBeNull();
            expect(mockSet).toHaveBeenCalledWith({
                byJob: { blog: 'delete-field' },
                updatedAt: 'ts',
                updatedBy: null,
            }, { merge: true });
        },
    );

    it('sanitizes what it is asked to store', async () => {
        await expect(writeJobProviderOrder('reports', [' groq ', 5, ''], 'uid-1')).resolves.toEqual(['groq']);
        expect(mockSet.mock.calls[0][0].byJob).toEqual({ reports: ['groq'] });
    });

    it.each(['licence', '', '__proto__', 'byJob.licence_photo', null, 7])(
        'refuses a job that does not exist (%p) and writes nothing',
        async (jobId) => {
            await expect(writeJobProviderOrder(jobId, ['groq'], 'uid-1')).rejects.toThrow('Unknown AI job');
            expect(mockSet).not.toHaveBeenCalled();
        },
    );

    it('accepts every job in the table', async () => {
        for (const job of JOBS) await writeJobProviderOrder(job.id, ['gemini'], null);
        expect(mockSet.mock.calls.map(([data]) => Object.keys(data.byJob))).toEqual(JOBS.map((job) => [job.id]));
    });
});
