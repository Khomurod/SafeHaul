/**
 * What a publishable draft is.
 *
 * The structural validation gate and the word-count floor it enforces,
 * including the owner decisions that set that floor. Extracted from
 * `generate.js`; this runs before the AI verification steps because it is
 * deterministic and free.
 */

const dedupe = require('./dedupe');
const sanitize = require('./sanitize');

/**
 * An article shorter than this is not worth publishing.
 *
 * **150, by owner decision**: the free tiers of both AI providers cannot sustain a
 * longer article, and the alternative is a paid tier. This is recorded at length
 * because it is a deliberate reduction in article substance below the 700-1,200
 * words originally specified — not a constant that drifted.
 *
 * 150 is set below the shortest sound drafts Groq writes, measured rather than
 * chosen, so that a day never passes with nothing published.
 *
 * This is a thin article by any editorial standard, and it is a long way from the
 * 700-1,200 words the brief asked for. It is here because the owner chose a
 * published short article over an unpublished long one, on a free tier, twice.
 * Raising a provider tier is what reverses it.
 *
 * The two free tiers fail in opposite directions: Gemini writes 311-417 words but
 * caps at 20 requests per minute, while Groq is reliably available and reliably
 * terse at 175-213. Gemini leads and will usually clear 300 comfortably; the floor
 * sits below Groq's measured output so that when Gemini's quota is spent, Groq's
 * shorter article still publishes rather than the day producing nothing. The
 * owner's words: "even the 200 word article is okay, if Gemini fails".
 *
 * **There is one enforced number and it is 150.** An earlier revision of this
 * comment said the floor "sits at 200" while the constant read 150, and the prompt
 * asks for at least 300 — three numbers for one rule. The prompt's 300 is an
 * instruction to the model, deliberately above the gate so it aims high rather
 * than at the minimum; 150 is the gate. Under-shooting the prompt is tolerated,
 * padding is still forbidden, and nothing but this constant refuses an article.
 *
 * Three numbers move together — this floor, `maxOutputTokens` in
 * articleGeneration, and `MAX_DOCUMENT_TEXT_CHARS` in fetchSources. Raise all
 * three if a provider tier is upgraded.
 */
const MIN_WORD_COUNT = 150;

/** The longest excerpt and meta description kept, each cut at a sentence (`clipToSentence`). */
const MAX_EXCERPT_CHARS = 320;
const MAX_META_DESCRIPTION_CHARS = 165;
const MIN_SUMMARY_CHARS = 60;

/**
 * A draft's key points, cleaned: strings only, single spaces, no bullet or
 * list number in front, a full stop at the end where a sentence has none, and
 * each once. Their number and length are the editor stage's to judge
 * (`./standards.js`), so a draft with two or four goes through the revision
 * rather than being refused here.
 */
function cleanKeyPoints(value) {
    const points = [];
    for (const raw of Array.isArray(value) ? value : []) {
        if (typeof raw !== 'string') continue;
        // A bullet or a list number only when a space follows it: "3.5 million"
        // and "-5%" keep their figures.
        let point = sanitize.cleanText(raw, 1000).replace(/^(?:[-*•–—]+|\(?\d{1,2}[.)])\s+/, '').trim();
        if (!point) continue;
        if (!/[.!?]["'’”)]*$/.test(point)) point = `${point}.`;
        if (!points.some((known) => known.toLowerCase() === point.toLowerCase())) points.push(point);
    }
    return points;
}

/**
 * Structural validation of a generated draft. Runs before the AI verification
 * step because it is deterministic and free.
 */
function validateDraft(article) {
    const problems = [];
    const title = sanitize.cleanText(article?.title, 200);
    const slug = sanitize.slugify(title);
    const blocks = sanitize.sanitizeBlocks(article?.blocks);
    const words = sanitize.wordCount(blocks);

    if (title.length < 20) problems.push('title too short');
    if (title.length > 110) problems.push('title too long');
    if (!sanitize.isValidSlug(slug)) problems.push('title does not yield a usable slug');
    if (blocks.length < 4) problems.push('too few content blocks survived sanitization');
    if (words < MIN_WORD_COUNT) problems.push(`article too short (${words} words)`);

    // Whole sentences, cut at a sentence or a word when too long: a plain
    // slice cut them mid-word on every card ("compliance ch", "the tool's li").
    const metaDescription = sanitize.clipToSentence(article?.metaDescription, MAX_META_DESCRIPTION_CHARS, { minChars: MIN_SUMMARY_CHARS });
    if (metaDescription.length < MIN_SUMMARY_CHARS) problems.push('meta description too short');

    const excerpt = sanitize.clipToSentence(article?.excerpt, MAX_EXCERPT_CHARS, { minChars: MIN_SUMMARY_CHARS });
    if (excerpt.length < MIN_SUMMARY_CHARS) problems.push('excerpt too short');

    // A heading identical to the title reads as a duplicated document title.
    const duplicateHeading = blocks.some(
        (block) => block.type === 'heading' && dedupe.normalizeTitle(block.text) === dedupe.normalizeTitle(title),
    );
    if (duplicateHeading) problems.push('a heading repeats the title');

    return {
        ok: problems.length === 0, problems, title, slug, blocks, words, metaDescription, excerpt,
        keyPoints: cleanKeyPoints(article?.keyPoints),
    };
}

module.exports = {
    MIN_WORD_COUNT,
    MAX_EXCERPT_CHARS,
    MAX_META_DESCRIPTION_CHARS,
    cleanKeyPoints,
    validateDraft,
};
