/**
 * The four formats an article can take, how each is built, and which one the
 * next article of a theme takes.
 *
 * Formats rotate in the order below, so an article differs in format from the
 * previous article of its theme (deleted ones included, as the duplicate window
 * holds them): after a news analysis a checklist, then a step-by-step guide,
 * then questions and answers, then an analysis again. A format that does not
 * fit the story is passed over for the next one that does.
 *
 * ## Which format fits which story
 *
 * - **Recruiting:** all four.
 * - **About SafeHaul:** all but the news analysis. It explains a capability,
 *   so there is no news to analyse.
 * - **Industry news:** all four, except for a story led by a Federal Register
 *   document that is neither a rule nor a proposed rule: a notice (an
 *   exemption or waiver decision, an information collection, a meeting) or a
 *   presidential document. That reports a decision or a procedural step, so a
 *   carrier has nothing to tick off or follow step by step, and too little to
 *   answer a set of questions without padding: it stays a news analysis, the
 *   one case where an article may take its theme's previous format.
 *
 * An article from before formats has none stored. They were all written as an
 * analysis (what changed, who it applies to, what to do, what is unclear), so
 * that is the format the rotation goes on from.
 *
 * Every format shares the one structure (`STRUCTURE`): three key points, the
 * body under h2 headings, and "What this means for your fleet" with concrete
 * steps. The sources are listed under the article by the page itself.
 */

const FORMATS = Object.freeze([
    Object.freeze({
        id: 'analysis',
        label: 'News analysis',
        structure: 'Open with what happened and when, in two or three sentences. Then h2 sections on what changed,'
            + ' exactly who it applies to, and what is still unclear or yet to be decided, labelling your reading of'
            + ' the facts as interpretation.',
    }),
    Object.freeze({
        id: 'checklist',
        label: 'Checklist',
        structure: 'Open with a short paragraph on why the list matters now. Then h2 sections that each hold a list'
            + ' of things to check, one item per line, each saying what to check and why, from the material you were'
            + ' given.',
    }),
    Object.freeze({
        id: 'guide',
        label: 'Step-by-step guide',
        structure: 'Open with a short paragraph on the goal and who does the work. Then three to six steps in'
            + ' order, one h2 section each, headed "Step 1: …", "Step 2: …", each saying what to do and what to have'
            + ' ready.',
    }),
    Object.freeze({
        id: 'qa',
        label: 'Questions and answers',
        structure: 'Open with a short paragraph on why carriers are asking. Then four to six h2 headings, each a'
            + ' question a carrier would ask, ending with a question mark, each answered in one or two short'
            + ' paragraphs.',
    }),
]);

const FORMAT_IDS = Object.freeze(FORMATS.map((format) => format.id));
const FORMATS_BY_ID = new Map(FORMATS.map((format) => [format.id, format]));

/** What every article has, whatever its format. */
const STRUCTURE = Object.freeze({
    fleetHeading: 'What this means for your fleet',
    keyPoints: 3,
});

/** The format of an article from before formats: they were all analyses. */
const FORMAT_BEFORE_FORMATS = 'analysis';

/** Federal Register document types that ask something of a carrier. */
const RULE_TYPES = new Set(['Rule', 'Proposed Rule']);

function getFormat(formatId) {
    return FORMATS_BY_ID.get(formatId) || null;
}

/**
 * Whether a format fits a theme's story.
 *
 * @param {string} formatId
 * @param {{ themeId: string, lead?: object|null }} story `lead` is the
 *   candidate a sourced article is written from, with its Federal Register
 *   `documentType` when it has one
 */
function formatFits(formatId, { themeId, lead = null }) {
    if (themeId === 'safehaul-education') return formatId !== 'analysis';
    if (themeId === 'industry-news' && formatId !== 'analysis') {
        const type = lead?.documentType;
        return !type || RULE_TYPES.has(type);
    }
    return FORMAT_IDS.includes(formatId);
}

/**
 * The format of the next article of a theme: the first after its previous
 * article's in the rotation that fits the story and differs from it; a news
 * analysis when none does.
 *
 * @param {object} params
 * @param {string} params.themeId
 * @param {Array<{ theme: string, format?: string|null }>} params.recentPosts
 *   newest first, as `store.recentForDeduplication` reads them
 * @param {object|null} [params.lead] the candidate a sourced article is written from
 * @returns {{ format: object, previous: string|null }} `previous` is the
 *   previous article's format, or null when the theme has none in the window
 */
function chooseFormat({ themeId, recentPosts = [], lead = null }) {
    const last = (Array.isArray(recentPosts) ? recentPosts : []).find((post) => post?.theme === themeId);
    const previous = last ? (FORMATS_BY_ID.has(last.format) ? last.format : FORMAT_BEFORE_FORMATS) : null;
    const start = previous ? FORMAT_IDS.indexOf(previous) : -1;
    for (let step = 1; step <= FORMAT_IDS.length; step += 1) {
        const candidate = FORMAT_IDS[(start + step) % FORMAT_IDS.length];
        if (candidate !== previous && formatFits(candidate, { themeId, lead })) {
            return { format: FORMATS_BY_ID.get(candidate), previous };
        }
    }
    return { format: FORMATS_BY_ID.get('analysis'), previous };
}

module.exports = {
    FORMATS,
    FORMAT_IDS,
    STRUCTURE,
    getFormat,
    formatFits,
    chooseFormat,
};
