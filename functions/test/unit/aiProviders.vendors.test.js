/**
 * Gemini, Cloudflare Workers AI, Anthropic and the OpenAI-compatible adapters,
 * and that GitHub Models is no longer one.
 *
 * Part of the `aiProviders` suite. The injected `fetch`, the adapter context
 * builder and the fixtures are in `aiProviders.support.js`. The `jest.mock`
 * below has to stay in this file, because Jest hoists it per file and cannot
 * register one from a helper.
 */

jest.mock('../../firebaseAdmin', () => require('./aiProviders.support').firebaseAdminMock());

const { ADAPTERS, getAdapter } = require('../../ai/providers');
const { getProvider, STRUCTURED_MODE } = require('../../ai/registry/providers');
const { requireModel: requireCloudflareModel } = require('../../ai/providers/cloudflare');
const { THINKING_HEADROOM_TOKENS: CLAUDE_THINKING_HEADROOM } = require('../../ai/providers/anthropic');
const {
    SCHEMA, fetchReturning, contextFor, OPENAI_BODY, GEMINI_TEXT_RESPONSE,
    GEMINI_TRUNCATED_RESPONSE, ANTHROPIC_TEXT_RESPONSE, ANTHROPIC_REFUSAL_RESPONSE,
} = require('./aiProviders.support');

describe('Gemini adapter', () => {
    it('posts to the Interactions endpoint with the x-goog-api-key header', async () => {
        const fetchImpl = fetchReturning(GEMINI_TEXT_RESPONSE);

        const result = await getAdapter(getProvider('gemini'))
            .execute(contextFor('gemini', { fetchImpl }));

        expect(fetchImpl.calls[0].url).toBe('https://generativelanguage.googleapis.com/v1beta/interactions');
        expect(fetchImpl.calls[0].options.headers['x-goog-api-key']).toBe('test-key');
        // A bearer header would be wrong for this vendor and must not appear.
        expect(fetchImpl.calls[0].options.headers.Authorization).toBeUndefined();
        expect(result.text).toBe('hello');
    });

    it('reads the assistant text out of `steps`, not `output`', async () => {
        // The regression that broke every Gemini call. `output` does not exist
        // on this API; reading it made a correct answer look unreadable.
        const fetchImpl = fetchReturning(GEMINI_TEXT_RESPONSE);

        const result = await getAdapter(getProvider('gemini'))
            .execute(contextFor('gemini', { fetchImpl }));

        expect(result.text).toBe('hello');
    });

    it('never folds a thought step into the answer', async () => {
        // Thought text is the model's private reasoning. Concatenating it would
        // corrupt an article and break JSON the router is about to parse.
        const fetchImpl = fetchReturning({
            status: 'completed',
            steps: [
                { type: 'thought', content: [{ type: 'text', text: 'SECRET REASONING' }] },
                { type: 'model_output', content: [{ type: 'text', text: '{"answer":"42"}' }] },
            ],
        });

        const result = await getAdapter(getProvider('gemini'))
            .execute(contextFor('gemini', { fetchImpl }));

        expect(result.text).toBe('{"answer":"42"}');
        expect(result.text).not.toContain('SECRET REASONING');
    });

    it('sends system instructions as a plain string', async () => {
        // `{ parts: [{ text }] }` is the :generateContent convention and is
        // rejected here: 400 "Expected string, unexpected character: '{'".
        const fetchImpl = fetchReturning(GEMINI_TEXT_RESPONSE);

        await getAdapter(getProvider('gemini'))
            .execute(contextFor('gemini', { fetchImpl, systemInstructions: 'Be terse.' }));

        expect(fetchImpl.calls[0].body.system_instruction).toBe('Be terse.');
    });

    it('sends the input as a user_input step list', async () => {
        // `role`+`parts` → 400 "Unknown parameter 'parts'".
        // `role`+`content` → 400 "use step_list input format instead of turn_list".
        const fetchImpl = fetchReturning(GEMINI_TEXT_RESPONSE);

        await getAdapter(getProvider('gemini'))
            .execute(contextFor('gemini', { fetchImpl }));

        const input = fetchImpl.calls[0].body.input;
        expect(input).toEqual([
            { type: 'user_input', content: [{ type: 'text', text: 'What is the answer?' }] },
        ]);
        expect(JSON.stringify(input)).not.toContain('"parts"');
        expect(JSON.stringify(input)).not.toContain('"role"');
    });

    it('grants output budget on top of the caller\'s, for thinking tokens', async () => {
        // Thought tokens are charged against max_output_tokens. A 16-token
        // budget produced 13 thought tokens and zero output. The caller's number
        // must mean visible output, as it does for every other provider.
        const fetchImpl = fetchReturning(GEMINI_TEXT_RESPONSE);

        await getAdapter(getProvider('gemini'))
            .execute(contextFor('gemini', { fetchImpl, maxOutputTokens: 128 }));

        expect(fetchImpl.calls[0].body.generation_config.max_output_tokens)
            .toBeGreaterThan(128);
    });

    it('requests JSON through response_format', async () => {
        const fetchImpl = fetchReturning({
            status: 'completed',
            steps: [{ type: 'model_output', content: [{ type: 'text', text: '{"answer":"42"}' }] }],
        });

        await getAdapter(getProvider('gemini'))
            .execute(contextFor('gemini', { fetchImpl, schema: SCHEMA }));

        expect(fetchImpl.calls[0].body.response_format).toEqual({
            type: 'text',
            mime_type: 'application/json',
            schema: SCHEMA,
        });
    });

    it('asks Google not to keep the request, with a document photo or without', async () => {
        // Left out, `store` defaults to true and the Interactions API keeps the
        // input and the answer for later retrieval. `false`, not merely falsy:
        // an absent field means "store".
        const textOnly = fetchReturning(GEMINI_TEXT_RESPONSE);
        const withPhoto = fetchReturning(GEMINI_TEXT_RESPONSE);

        await getAdapter(getProvider('gemini'))
            .execute(contextFor('gemini', { fetchImpl: textOnly }));
        await getAdapter(getProvider('gemini')).execute(contextFor('gemini', {
            fetchImpl: withPhoto,
            schema: SCHEMA,
            images: [{ dataUrl: 'data:image/jpeg;base64,QUJD' }],
        }));

        expect(textOnly.calls[0].body.store).toBe(false);
        expect(withPhoto.calls[0].body.store).toBe(false);
        // The two features `store: false` gives up must not appear beside it:
        // Google documents it as incompatible with background mode, and an
        // interaction that was not stored cannot be continued.
        for (const { body } of [...textOnly.calls, ...withPhoto.calls]) {
            expect(body).not.toHaveProperty('previous_interaction_id');
            expect(body).not.toHaveProperty('background');
        }
    });

    it('sends an image as a sibling-field image content entry', async () => {
        const fetchImpl = fetchReturning(GEMINI_TEXT_RESPONSE);

        await getAdapter(getProvider('gemini')).execute(contextFor('gemini', {
            fetchImpl,
            images: [{ dataUrl: 'data:image/jpeg;base64,QUJD' }],
        }));

        const content = fetchImpl.calls[0].body.input[0].content;
        // Not nested under `image`, not `inline_data` — both are rejected.
        expect(content[1]).toEqual({ type: 'image', mime_type: 'image/jpeg', data: 'QUJD' });
        // Gemini rejects the `data:` prefix, so it must not survive.
        expect(JSON.stringify(content)).not.toContain('data:image');
        expect(JSON.stringify(content)).not.toContain('inline_data');
    });

    it('reports a truncated reply as truncated, not unreadable', async () => {
        // `incomplete` with no text has a known fix — raise the budget. Calling
        // it "unreadable" describes the symptom and hides the cause.
        const fetchImpl = fetchReturning(GEMINI_TRUNCATED_RESPONSE);

        await expect(getAdapter(getProvider('gemini')).execute(contextFor('gemini', { fetchImpl })))
            .rejects.toMatchObject({ category: 'output_truncated' });
    });

    it('still reports a genuinely unreadable reply as malformed', async () => {
        const fetchImpl = fetchReturning({ status: 'completed', steps: [] });

        await expect(getAdapter(getProvider('gemini')).execute(contextFor('gemini', { fetchImpl })))
            .rejects.toMatchObject({ category: 'malformed_response' });
    });

    it('reads the legacy candidates envelope as well as the new one', async () => {
        const fetchImpl = fetchReturning({
            candidates: [{ content: { parts: [{ text: 'legacy shape' }] } }],
        });

        const result = await getAdapter(getProvider('gemini'))
            .execute(contextFor('gemini', { fetchImpl }));

        expect(result.text).toBe('legacy shape');
    });

    it('refuses an image that is not a base64 data URL, without ending the whole task', async () => {
        const fetchImpl = fetchReturning(GEMINI_TEXT_RESPONSE);

        // The router now validates every image data URL once, before the walk
        // begins, so this branch is a backstop rather than the gate.
        //
        // The category matters. `invalid_request` is task-fatal, so raising it
        // from inside an adapter aborted the entire nine-provider walk on one
        // adapter's opinion of an image — a vendor-specific complaint that
        // stopped vendors who were never asked. `provider_request_rejected`
        // ends Gemini's turn and lets the next provider try.
        await expect(getAdapter(getProvider('gemini')).execute(contextFor('gemini', {
            fetchImpl,
            images: [{ dataUrl: 'https://example.com/photo.png' }],
        }))).rejects.toMatchObject({ category: 'provider_request_rejected' });
    });
});

describe('Cloudflare Workers AI adapter', () => {
    it('puts the stored account id and model in the path', async () => {
        const fetchImpl = fetchReturning({ success: true, result: { response: 'hello' } });

        await getAdapter(getProvider('cloudflare')).execute(contextFor('cloudflare', {
            fetchImpl,
            model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
        }));

        expect(fetchImpl.calls[0].url).toBe(
            `https://api.cloudflare.com/client/v4/accounts/${'a'.repeat(32)}`
            + '/ai/run/@cf/meta/llama-3.3-70b-instruct-fp8-fast',
        );
        expect(fetchImpl.calls[0].options.headers.Authorization).toBe('Bearer test-token');
    });

    it('refuses a malformed account id instead of building a URL from it', async () => {
        const fetchImpl = fetchReturning({ success: true, result: { response: 'x' } });

        await expect(getAdapter(getProvider('cloudflare')).execute(contextFor('cloudflare', {
            fetchImpl,
            config: { accountId: '../../../evil' },
        }))).rejects.toMatchObject({ category: 'not_configured' });

        expect(fetchImpl.calls).toHaveLength(0);
    });

    it('refuses a model id that could escape the path', async () => {
        const fetchImpl = fetchReturning({ success: true, result: { response: 'x' } });

        await expect(getAdapter(getProvider('cloudflare')).execute(contextFor('cloudflare', {
            fetchImpl,
            model: '../../accounts/other/ai/run/x',
        }))).rejects.toMatchObject({ category: 'model_unavailable' });

        expect(fetchImpl.calls).toHaveLength(0);
    });

    it('accepts the vendor-namespaced model ids the registry actually ships', () => {
        const provider = getProvider('cloudflare');
        for (const model of Object.values(provider.defaultModels)) {
            expect(() => requireCloudflareModel(model)).not.toThrow();
        }
    });

    it.each([
        ['a parent-directory segment', '@cf/meta/../../../x'],
        ['a bare traversal', '../../accounts/other/ai/run/x'],
        ['an absolute path', '/etc/passwd'],
        ['a missing vendor prefix', 'meta/llama-3.3-70b'],
        ['a trailing dot segment', '@cf/meta/llama.'],
    ])('rejects %s as a Cloudflare model id', (_label, model) => {
        expect(() => requireCloudflareModel(model)).toThrow();
    });

    it('treats success:false as a failure even on HTTP 200', async () => {
        const fetchImpl = fetchReturning({ success: false, errors: [{ message: 'model error' }] });

        await expect(getAdapter(getProvider('cloudflare')).execute(contextFor('cloudflare', {
            fetchImpl,
            model: '@cf/meta/llama-3.1-8b-instruct',
        }))).rejects.toMatchObject({ category: 'provider_unavailable' });
    });

    it('carries the schema in the prompt, since Workers AI has no JSON mode', async () => {
        const fetchImpl = fetchReturning({ success: true, result: { response: '{"answer":"42"}' } });

        await getAdapter(getProvider('cloudflare')).execute(contextFor('cloudflare', {
            fetchImpl,
            model: '@cf/meta/llama-3.1-8b-instruct',
            schema: SCHEMA,
        }));

        const userMessage = fetchImpl.calls[0].body.messages.find((m) => m.role === 'user');
        expect(userMessage.content).toContain('JSON Schema');
        expect(userMessage.content).toContain('"answer"');
        expect(getProvider('cloudflare').structuredMode).toBe(STRUCTURED_MODE.PROMPT_ONLY);
    });
});

describe('GitHub Models', () => {
    it('is neither a provider nor an adapter any more', () => {
        // GitHub retired Models on 2026-07-30.
        expect(getProvider('github-models')).toBeNull();
        expect(ADAPTERS).not.toHaveProperty('githubModels');
    });
});

describe('OpenAI-compatible adapters', () => {
    const cases = [
        ['mistral', 'https://api.mistral.ai/v1/chat/completions', 'apiKey'],
        ['cerebras', 'https://api.cerebras.ai/v1/chat/completions', 'apiKey'],
        ['sambanova', 'https://api.sambanova.ai/v1/chat/completions', 'apiKey'],
        ['openrouter', 'https://openrouter.ai/api/v1/chat/completions', 'apiKey'],
        ['huggingface', 'https://router.huggingface.co/v1/chat/completions', 'apiKey'],
    ];

    it.each(cases)('%s posts to its documented endpoint with a bearer token', async (providerId, expectedUrl) => {
        const fetchImpl = fetchReturning(OPENAI_BODY);

        const result = await getAdapter(getProvider(providerId))
            .execute(contextFor(providerId, { fetchImpl }));

        expect(fetchImpl.calls[0].url).toBe(expectedUrl);
        expect(fetchImpl.calls[0].options.headers.Authorization).toBe('Bearer test-key');
        expect(result.text).toBe('{"answer":"42"}');
    });

    it.each(cases)('%s sends a system message and the prompt', async (providerId) => {
        const fetchImpl = fetchReturning(OPENAI_BODY);

        await getAdapter(getProvider(providerId)).execute(contextFor(providerId, { fetchImpl }));

        expect(fetchImpl.calls[0].body.messages).toEqual([
            { role: 'system', content: 'Be terse.' },
            { role: 'user', content: 'What is the answer?' },
        ]);
        expect(fetchImpl.calls[0].body.stream).toBe(false);
    });

    it('uses strict json_schema where the vendor supports it', async () => {
        const fetchImpl = fetchReturning(OPENAI_BODY);

        await getAdapter(getProvider('mistral'))
            .execute(contextFor('mistral', { fetchImpl, schema: SCHEMA, schemaName: 'x' }));

        expect(fetchImpl.calls[0].body.response_format).toEqual({
            type: 'json_schema',
            json_schema: { name: 'x', strict: true, schema: SCHEMA },
        });
    });

    it('falls back to json_object plus a prompt-carried schema where it does not', async () => {
        const fetchImpl = fetchReturning(OPENAI_BODY);

        await getAdapter(getProvider('sambanova'))
            .execute(contextFor('sambanova', { fetchImpl, schema: SCHEMA }));

        expect(fetchImpl.calls[0].body.response_format).toEqual({ type: 'json_object' });
        const userMessage = fetchImpl.calls[0].body.messages.find((m) => m.role === 'user');
        expect(userMessage.content).toContain('JSON Schema');
    });

    it('identifies SafeHaul to OpenRouter without sending a credential in those headers', async () => {
        const fetchImpl = fetchReturning(OPENAI_BODY);

        await getAdapter(getProvider('openrouter')).execute(contextFor('openrouter', { fetchImpl }));

        const headers = fetchImpl.calls[0].options.headers;
        expect(headers['HTTP-Referer']).toBe('https://safehaul.io');
        expect(headers['X-Title']).toBe('SafeHaul');
        expect(headers['HTTP-Referer']).not.toContain('test-key');
    });

    it('attaches images as image_url parts for a vision-capable vendor', async () => {
        const fetchImpl = fetchReturning(OPENAI_BODY);

        await getAdapter(getProvider('mistral')).execute(contextFor('mistral', {
            fetchImpl,
            images: [{ dataUrl: 'data:image/png;base64,AAAA' }],
        }));

        const userMessage = fetchImpl.calls[0].body.messages.find((m) => m.role === 'user');
        expect(userMessage.content).toEqual([
            { type: 'text', text: 'What is the answer?' },
            { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } },
        ]);
    });
});

describe('Anthropic adapter', () => {
    const run = (overrides) => getAdapter(getProvider('anthropic'))
        .execute(contextFor('anthropic', { model: 'claude-sonnet-5-5', ...overrides }));
    const replyWith = (changes) => fetchReturning({ ...ANTHROPIC_TEXT_RESPONSE, ...changes });

    it('posts to the Messages endpoint with its key header and API version', async () => {
        const fetchImpl = fetchReturning(ANTHROPIC_TEXT_RESPONSE);

        const result = await run({ fetchImpl });

        expect(fetchImpl.calls[0].url).toBe('https://api.anthropic.com/v1/messages');
        const { headers } = fetchImpl.calls[0].options;
        expect(headers['x-api-key']).toBe('test-key');
        expect(headers['anthropic-version']).toBe('2026-10-21');
        // An API key goes in its own header; a bearer token is another kind of credential.
        expect(headers.Authorization).toBeUndefined();
        // Structured output is no longer a beta.
        expect(headers['anthropic-beta']).toBeUndefined();
        expect(result).toMatchObject({ text: 'hello', model: 'claude-sonnet-5-5' });
    });

    it('sends one user turn and the instructions as a system string, and no sampling values', async () => {
        const fetchImpl = fetchReturning(ANTHROPIC_TEXT_RESPONSE);

        await run({ fetchImpl, temperature: 0.4 });

        const { body } = fetchImpl.calls[0];
        expect(body.model).toBe('claude-sonnet-5-5');
        expect(body.system).toBe('Be terse.');
        expect(body.messages).toEqual([{ role: 'user', content: [{ type: 'text', text: 'What is the answer?' }] }]);
        // Sonnet 5.5 and Haiku 5.5 answer a non-default temperature with a 400,
        // and API version 2026-10-21 refuses any value on every model.
        for (const sampling of ['temperature', 'top_p', 'top_k']) expect(body).not.toHaveProperty(sampling);
    });

    it('leaves out the system field when there are no instructions', async () => {
        const fetchImpl = fetchReturning(ANTHROPIC_TEXT_RESPONSE);

        await run({ fetchImpl, systemInstructions: '' });

        expect(fetchImpl.calls[0].body).not.toHaveProperty('system');
    });

    it('grants thinking room on top of the caller\'s budget, and keeps the thinking short', async () => {
        // Adaptive thinking is on by default and counts toward max_tokens: a
        // 16-token probe with no headroom would end before it answered.
        const fetchImpl = fetchReturning(ANTHROPIC_TEXT_RESPONSE);

        await run({ fetchImpl, maxOutputTokens: 16 });

        const { body } = fetchImpl.calls[0];
        expect(body.max_tokens).toBe(16 + CLAUDE_THINKING_HEADROOM);
        expect(CLAUDE_THINKING_HEADROOM).toBeGreaterThan(0);
        expect(body.output_config).toEqual({ effort: 'low' });
        // `disabled` is a 400 on Sonnet 5.5: thinking stays on, at low effort.
        expect(body).not.toHaveProperty('thinking');
    });

    it('sends the images first, as base64 blocks without the data: prefix, then the text', async () => {
        const fetchImpl = fetchReturning(ANTHROPIC_TEXT_RESPONSE);

        await run({
            fetchImpl,
            images: [{ dataUrl: 'data:image/jpeg;base64,QUJD' }, { dataUrl: 'data:image/png;base64,REVG' }],
        });

        const [turn] = fetchImpl.calls[0].body.messages;
        expect(turn.content).toEqual([
            { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'QUJD' } },
            { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'REVG' } },
            { type: 'text', text: 'What is the answer?' },
        ]);
        expect(JSON.stringify(turn)).not.toContain('data:image');
    });

    it('names a .jpg photo image/jpeg, the JPEG type Anthropic accepts', async () => {
        // SafeHaul's callers admit `data:image/jpg`; Anthropic takes jpeg, png, gif and webp.
        const fetchImpl = fetchReturning(ANTHROPIC_TEXT_RESPONSE);

        await run({ fetchImpl, images: [{ dataUrl: 'data:image/jpg;base64,QUJD' }] });

        expect(fetchImpl.calls[0].body.messages[0].content[0].source.media_type).toBe('image/jpeg');
    });

    it('refuses an image that is not a base64 data URL as its own turn, without a request', async () => {
        const fetchImpl = fetchReturning(ANTHROPIC_TEXT_RESPONSE);

        await expect(run({ fetchImpl, images: [{ dataUrl: 'https://example.com/photo.png' }] }))
            .rejects.toMatchObject({ category: 'provider_request_rejected', providerId: 'anthropic' });
        expect(fetchImpl.calls).toHaveLength(0);
    });

    it('asks for JSON through output_config.format, and leaves the schema out of the prompt', async () => {
        const fetchImpl = replyWith({ content: [{ type: 'text', text: '{"answer":"42"}' }] });

        const result = await run({ fetchImpl, schema: SCHEMA });

        const { body } = fetchImpl.calls[0];
        expect(body.output_config).toEqual({ effort: 'low', format: { type: 'json_schema', schema: SCHEMA } });
        expect(body.messages[0].content.at(-1).text).toBe('What is the answer?');
        expect(getProvider('anthropic').structuredMode).toBe(STRUCTURED_MODE.ANTHROPIC_OUTPUT_FORMAT);
        expect(result.text).toBe('{"answer":"42"}');
    });

    it('moves the limits Anthropic does not enforce into descriptions, and leaves the task\'s schema alone', async () => {
        // Each of these is a 400 from Anthropic's structured outputs; the router
        // still validates the answer against the whole schema.
        const schema = {
            type: 'object',
            properties: {
                title: { type: 'string', minLength: 20, maxLength: 300, description: 'Headline.' },
                level: { type: 'integer', minimum: 2, maximum: 3 },
                blocks: {
                    type: 'array',
                    minItems: 6,
                    maxItems: 60,
                    items: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
                },
                tags: { type: 'array', minItems: 1, items: { type: 'string', enum: ['a', 'b'] } },
                published: { type: 'string', format: 'date' },
                link: { type: 'string', format: 'uri-reference' },
                extra: { type: ['object', 'null'] },
            },
            required: ['title', 'level', 'blocks', 'tags', 'published', 'link', 'extra'],
            additionalProperties: false,
        };
        const before = JSON.stringify(schema);
        const fetchImpl = fetchReturning(ANTHROPIC_TEXT_RESPONSE);

        await run({ fetchImpl, schema });

        expect(fetchImpl.calls[0].body.output_config.format.schema).toEqual({
            type: 'object',
            properties: {
                title: { type: 'string', description: 'Headline.\n\n{minLength: 20, maxLength: 300}' },
                level: { type: 'integer', description: '{minimum: 2, maximum: 3}' },
                blocks: {
                    type: 'array',
                    // An object without `additionalProperties: false` is a 400 too.
                    items: {
                        type: 'object', properties: { text: { type: 'string' } }, required: ['text'], additionalProperties: false,
                    },
                    description: '{minItems: 6, maxItems: 60}',
                },
                // A minimum of one item, and the documented formats, are enforced as sent.
                tags: { type: 'array', minItems: 1, items: { type: 'string', enum: ['a', 'b'] } },
                published: { type: 'string', format: 'date' },
                link: { type: 'string', description: '{format: "uri-reference"}' },
                // An object that may also be null is an object too.
                extra: { type: ['object', 'null'], additionalProperties: false },
            },
            required: ['title', 'level', 'blocks', 'tags', 'published', 'link', 'extra'],
            additionalProperties: false,
        });
        expect(JSON.stringify(schema)).toBe(before);
    });

    it('reads only the text blocks, never the thinking', async () => {
        const fetchImpl = replyWith({
            content: [
                { type: 'thinking', thinking: 'SECRET REASONING', signature: 'sig' },
                { type: 'text', text: '{"answer":"42"}' },
            ],
        });

        const result = await run({ fetchImpl });

        expect(result.text).toBe('{"answer":"42"}');
        expect(result.text).not.toContain('SECRET REASONING');
    });

    it('records the input and output tokens Anthropic reports', async () => {
        expect((await run({ fetchImpl: fetchReturning(ANTHROPIC_TEXT_RESPONSE) })).usage)
            .toEqual({ inputTokens: 30, outputTokens: 309 });
        // The fields of the reference's full example; the cache counts are zero
        // because SafeHaul asks for no caching.
        const full = await run({
            fetchImpl: replyWith({
                usage: {
                    input_tokens: 2095,
                    cache_creation_input_tokens: 0,
                    cache_read_input_tokens: 0,
                    output_tokens: 503,
                    output_tokens_details: { thinking_tokens: 0 },
                    service_tier: 'standard',
                },
            }),
        });
        expect(full.usage).toEqual({ inputTokens: 2095, outputTokens: 503 });
    });

    it.each([
        ['ran out of budget with part of an answer', { stop_reason: 'max_tokens', content: [{ type: 'text', text: '{"answer":"4' }] }],
        ['ran out of budget while thinking', { stop_reason: 'max_tokens', content: [{ type: 'thinking', thinking: '', signature: 's' }] }],
        ['filled the context window', { stop_reason: 'model_context_window_exceeded', content: [{ type: 'text', text: 'x' }] }],
    ])('reports a reply that %s as truncated, not unreadable', async (_label, changes) => {
        await expect(run({ fetchImpl: replyWith(changes) })).rejects.toMatchObject({ category: 'output_truncated' });
    });

    it('reports a refusal as a request this vendor rejected, which fails over', async () => {
        const error = await run({ fetchImpl: fetchReturning(ANTHROPIC_REFUSAL_RESPONSE) }).catch((thrown) => thrown);

        expect(error).toMatchObject({ category: 'provider_request_rejected', vendorCode: 'refusal', providerId: 'anthropic' });
        expect(error.retryable).toBe(true);
        // The vendor's explanation can name what was in the document.
        expect(JSON.stringify({ ...error, message: error.message })).not.toContain('Jane Roe');
    });

    it('reports a reply with no text as malformed', async () => {
        await expect(run({ fetchImpl: replyWith({ content: [{ type: 'thinking', thinking: '', signature: 's' }] }) }))
            .rejects.toMatchObject({ category: 'malformed_response' });
    });
});
