/**
 * The router walks each task's job order: a job's own order when the operator
 * set one (only the providers it lists), otherwise the default order.
 *
 * Uses the `aiRouter` harness, with a Firestore double whose routing document
 * answers what each test stores, so the stored document is read the way it is
 * in production: one read, through `order.js`, for every task.
 */
const mockOrderRead = jest.fn();

jest.mock('../../firebaseAdmin', () => ({
    ...require('./aiRouter.support').firebaseAdminMock(),
    db: { collection: () => ({ add: jest.fn(), doc: () => ({ set: jest.fn(), get: mockOrderRead }) }) },
}));
jest.mock('../../ai/telemetry/record', () => require('./aiRouter.support').telemetryMock());
jest.mock('../../ai/credentials/store', () => require('./aiRouter.support').credentialsStoreMock());
jest.mock('../../ai/providers', () => require('./aiRouter.support').providersMock());

const { runAiTask, describeRouting } = require('../../ai/router/router');
const { AiError } = require('../../ai/router/errors');
const { CAPABILITIES } = require('../../ai/registry/capabilities');
const { DEFAULT_FALLBACK_ORDER } = require('../../ai/registry/providers');
const { JOBS, TASK_NEEDS, jobForTaskType } = require('../../ai/registry/jobs');
const { TASK_TYPES, PRIVACY, defineTask } = require('../../ai/tasks/contract');
const {
    mockRecordTelemetry, mockStore, mockExecute, allConfigured, resetAiRouterState,
} = require('./aiRouter.support');

const PAGE = 'data:image/png;base64,AAAA';

/** A task of this type, asking what its module asks for (a page when it reads one). */
function taskOf(taskType) {
    const needs = TASK_NEEDS[taskType] || [];
    const reads = needs.includes(CAPABILITIES.VISION);
    return defineTask({
        taskType,
        capabilities: needs.length > 0 ? needs : [CAPABILITIES.TEXT, CAPABILITIES.STRUCTURED_JSON],
        inputText: 'Read this.',
        images: reads ? [{ dataUrl: PAGE }] : null,
        privacy: reads ? PRIVACY.RESTRICTED : PRIVACY.PUBLIC,
    });
}

function storeRouting(data) {
    mockOrderRead.mockResolvedValue({ exists: true, data: () => data });
}

/** The providers asked, in order, each once however many of its versions were tried. */
function providersAsked() {
    return mockExecute.mock.calls.map((call) => call[0])
        .filter((providerId, index, all) => providerId !== all[index - 1]);
}

function everyoneFails() {
    mockExecute.mockImplementation(async (providerId) => {
        throw new AiError('provider_unavailable', 'down', { providerId });
    });
}

/**
 * Only Hugging Face, last in the default order, answers: the whole walk is
 * still seen, without its one safe retry waiting out a backoff in every test.
 */
function onlyHuggingFaceAnswers() {
    mockExecute.mockImplementation(async (providerId) => {
        if (providerId === 'huggingface') return { text: 'ok', model: 'h' };
        throw new AiError('provider_unavailable', 'down', { providerId });
    });
}

beforeEach(() => {
    resetAiRouterState();
    mockOrderRead.mockResolvedValue({ exists: false });
    jest.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
    jest.restoreAllMocks();
});

const JOB_TASK_TYPES = JOBS.flatMap((job) => job.taskTypes.map((taskType) => [taskType, job.id]));

describe("each job's own order", () => {
    it.each(JOB_TASK_TYPES)('%s (%s) is tried with only the providers its job lists, in order', async (taskType, jobId) => {
        storeRouting({ providerIds: ['gemini'], byJob: { [jobId]: ['openrouter', 'mistral'] } });
        everyoneFails();

        await expect(runAiTask(taskOf(taskType))).rejects.toMatchObject({ category: 'all_providers_failed' });

        // Gemini leads the default order and is never asked: a job's own order
        // is the operator's list of who may do it, not a head start.
        expect(providersAsked()).toEqual(['openrouter', 'mistral']);
    });

    it.each(JOBS.map((job) => [job.id, job.taskTypes[0]]))('%s is answered by the first provider its order lists', async (jobId, taskType) => {
        storeRouting({ byJob: { [jobId]: ['mistral', 'groq'] } });

        const result = await runAiTask(taskOf(taskType));

        expect(result.providerId).toBe('mistral');
        expect(result.fallbackCount).toBe(0);
        expect(mockExecute).toHaveBeenCalledTimes(1);
    });

    it("does not move another job's tasks", async () => {
        storeRouting({ byJob: { blog: ['cerebras'], reports: ['mistral'] } });

        const result = await runAiTask(taskOf(TASK_TYPES.CDL_EXTRACTION));

        expect(result.providerId).toBe('gemini');
    });

    it('records the walk it took, under the task type, with nothing new in the record', async () => {
        storeRouting({ byJob: { edoc_fields: ['groq', 'mistral'] } });
        mockExecute.mockImplementation(async (providerId) => {
            if (providerId === 'mistral') return { text: 'ok', model: 'm' };
            throw new AiError('provider_unavailable', 'down', { providerId });
        });

        await runAiTask(taskOf(TASK_TYPES.EDOC_FIELD_PLACEMENT));

        const recorded = mockRecordTelemetry.mock.calls.at(-1)[0];
        expect(recorded.taskType).toBe(TASK_TYPES.EDOC_FIELD_PLACEMENT);
        expect(recorded.attempts.map((attempt) => attempt.providerId)).toEqual(['groq', 'mistral']);
        expect(recorded).not.toHaveProperty('jobId');
    });
});

describe('the health check', () => {
    it('walks the default order whatever the jobs say', async () => {
        const byJob = Object.fromEntries(JOBS.map((job) => [job.id, ['openrouter']]));
        storeRouting({ providerIds: ['groq'], byJob });
        onlyHuggingFaceAnswers();

        const result = await runAiTask(defineTask({
            taskType: TASK_TYPES.HEALTH_CHECK,
            capabilities: [CAPABILITIES.VISION, CAPABILITIES.STRUCTURED_JSON],
            inputText: 'What colour is this image?',
            images: [{ dataUrl: PAGE }],
            privacy: PRIVACY.INTERNAL,
        }));

        expect(providersAsked()).toEqual(['groq', 'gemini', 'mistral', 'openrouter', 'huggingface']);
        expect(result.providerId).toBe('huggingface');
        expect(jobForTaskType(TASK_TYPES.HEALTH_CHECK)).toBeNull();
    });
});

describe('a job without a usable own order walks the default order', () => {
    it.each([
        ['absent', undefined],
        ['null', null],
        ['empty', []],
        ['a string', 'groq'],
        ['an object', { 0: 'groq' }],
        ['blanks and non-strings', ['', ' ', null, 4]],
        ['only ids the registry does not have', ['github-models', 'gone']],
    ])('when its entry is %s', async (_label, entry) => {
        storeRouting({ providerIds: ['mistral'], byJob: { licence_photo: entry } });
        onlyHuggingFaceAnswers();

        const result = await runAiTask(taskOf(TASK_TYPES.CDL_EXTRACTION));

        // Mistral first, by the stored default, then every other provider able
        // to read a photo, in registry order.
        expect(providersAsked()).toEqual(['mistral', 'gemini', 'groq', 'openrouter', 'huggingface']);
        expect(result.providerId).toBe('huggingface');
    });

    it.each([['a list', ['licence_photo']], ['a string', 'licence_photo'], ['a number', 3]])(
        'when the job map is %s',
        async (_label, byJob) => {
            storeRouting({ providerIds: ['mistral'], byJob });

            const result = await runAiTask(taskOf(TASK_TYPES.CDL_EXTRACTION));

            expect(result.providerId).toBe('mistral');
        },
    );

    it('when nothing is stored at all', async () => {
        const result = await runAiTask(taskOf(TASK_TYPES.PSP_REPORT_EXTRACTION));
        expect(result.providerId).toBe(DEFAULT_FALLBACK_ORDER[0]);
    });

    it('when the document cannot be read, without failing the task', async () => {
        mockOrderRead.mockRejectedValue(new Error('permission denied'));

        const result = await runAiTask(taskOf(TASK_TYPES.CDL_EXTRACTION));

        expect(result.providerId).toBe('gemini');
        expect(console.warn).toHaveBeenCalled();
    });

    it('reads the document once per task', async () => {
        storeRouting({ providerIds: ['groq'], byJob: { licence_photo: ['mistral'] } });
        await runAiTask(taskOf(TASK_TYPES.CDL_EXTRACTION));
        expect(mockOrderRead).toHaveBeenCalledTimes(1);
    });
});

describe('the own order is read as the default order is', () => {
    it('ignores ids the registry does not have', async () => {
        storeRouting({ byJob: { reports: ['github-models', 'mistral'] } });
        everyoneFails();

        await expect(runAiTask(taskOf(TASK_TYPES.MVR_EXTRACTION))).rejects.toMatchObject({ category: 'all_providers_failed' });

        expect(providersAsked()).toEqual(['mistral']);
    });

    it('keeps a repeated id at its first place, and asks it once', async () => {
        storeRouting({ byJob: { reports: ['groq', 'mistral', 'groq'] } });
        everyoneFails();

        await expect(runAiTask(taskOf(TASK_TYPES.PSP_REPORT_EXTRACTION))).rejects.toMatchObject({ category: 'all_providers_failed' });

        expect(providersAsked()).toEqual(['groq', 'mistral']);
    });
});

describe('a stored own order that no longer covers its job', () => {
    // The callable refuses these lists; a release that takes a capability or
    // page count away from a provider, or a hand edit, can still leave one
    // stored. Walking it would switch the job off, so it is no own order.
    it.each([
        ['only providers that cannot read a photo', 'licence_photo', TASK_TYPES.CDL_EXTRACTION, ['cerebras', 'sambanova']],
        ['only providers that read fewer pages than it is sent', 'edoc_fields', TASK_TYPES.EDOC_FIELD_PLACEMENT, ['groq', 'huggingface']],
        ['only a provider without long context, for the blog', 'blog', TASK_TYPES.ARTICLE_GENERATION, ['cloudflare']],
    ])('walks the default order when it lists %s', async (_label, jobId, taskType, listed) => {
        storeRouting({ providerIds: ['mistral'], byJob: { [jobId]: listed } });

        const result = await runAiTask(taskOf(taskType));

        expect(result.providerId).toBe('mistral');
    });
});

describe("a covering own order and a request's size", () => {
    it('skips a listed provider that cannot take this many pages, for the next one it lists', async () => {
        storeRouting({ byJob: { edoc_fields: ['groq', 'huggingface', 'gemini'] } });
        const fourPages = defineTask({
            taskType: TASK_TYPES.EDOC_FIELD_PLACEMENT,
            capabilities: [CAPABILITIES.VISION, CAPABILITIES.STRUCTURED_JSON, CAPABILITIES.MULTI_IMAGE],
            inputText: 'Read these.',
            images: Array.from({ length: 4 }, () => ({ dataUrl: PAGE })),
            privacy: PRIVACY.RESTRICTED,
        });

        const result = await runAiTask(fourPages);

        expect(result.providerId).toBe('gemini');
        const attempts = mockRecordTelemetry.mock.calls.at(-1)[0].attempts;
        expect(attempts.map((attempt) => [attempt.providerId, attempt.skipReason || null])).toEqual([
            ['groq', 'too_many_images'],
            ['huggingface', 'incapable'],
            ['gemini', null],
        ]);
    });
});

describe('eligibility still applies after the job order', () => {
    it('skips a listed provider that cannot do the task', async () => {
        // Stored directly: the callable refuses this list, an old or hand-edited
        // document could still hold it.
        storeRouting({ byJob: { licence_photo: ['cerebras', 'gemini'] } });

        const result = await runAiTask(taskOf(TASK_TYPES.CDL_EXTRACTION));

        expect(result.providerId).toBe('gemini');
        expect(mockExecute.mock.calls.map((call) => call[0])).not.toContain('cerebras');
        const skipped = mockRecordTelemetry.mock.calls.at(-1)[0].attempts.find((attempt) => attempt.providerId === 'cerebras');
        expect(skipped).toMatchObject({ status: 'skipped', skipReason: 'incapable' });
    });

    it('fails rather than going to an unlisted provider when the listed ones are off', async () => {
        storeRouting({ byJob: { licence_photo: ['mistral'] } });
        mockStore.readAllConfigs.mockResolvedValue(allConfigured({ mistral: { enabled: false } }));

        await expect(runAiTask(taskOf(TASK_TYPES.CDL_EXTRACTION))).rejects.toMatchObject({ category: 'not_configured' });

        expect(mockExecute).not.toHaveBeenCalled();
    });

    it('skips a listed provider in cooldown for the next one it lists', async () => {
        storeRouting({ byJob: { blog: ['mistral', 'groq'] } });
        mockStore.readAllConfigs.mockResolvedValue(allConfigured({
            mistral: { cooldownUntil: Date.now() + 60000, cooldownReason: 'quota' },
        }));

        const result = await runAiTask(taskOf(TASK_TYPES.ARTICLE_GENERATION));

        expect(result.providerId).toBe('groq');
    });

    it('reports the listed providers resting, not a missing configuration, when all of them are', async () => {
        storeRouting({ byJob: { blog: ['mistral'] } });
        mockStore.readAllConfigs.mockResolvedValue(allConfigured({
            mistral: { cooldownUntil: Date.now() + 60000, cooldownReason: 'quota' },
        }));

        await expect(runAiTask(taskOf(TASK_TYPES.ARTICLE_FACT_CHECK))).rejects.toMatchObject({ category: 'provider_unavailable' });

        expect(mockExecute).not.toHaveBeenCalled();
    });
});

describe('the injection seams', () => {
    it('takes the default order and the job orders from deps without reading the document', async () => {
        everyoneFails();

        await expect(runAiTask(taskOf(TASK_TYPES.CDL_EXTRACTION), {
            providerOrder: ['mistral'], jobOrders: { licence_photo: ['openrouter', 'groq'] },
        })).rejects.toMatchObject({ category: 'all_providers_failed' });

        expect(providersAsked()).toEqual(['openrouter', 'groq']);
        expect(mockOrderRead).not.toHaveBeenCalled();
    });

    it("still applies the stored job order when only the default order is injected", async () => {
        storeRouting({ byJob: { licence_photo: ['openrouter'] } });

        const result = await runAiTask(taskOf(TASK_TYPES.CDL_EXTRACTION), { providerOrder: ['mistral'] });

        expect(result.providerId).toBe('openrouter');
    });
});

describe('describeRouting', () => {
    it('describes a capability set in the default order, whatever the jobs say', async () => {
        storeRouting({ providerIds: [], byJob: { licence_photo: ['mistral'], edoc_fields: ['groq'] } });

        const rows = await describeRouting([CAPABILITIES.VISION, CAPABILITIES.STRUCTURED_JSON]);

        expect(rows.map((row) => row.providerId)).toEqual(DEFAULT_FALLBACK_ORDER);
    });
});
