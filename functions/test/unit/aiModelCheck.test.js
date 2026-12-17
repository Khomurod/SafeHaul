/**
 * The daily model check for one provider: the list rules, and the walk that
 * feeds them.
 */

const { decideLane, checkProvider, MAX_TESTS_PER_PROVIDER } = require('../../ai/tasks/modelCheck');
const { RESULT } = require('../../ai/tasks/modelVerification');
const { requireProvider, builtInModels } = require('../../ai/registry/providers');
const { CAPABILITIES } = require('../../ai/registry/capabilities');
const { MODEL_VERSIONS } = require('../../ai/registry/modelVersions');
const { candidatesFor } = require('../../ai/registry/modelCandidates');

const results = (entries) => new Map(Object.entries(entries).map(([model, result]) => [model, { model, result }]));

describe('decideLane', () => {
    it('keeps a lane whose versions all pass exactly as it is', () => {
        expect(decideLane({ current: ['a', 'b'], checked: results({ a: RESULT.PASSED, b: RESULT.PASSED }), additions: [] }))
            .toEqual({ models: ['a', 'b'], dropped: [], added: [], status: 'ok', changed: false });
    });

    it.each([
        ['gone', RESULT.GONE],
        ['misread', RESULT.MISREAD],
        ['refused', RESULT.REFUSED],
    ])('drops a version that is %s, and keeps the order of the rest', (_label, result) => {
        expect(decideLane({ current: ['a', 'b', 'c'], checked: results({ a: RESULT.PASSED, b: result, c: RESULT.PASSED }), additions: [] }))
            .toMatchObject({ models: ['a', 'c'], dropped: [{ model: 'b', result }], status: 'ok', changed: true });
    });

    it.each([
        ['busy', RESULT.BUSY],
        ['a refused key', RESULT.KEY],
        ['a spent allowance', RESULT.QUOTA],
        ['an unexpected error', RESULT.ERROR],
    ])('keeps a version in place when the vendor was %s: that says nothing about the version', (_label, result) => {
        expect(decideLane({ current: ['a', 'b'], checked: results({ a: result, b: RESULT.PASSED }), additions: [] }))
            .toMatchObject({ models: ['a', 'b'], dropped: [], status: 'ok', changed: false });
    });

    it('adds passing candidates after the versions that stay, up to three', () => {
        expect(decideLane({ current: ['a', 'b'], checked: results({ a: RESULT.PASSED, b: RESULT.GONE }), additions: ['x', 'y', 'z'] }))
            .toMatchObject({ models: ['a', 'x', 'y'], dropped: [{ model: 'b' }], added: ['x', 'y'], status: 'ok', changed: true });
    });

    it('replaces a lane whose every version is gone with the ones that passed', () => {
        expect(decideLane({ current: ['a'], checked: results({ a: RESULT.GONE }), additions: ['x'] }))
            .toMatchObject({ models: ['x'], added: ['x'], status: 'ok', changed: true });
    });

    it('never empties a lane: with nothing passing, the list stays and the lane is failing', () => {
        expect(decideLane({ current: ['a', 'b'], checked: results({ a: RESULT.GONE, b: RESULT.MISREAD }), additions: [] }))
            .toEqual({ models: ['a', 'b'], dropped: [], added: [], status: 'failing', changed: false });
    });

    it('calls a lane unknown when nothing passed but nothing was disqualified either', () => {
        expect(decideLane({ current: ['a'], checked: results({ a: RESULT.BUSY }), additions: [] }))
            .toMatchObject({ models: ['a'], status: 'unknown', changed: false });
        // Untested for lack of time: kept, and unknown.
        expect(decideLane({ current: ['a'], checked: new Map(), additions: [] })).toMatchObject({ status: 'unknown' });
    });
});

describe('checkProvider', () => {
    const gemini = requireProvider('gemini');
    const [FIRST, SECOND] = MODEL_VERSIONS.gemini[CAPABILITIES.VISION];
    const catalogue = (ids) => jest.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ models: ids.map((id) => ({ name: `models/${id}`, supportedGenerationMethods: ['generateContent'] })) }),
    }));
    const run = (deps, config = {}) => checkProvider({
        provider: gemini, config, credentials: { values: { apiKey: 'k' } }, deadlineAt: Date.now() + 60000,
        deps: { sleep: async () => {}, ...deps },
    });
    const script = (byModel) => jest.fn(async ({ lane, model }) => ({ model, result: byModel[`${lane}/${model}`] || byModel[model] || RESULT.PASSED }));

    it('tests the lane\'s versions, then candidates while there is room, and decides each lane', async () => {
        const verify = script({});
        const out = await run({
            verify,
            fetchImpl: catalogue([FIRST, SECOND, 'gemini-3.7-flash', 'gemini-3.6-pro', 'gemini-2.5-flash-preview']),
        });

        expect(out.catalogue).toBe('ok');
        expect(out.lanes.vision).toMatchObject({
            models: [FIRST, SECOND, 'gemini-3.7-flash'], added: ['gemini-3.7-flash'], status: 'ok', changed: true,
        });
        // Pro and previews are never candidates.
        expect(verify.mock.calls.map(([call]) => call.model)).not.toContain('gemini-3.6-pro');
        expect(verify.mock.calls.map(([call]) => call.model)).not.toContain('gemini-2.5-flash-preview');
    });

    it('drops a version the catalogue no longer lists without spending a test on it', async () => {
        const verify = script({});
        const out = await run({ verify, fetchImpl: catalogue([FIRST]) });

        expect(out.lanes.vision).toMatchObject({ models: [FIRST], dropped: [{ model: SECOND, result: RESULT.GONE }] });
        expect(verify.mock.calls.map(([call]) => `${call.lane}/${call.model}`)).not.toContain(`vision/${SECOND}`);
    });

    it('stops at a refused key, and reports it for the account', async () => {
        const verify = script({ [FIRST]: RESULT.KEY });
        const out = await run({ verify, fetchImpl: catalogue([FIRST, SECOND]) });

        expect(out.account).toBe(RESULT.KEY);
        expect(verify).toHaveBeenCalledTimes(1);
        expect(out.lanes.vision.changed).toBe(false);
    });

    it('reports a catalogue that refuses the key without testing anything', async () => {
        const verify = script({});
        const out = await run({ verify, fetchImpl: jest.fn(async () => ({ ok: false, status: 401, json: async () => ({}) })) });

        expect(out).toEqual({ catalogue: 'unauthorized', account: RESULT.KEY, lanes: {} });
        expect(verify).not.toHaveBeenCalled();
    });

    it('still tests the lane\'s own versions when the catalogue cannot be read, and adds nothing', async () => {
        const verify = script({});
        const out = await run({ verify, fetchImpl: jest.fn(async () => { throw new Error('offline'); }) });

        expect(out.catalogue).toBe('unreachable');
        expect(out.lanes.vision).toMatchObject({ models: [FIRST, SECOND], changed: false, status: 'ok' });
    });

    it('spends at most its budget of tests', async () => {
        const verify = script({ [FIRST]: RESULT.GONE, [SECOND]: RESULT.GONE });
        const many = Array.from({ length: 20 }, (_, index) => `gemini-4.${index}-flash`);
        await run({ verify, fetchImpl: catalogue([FIRST, SECOND, ...many]) });

        expect(verify.mock.calls.length).toBeLessThanOrEqual(MAX_TESTS_PER_PROVIDER);
    });

    it('starts no test after its deadline', async () => {
        const verify = script({});
        await checkProvider({
            provider: gemini, config: {}, credentials: { values: { apiKey: 'k' } }, deadlineAt: Date.now() - 1,
            deps: { verify, sleep: async () => {}, fetchImpl: catalogue([FIRST]) },
        });
        expect(verify).not.toHaveBeenCalled();
    });

    it('checks the versions a lane really uses: the saved list, when there is one', async () => {
        const verify = script({});
        const seed = builtInModels(gemini, CAPABILITIES.VISION);
        const out = await run({ verify, fetchImpl: catalogue(['gemini-3.7-flash']) }, { modelLists: { vision: { models: ['gemini-3.7-flash'], seed } } });

        expect(out.lanes.vision.previous).toEqual(['gemini-3.7-flash']);
        // What it saves is still measured against the release's list, not the saved one.
        expect(out.lanes.vision.seed).toEqual(seed);
    });

    it('says which built-in list each lane was checked against, for the list it saves', async () => {
        const verify = script({});
        // Saved against versions this release no longer ships: the check starts from the release's own.
        const config = { modelLists: { vision: { models: ['gemini-3.7-flash'], seed: ['gemini-3.5-flash'] } } };
        const out = await run({ verify, fetchImpl: catalogue([FIRST, SECOND]) }, config);

        expect(out.lanes.vision.previous).toEqual(builtInModels(gemini, CAPABILITIES.VISION));
        expect(out.lanes.vision.seed).toEqual(builtInModels(gemini, CAPABILITIES.VISION));
        expect(out.lanes.text.seed).toEqual(builtInModels(gemini, CAPABILITIES.STRUCTURED_JSON));
    });

    it('leaves a lane an operator chose by hand alone', async () => {
        const openrouter = requireProvider('openrouter');
        const verify = script({});
        const out = await checkProvider({
            provider: openrouter, config: { textModel: 'my-org/my-model' }, credentials: { values: { apiKey: 'k' } },
            deadlineAt: Date.now() + 60000,
            deps: { verify, sleep: async () => {}, fetchImpl: jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ data: [] }) })) },
        });

        expect(out.lanes.text).toMatchObject({ status: 'skipped', reason: 'operator', models: ['my-org/my-model'] });
        expect(verify.mock.calls.map(([call]) => call.lane)).not.toContain('text');
    });
});

/**
 * Anthropic's model list, and which Claude versions the check may pick. The
 * list entries follow the example in Anthropic's Models API reference.
 */
describe('Anthropic', () => {
    const anthropic = requireProvider('anthropic');
    const model = (id, line, extra = {}) => ({
        type: 'model',
        id,
        display_name: id,
        line,
        lifecycle: 'active',
        capabilities: { image_input: { supported: true }, structured_outputs: { supported: true } },
        ...extra,
    });
    const LISTED = [
        model('claude-fable-5-2', 'fable'),
        model('claude-opus-5-5', 'opus'),
        model('claude-sonnet-5-5', 'sonnet'),
        model('claude-haiku-5-5', 'haiku'),
        model('claude-sonnet-5', 'sonnet'),
        model('claude-opus-5', 'opus'),
        model('claude-sonnet-4-6', 'sonnet'),
        model('claude-haiku-4-5-20251001', 'haiku'),
    ];
    const catalogue = (data) => jest.fn(async () => ({
        ok: true, status: 200, json: async () => ({ data, has_more: false }),
    }));
    const passAll = () => jest.fn(async ({ model: id }) => ({ model: id, result: RESULT.PASSED }));
    const run = (deps) => checkProvider({
        provider: anthropic, config: {}, credentials: { values: { apiKey: 'k' } }, deadlineAt: Date.now() + 60000,
        deps: { sleep: async () => {}, ...deps },
    });

    it('reads every model in one page, with its key and API version headers', async () => {
        const fetchImpl = catalogue(LISTED);
        await run({ verify: passAll(), fetchImpl });

        const [url, options] = fetchImpl.mock.calls[0];
        expect(url).toBe('https://api.anthropic.com/v1/models?limit=1000');
        expect(options.headers).toEqual({ 'x-api-key': 'k', 'anthropic-version': '2026-10-21' });
    });

    it('never tries Opus, Fable or an older generation, only a newer Sonnet or Haiku', async () => {
        const verify = passAll();
        const out = await run({ verify, fetchImpl: catalogue(LISTED) });

        const tried = verify.mock.calls.map(([call]) => call.model);
        for (const excluded of ['claude-fable-5-2', 'claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-4-6', 'claude-haiku-4-5-20251001']) {
            expect(tried).not.toContain(excluded);
        }
        // The one free place in each lane goes to Sonnet 5, after the versions already there.
        expect(out.lanes.vision.models).toEqual(['claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-sonnet-5']);
        expect(out.lanes.text.models).toEqual(['claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-sonnet-5']);
    });

    it('counts a deprecated version as listed, but never offers one', async () => {
        const verify = passAll();
        const deprecated = LISTED.map((entry) => (
            ['claude-haiku-5-5', 'claude-sonnet-5'].includes(entry.id) ? { ...entry, lifecycle: 'deprecated' } : entry
        ));
        const out = await run({ verify, fetchImpl: catalogue(deprecated) });

        // Still callable, so still tested and kept.
        expect(out.lanes.vision.models).toEqual(['claude-sonnet-5-5', 'claude-haiku-5-5']);
        expect(verify.mock.calls.map(([call]) => call.model)).not.toContain('claude-sonnet-5');
    });

    it('offers the newest Sonnet first, then the newest Haiku, by the line the catalogue states', () => {
        const entries = [
            { id: 'claude-haiku-6', line: 'haiku', vision: true },
            { id: 'claude-sonnet-6', line: 'sonnet', vision: true },
            { id: 'claude-sonnet-6-5', line: 'sonnet', vision: true },
            { id: 'claude-sonnet-5', line: 'sonnet', vision: true },
            // A name the catalogue places in another line is not a candidate.
            { id: 'claude-sonnet-7', line: 'opus', vision: true },
            // Nor a dated snapshot, which would otherwise read as version [6, 20260301].
            { id: 'claude-sonnet-6-20260301', line: 'sonnet', vision: true },
            // Reads no images: offered for text only.
            { id: 'claude-haiku-6-5', line: 'haiku', vision: false },
        ];

        expect(candidatesFor('anthropic', 'vision', entries))
            .toEqual(['claude-sonnet-6-5', 'claude-sonnet-6', 'claude-sonnet-5', 'claude-haiku-6']);
        expect(candidatesFor('anthropic', 'text', entries, ['claude-sonnet-5']))
            .toEqual(['claude-sonnet-6-5', 'claude-sonnet-6', 'claude-haiku-6-5', 'claude-haiku-6']);
    });
});
