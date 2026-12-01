/**
 * Content sanitization and slug generation.
 *
 * The article body is produced by an AI model and rendered into a public HTML
 * page, so it is treated as hostile input. Rather than trying to filter
 * dangerous HTML out of a free-form string, the generator is required to return
 * *structured blocks*, and this module renders those blocks to HTML itself.
 * That inverts the trust: nothing the model writes is ever interpreted as
 * markup, because the markup is ours and only the text is theirs.
 *
 * Consequences worth stating: no script can execute, no event handler can be
 * attached, no `javascript:` link can be followed, no iframe or object can be
 * embedded, and no unclosed tag can break out of the article container —
 * because none of those constructs survive as anything but escaped text.
 */

const { escapeHtml } = require('../../shared/plainText');

/** Block types the renderer knows. Anything else is dropped. */
const BLOCK_TYPES = Object.freeze(['heading', 'paragraph', 'list', 'quote']);

const MAX_BLOCKS = 60;
const MAX_TEXT_CHARS = 4000;
const MAX_LIST_ITEMS = 15;
const MAX_SLUG_CHARS = 80;

/** Only these schemes may appear in a rendered link. */
const ALLOWED_LINK_SCHEMES = Object.freeze(['https:', 'http:']);


/**
 * Strips control characters and collapses whitespace.
 *
 * Control characters are removed because they can be used to obscure content
 * from a reviewer while remaining meaningful to a parser.
 */
function cleanText(value, maxChars = MAX_TEXT_CHARS) {
    return String(value ?? '')
        // eslint-disable-next-line no-control-regex
        .replace(/[\u0000-\u001F\u007F]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, maxChars);
}

/**
 * Validates a URL for use in a link or an image.
 *
 * @returns {string|null} the URL, or null when it is not safely usable
 */
function safeUrl(value) {
    if (typeof value !== 'string' || value.length > 2000) return null;
    let parsed;
    try {
        parsed = new URL(value.trim());
    } catch {
        return null;
    }
    if (!ALLOWED_LINK_SCHEMES.includes(parsed.protocol)) return null;
    return parsed.toString();
}

/**
 * Normalizes one content block, or returns null to drop it.
 */
function normalizeBlock(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const type = String(raw.type || '').toLowerCase();
    if (!BLOCK_TYPES.includes(type)) return null;

    if (type === 'list') {
        const items = (Array.isArray(raw.items) ? raw.items : [])
            .slice(0, MAX_LIST_ITEMS)
            .map((item) => cleanText(item, 500))
            .filter(Boolean);
        return items.length > 0 ? { type, items } : null;
    }

    if (type === 'heading') {
        const text = cleanText(raw.text, 200);
        if (!text) return null;
        // Only h2 and h3 are permitted: the page owns its single h1, so an
        // article cannot introduce a competing document title.
        const level = raw.level === 3 ? 3 : 2;
        return { type, level, text };
    }

    const text = cleanText(raw.text);
    return text ? { type, text } : null;
}

/**
 * Normalizes a generated block list.
 *
 * @param {Array} blocks
 * @returns {Array} sanitized blocks
 */
function sanitizeBlocks(blocks) {
    if (!Array.isArray(blocks)) return [];
    return blocks
        .slice(0, MAX_BLOCKS)
        .map(normalizeBlock)
        .filter(Boolean);
}

/**
 * Renders sanitized blocks to HTML.
 *
 * Every piece of model-supplied text goes through `escapeHtml`. The tags come
 * from this function, never from the content.
 */
function renderBlocksToHtml(blocks) {
    return sanitizeBlocks(blocks).map((block) => {
        switch (block.type) {
            case 'heading':
                return `<h${block.level}>${escapeHtml(block.text)}</h${block.level}>`;
            case 'list':
                return `<ul>${block.items.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`;
            case 'quote':
                return `<blockquote><p>${escapeHtml(block.text)}</p></blockquote>`;
            case 'paragraph':
            default:
                return `<p>${escapeHtml(block.text)}</p>`;
        }
    }).join('\n');
}

/**
 * Plain text of an article, for word counts and the two claim checks. One block
 * or list item per line, so a heading or a bullet without a full stop stays its
 * own sentence for the SafeHaul claim check (`claimScope.js`).
 */
function blocksToPlainText(blocks) {
    return sanitizeBlocks(blocks).map((block) => (
        block.type === 'list' ? block.items.join('\n') : block.text
    )).join('\n');
}

/**
 * Words a full stop follows inside a sentence: titles, "Nos.", "St.", the
 * months and the like. With initials ("J.") and dotted abbreviations
 * ("U.S.", "C.F.R.", "e.g."), never taken for the end of one. "No." is one
 * only before a number or a code (`endsSentence`).
 */
const ABBREVIATIONS = new Set([
    'mr', 'mrs', 'ms', 'dr', 'jr', 'sr', 'st', 'nos', 'vs', 'etc', 'inc', 'co', 'corp', 'ltd', 'gov',
    'sen', 'rep', 'dept', 'approx', 'est', 'fig', 'vol', 'sec', 'ave', 'blvd', 'jan', 'feb', 'mar', 'apr',
    'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec',
]);

/**
 * Whether the stop at `at` ends a sentence: not after an initial or an
 * abbreviation, and not followed by a word in lower case. "No." is "number"
 * before a number or a code ("No. 5", "Docket No. FMCSA-2026-0101"), and
 * anywhere else the word "no", which can end a sentence.
 */
function endsSentence(text, at, end) {
    if (/^\s*[a-z]/.test(text.slice(end))) return false;
    if (text[at] !== '.') return true;
    const word = (/[A-Za-z.]+$/.exec(text.slice(0, at)) || [''])[0];
    if (word.toLowerCase() === 'no') return !/^\s*\S*\d/.test(text.slice(end));
    return !/^[A-Za-z]$/.test(word) && !/[A-Za-z]\.[A-Za-z]/.test(word) && !ABBREVIATIONS.has(word.toLowerCase());
}

/** A stop that may end a sentence, with any closing quote or bracket, before a space or the end. */
const SENTENCE_STOP = /[.!?]["'’”)\]]*(?=\s|$)/g;

/**
 * How many sentences a text holds, by the rules `clipToSentence` cuts by: a
 * stop after "U.S.", "Jan." or an initial ends none.
 *
 * @param {unknown} value
 * @returns {number} 0 for an empty text
 */
function sentenceCount(value) {
    const text = cleanText(value);
    if (!text) return 0;
    let inside = 0;
    for (const match of text.matchAll(SENTENCE_STOP)) {
        const at = match.index + match[0].length;
        if (at < text.length && endsSentence(text, match.index, at)) inside += 1;
    }
    return inside + 1;
}

/**
 * A summary (an excerpt, a meta description) of at most `maxChars`, cut only
 * where a reader would not see a cut: after the last whole sentence that fits,
 * when that leaves at least `minChars`; else after the last whole word, with
 * an ellipsis. Never inside a word, as a plain `slice` did ("compliance ch"),
 * nor after "U.S." or "No.", which end no sentence. Only a single word longer
 * than the whole limit is cut, as nothing else can be.
 *
 * @param {unknown} value
 * @param {number} maxChars
 * @param {{ minChars?: number }} [options] the shortest a sentence cut may leave
 * @returns {string}
 */
function clipToSentence(value, maxChars, { minChars = 0 } = {}) {
    const text = cleanText(value);
    if (text.length <= maxChars) return text;
    let end = -1;
    for (const match of text.slice(0, maxChars + 1).matchAll(SENTENCE_STOP)) {
        const at = match.index + match[0].length;
        if (at <= maxChars && endsSentence(text, match.index, at)) end = at;
    }
    if (end > 0 && end >= minChars) return text.slice(0, end);
    const room = text.slice(0, maxChars);
    const space = room.lastIndexOf(' ');
    const words = (space > 0 ? room.slice(0, space) : room.slice(0, maxChars - 1)).replace(/[\s,;:–—-]+$/, '');
    return `${words}…`;
}

/** The first sentence of a text, bounded: an article's opening line. */
function firstSentence(value) {
    const [sentence] = cleanText(value, 1000).split(/(?<=[.!?])\s+/);
    return cleanText(sentence, 240);
}

function wordCount(blocks) {
    const text = blocksToPlainText(blocks);
    return text ? text.split(/\s+/).filter(Boolean).length : 0;
}

/**
 * Builds a URL-safe slug.
 *
 * Restricted to lowercase ASCII letters, digits and single hyphens, so a slug
 * can be placed in a path and compared for equality without normalization
 * surprises.
 */
function slugify(title) {
    const base = String(title || '')
        .normalize('NFKD')
        .replace(/[\u0300-\u036F]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, MAX_SLUG_CHARS)
        .replace(/-+$/g, '');
    return base;
}

/** Whether a slug arriving from a public URL is one we could have produced. */
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function isValidSlug(slug) {
    return typeof slug === 'string'
        && slug.length > 0
        && slug.length <= MAX_SLUG_CHARS
        && SLUG_PATTERN.test(slug);
}

module.exports = {
    BLOCK_TYPES,
    MAX_BLOCKS,
    MAX_SLUG_CHARS,
    SLUG_PATTERN,
    escapeHtml,
    cleanText,
    clipToSentence,
    sentenceCount,
    safeUrl,
    sanitizeBlocks,
    renderBlocksToHtml,
    blocksToPlainText,
    firstSentence,
    wordCount,
    slugify,
    isValidSlug,
};
