/**
 * Anthropic Claude adapter.
 *
 * Targets the Messages API (`POST /v1/messages`), authenticated with the
 * `x-api-key` header and written for one API version, named in
 * `anthropic-version`. Every request is one user turn: the images first, as
 * base64 blocks, then the text. Structured output uses `output_config.format`
 * with a JSON schema, and the router validates the answer against the task's
 * own schema, as it does for every vendor.
 *
 * Three things differ from the other adapters, each by Anthropic's
 * documentation (read 2026-11-30):
 *
 *  - **No `temperature`.** Claude Sonnet 5.5 and Haiku 5.5 answer a
 *    non-default sampling value with a 400, and API version `2026-10-21`
 *    refuses `temperature`, `top_p` and `top_k` on every model, so the
 *    caller's temperature is not sent.
 *  - **Claude thinks before it answers.** Adaptive thinking is on by default
 *    on these models, and its tokens count toward `max_tokens`, so they get
 *    room of their own (THINKING_HEADROOM_TOKENS) and EFFORT keeps them few.
 *  - **A schema it cannot enforce in full.** See `toAnthropicSchema`.
 */

const { postJson } = require('./http');
const { splitDataUrl } = require('./gemini');
const { AiError } = require('../router/errors');
const { STRUCTURED_MODE, resolveStructuredMode } = require('../registry/providers');
const { applyPromptCarriedSchema } = require('./structuredOutput');
const { normalizeUsage } = require('./usage');

const MESSAGES_PATH = '/messages';

/** The API version every request is written for, the catalogue read included. */
const ANTHROPIC_VERSION = '2026-10-21';

/**
 * Extra `max_tokens` for Claude's thinking, which is charged against the same
 * budget as the answer. Same reasoning as the Gemini adapter: a caller asking
 * for 450 tokens of JSON is asking for 450 tokens *of JSON*. A ceiling, not a
 * spend, and `max_tokens` does not count against Anthropic's output-token rate
 * limit, which counts only what is generated.
 */
const THINKING_HEADROOM_TOKENS = 2048;

/**
 * How much Claude thinks. At `low` it keeps its thinking short and skips it on
 * most simple requests, the level Anthropic recommends for simple, high-volume
 * work; it is meant to keep a document read inside its 20-25 s per-attempt
 * ceiling, which no live run has measured yet. Left out, the default is `high`
 * on Sonnet 5.5 and `medium` on Haiku 5.5.
 */
const EFFORT = 'low';

/** Stop reasons that mean the answer was cut off: even its partial text is unusable. */
const TRUNCATED_STOPS = Object.freeze(['max_tokens', 'model_context_window_exceeded']);

/** The string formats Anthropic's structured outputs accept. */
const SUPPORTED_FORMATS = Object.freeze([
    'date-time', 'time', 'date', 'duration', 'email', 'hostname', 'uri', 'ipv4', 'ipv6', 'uuid',
]);

/** Keywords sent as they are. Any other keyword is restated in the description. */
const SENT_AS_IS = Object.freeze([
    'type', 'description', 'title', 'enum', 'const', 'default', 'required', 'pattern', '$ref',
]);

/** The two headers every Anthropic request carries: the key, and the API version. */
function anthropicHeaders(apiKey) {
    return { 'x-api-key': apiKey, 'anthropic-version': ANTHROPIC_VERSION };
}

const mapSchemas = (map) => Object.fromEntries(
    Object.entries(map || {}).map(([name, child]) => [name, toAnthropicSchema(child)]),
);

/**
 * The schema Anthropic is sent, built from the task's.
 *
 * Anthropic's structured outputs answer a 400 to numerical and string-length
 * limits (`minimum`, `maxLength` …), to array limits beyond `minItems` of 0 or
 * 1, to string formats outside its list, and to an object whose
 * `additionalProperties` is not `false`. Its own SDKs send a reduced schema and
 * restate what they removed in the field's description (`{minLength: 20}`), so
 * Claude still knows the limit; this does the same.
 *
 * Nothing is lost: the router validates the answer against the task's whole
 * schema (`../router/output.js`), so a reply that breaks a limit Claude was
 * only told about fails over like any other invalid answer. The task's schema
 * is never changed; a new one is built.
 */
function toAnthropicSchema(schema) {
    if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return schema;
    const sent = {};
    const restated = [];
    for (const [key, value] of Object.entries(schema)) {
        // Set to `false` on every object below, whatever the task said.
        if (key === 'additionalProperties') continue;
        if (key === 'properties' || key === '$defs' || key === 'definitions') {
            sent[key] = mapSchemas(value);
        } else if (key === 'items') {
            sent.items = toAnthropicSchema(value);
        } else if (key === 'anyOf' || key === 'allOf') {
            sent[key] = Array.isArray(value) ? value.map(toAnthropicSchema) : value;
        } else if (SENT_AS_IS.includes(key)
            || (key === 'minItems' && (value === 0 || value === 1))
            || (key === 'format' && SUPPORTED_FORMATS.includes(value))) {
            sent[key] = value;
        } else {
            restated.push(`${key}: ${JSON.stringify(value)}`);
        }
    }
    const isObject = sent.type === 'object' || (Array.isArray(sent.type) && sent.type.includes('object'));
    if (isObject || sent.properties) sent.additionalProperties = false;
    if (restated.length > 0) {
        sent.description = [sent.description, `{${restated.join(', ')}}`].filter(Boolean).join('\n\n');
    }
    return sent;
}

/**
 * One image as a base64 block. `image/jpg` is not a media type Anthropic
 * accepts (JPEG, PNG, GIF and WebP, as `image/jpeg` …), though SafeHaul's
 * callers let it through.
 */
function imageBlock(dataUrl, providerId) {
    const { mimeType, data } = splitDataUrl(dataUrl, providerId);
    const mediaType = mimeType.toLowerCase() === 'image/jpg' ? 'image/jpeg' : mimeType.toLowerCase();
    return { type: 'image', source: { type: 'base64', media_type: mediaType, data } };
}

/**
 * The answer: the `text` blocks of `content`, in order. A `thinking` block is
 * Claude's private reasoning (empty by default, the reasoning itself withheld)
 * and must never be folded into an article or JSON the router is about to
 * parse, so blocks are chosen by type.
 */
function extractText(payload) {
    const blocks = Array.isArray(payload?.content) ? payload.content : [];
    return blocks
        .filter((block) => block?.type === 'text' && typeof block.text === 'string')
        .map((block) => block.text)
        .join('');
}

const anthropicAdapter = {
    id: 'anthropic',
    async execute(context) {
        const {
            provider, model, systemInstructions, inputText, images, schema,
            maxOutputTokens, timeoutMs, parentSignal, credentials, fetchImpl,
        } = context;

        const structuredMode = resolveStructuredMode(provider, context.capability);
        const promptText = applyPromptCarriedSchema({ inputText, schema, structuredMode });
        const content = (Array.isArray(images) ? images : []).map((image) => imageBlock(image.dataUrl, provider.id));
        content.push({ type: 'text', text: promptText });

        const body = {
            model,
            // See THINKING_HEADROOM_TOKENS: the caller's budget is for the
            // visible answer, so thinking gets its own allowance on top.
            max_tokens: maxOutputTokens + THINKING_HEADROOM_TOKENS,
            messages: [{ role: 'user', content }],
            // No `thinking` field: adaptive thinking is the default, and EFFORT
            // is its control.
            output_config: { effort: EFFORT },
        };
        if (systemInstructions) body.system = systemInstructions;
        if (schema && structuredMode === STRUCTURED_MODE.ANTHROPIC_OUTPUT_FORMAT) {
            body.output_config.format = { type: 'json_schema', schema: toAnthropicSchema(schema) };
        }

        const payload = await postJson({
            url: `${provider.apiBaseUrl}${MESSAGES_PATH}`,
            headers: anthropicHeaders(credentials.apiKey),
            body,
            timeoutMs,
            provider,
            parentSignal,
            fetchImpl,
        });

        // Checked before the content, which may be partial or empty. A safety
        // classifier declined this request: the vendor refused it, so the next
        // version and then the next provider are asked, and nothing rests,
        // because another request may be fine.
        if (payload?.stop_reason === 'refusal') {
            throw new AiError('provider_request_rejected', 'The model declined the request (refusal).', {
                providerId: provider.id,
                vendorCode: 'refusal',
            });
        }
        // The budget ran out, thinking included, before the answer was done.
        if (TRUNCATED_STOPS.includes(payload?.stop_reason)) {
            throw new AiError('output_truncated', `Stopped at ${payload.stop_reason} before finishing.`, {
                providerId: provider.id,
            });
        }
        const text = extractText(payload);
        if (!text.trim()) {
            throw new AiError('malformed_response', 'Response contained no assistant text.', {
                providerId: provider.id,
            });
        }
        return { text, model, usage: normalizeUsage(payload) };
    },
};

module.exports = {
    anthropicAdapter,
    anthropicHeaders,
    toAnthropicSchema,
    extractText,
    ANTHROPIC_VERSION,
    THINKING_HEADROOM_TOKENS,
    EFFORT,
};
