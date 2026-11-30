// functions/ai/registry/modelCandidates.js
//
// Which models in a vendor's catalogue the daily model check may try for a
// lane, in the order it tries them.
//
// A candidate is only a name worth one test: nothing joins a lane until it has
// read the fake licence, or answered the structured probe, correctly
// (`../tasks/modelVerification.js`). So the rules here can stay simple, and they
// are deliberately narrow: stable, dated or versioned names only, never a
// preview, an experiment, or a moving alias such as `-latest`, which a vendor
// can repoint without a word. A provider with no rules here is still checked,
// but only on the versions it already has.
//
// Vendor knowledge, so it lives in the registry beside the model lists.

const { LANES } = require('./capabilities');

/** `gemini-3.6-flash` → [3, 6]: newer first. */
function versionOf(id) {
    const match = /(\d+(?:\.\d+)*)/.exec(id);
    return match ? match[1].split('.').map(Number) : [];
}

function newerFirst(a, b) {
    const left = versionOf(a.id);
    const right = versionOf(b.id);
    for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
        const difference = (right[index] || 0) - (left[index] || 0);
        if (difference !== 0) return difference;
    }
    return a.id.localeCompare(b.id);
}

/** The first pattern a name matches decides its place; names matching none are not candidates. */
function byPreference(patterns) {
    return (entries) => entries
        .map((item) => ({ item, rank: patterns.findIndex((pattern) => pattern.test(item.id)) }))
        .filter(({ rank }) => rank >= 0)
        .sort((a, b) => a.rank - b.rank || newerFirst(a.item, b.item))
        .map(({ item }) => item.id);
}

const usable = (item) => item.chat !== false && !item.deprecated && !item.alias;

/**
 * `claude-sonnet-5-5` → line `sonnet`, version [5, 5]. Anthropic writes a
 * version with hyphens. The minor part is one or two digits, so a dated
 * snapshot (`claude-sonnet-4-20250514`) is not read as version [4, 20250514].
 */
const CLAUDE_NAME = /^claude-(sonnet|haiku)-(\d{1,2})(?:-(\d{1,2}))?$/;
/** The lines the check may pick, preferred first. */
const CLAUDE_LINES = Object.freeze(['sonnet', 'haiku']);
/**
 * The oldest generation the check may pick. Earlier Sonnet and Haiku versions
 * cost more than their 5.5 successors, and Haiku 4.5 refuses the `effort` the
 * adapter sends.
 */
const CLAUDE_FIRST_GENERATION = 5;

/**
 * Claude candidates: the Sonnet line, then the Haiku line, newest first.
 * Opus, Fable and Mythos cost more and are never candidates, so the check
 * cannot move Claude to a pricier line. The catalogue's own `line` must agree
 * with the name: Anthropic says not to infer a line from an id.
 */
function claudeCandidates(accepts) {
    return (entries) => entries
        .flatMap((item) => {
            const name = CLAUDE_NAME.exec(item.id);
            const generation = name ? Number(name[2]) : 0;
            if (!name || name[1] !== item.line || generation < CLAUDE_FIRST_GENERATION || !accepts(item)) return [];
            return [{ id: item.id, rank: CLAUDE_LINES.indexOf(name[1]), version: [generation, Number(name[3] || 0)] }];
        })
        .sort((a, b) => a.rank - b.rank || b.version[0] - a.version[0] || b.version[1] - a.version[1])
        .map(({ id }) => id);
}

const RULES = Object.freeze({
    // Every stable Flash model reads images and answers in a schema; Pro is left
    // out because its free allowance is too small to serve a lane.
    gemini: {
        [LANES.VISION]: byPreference([/^gemini-\d+(?:\.\d+)?-flash$/, /^gemini-\d+(?:\.\d+)?-flash-lite$/]),
        [LANES.TEXT]: byPreference([/^gemini-\d+(?:\.\d+)?-flash$/, /^gemini-\d+(?:\.\d+)?-flash-lite$/]),
    },
    // Groq's catalogue does not say which models read images, so photos are
    // offered only the families that do.
    groq: {
        [LANES.VISION]: byPreference([/^qwen\/qwen\d+(?:\.\d+)?-\d+b$/, /^meta-llama\/llama-4-(?:scout|maverick)-[\w.-]+$/]),
        [LANES.TEXT]: byPreference([/^openai\/gpt-oss-\d+b$/, /^qwen\/qwen\d+(?:\.\d+)?-\d+b$/]),
    },
    // Mistral says which models read images. Dated names only; the Ministral
    // family first, because a free key can call it (the free plan gives Medium
    // and Small a limit of zero).
    mistral: {
        [LANES.VISION]: (entries) => byPreference([/^ministral-\d+b-\d{4}$/, /^(?:mistral-small|pixtral)-[\w-]*\d{4}$/, /^mistral-medium-\d{4}$/])(
            entries.filter((item) => item.vision === true),
        ),
        [LANES.TEXT]: byPreference([/^ministral-\d+b-\d{4}$/, /^mistral-small-\d{4}$/, /^mistral-medium-\d{4}$/]),
    },
    // Anthropic says which models read images.
    anthropic: {
        [LANES.VISION]: claudeCandidates((item) => item.vision === true),
        [LANES.TEXT]: claudeCandidates(() => true),
    },
});

/**
 * The catalogue's candidates for a lane, best first, without the versions the
 * lane already has.
 *
 * @param {string} providerId
 * @param {string} lane
 * @param {object[]} entries catalogue entries (`../tasks/modelCatalogue.js`)
 * @param {string[]} [current] versions already in the lane
 * @returns {string[]}
 */
function candidatesFor(providerId, lane, entries, current = []) {
    const rule = RULES[providerId]?.[lane];
    if (!rule) return [];
    const have = new Set(current);
    return [...new Set(rule((entries || []).filter(usable)))].filter((id) => !have.has(id));
}

module.exports = { candidatesFor };
