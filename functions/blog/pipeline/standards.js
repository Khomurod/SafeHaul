/**
 * The house rules the editor stage checks without an AI (`./editor.js`): the
 * headline must not repeat the pattern of a recent one, and every article has
 * the one structure (`./formats.js` `STRUCTURE`): exactly three key points and
 * a "What this means for your fleet" section, the last h2, with concrete steps.
 *
 * Each broken rule is a failed point of the editor's, beside its six scores: a
 * draft that breaks one goes through the one revision, with the rule as its
 * first remark, whatever it scored. A revision that still breaks one is not
 * published, under the outcome that names the kind of problem: a repeated
 * headline is `skipped_not_original`, a missing structure `skipped_validation`,
 * its `detail` starting `revision:`. Neither closes the day: only the editor's
 * score does that, so a refused revision leaves the day to the next theme, as
 * any refused draft does, and never lowers the bar.
 *
 * Deterministic and free, like the SafeHaul claim check: no model judges
 * whether a headline repeats, and none can be talked out of it.
 */

const dedupe = require('./dedupe');
const { OUTCOME } = require('./outcomes');
const { STRUCTURE } = require('./formats');
const { sentenceCount } = require('./sanitize');

/** The recent headlines a new one must not echo, newest first. */
const TITLE_PATTERN_WINDOW = 10;

/**
 * A key point is one short sentence: these many words at most, and characters,
 * and no second sentence, counted as `clipToSentence` cuts ("U.S." ends none).
 */
const KEY_POINT_MAX_WORDS = 40;
const KEY_POINT_MAX_CHARS = 240;
const KEY_POINT_MIN_WORDS = 3;

/**
 * A headline's words, lower case, without punctuation or stop words, nor the
 * lone letters an apostrophe leaves ("driver's" is "driver s").
 */
function significantWords(text) {
    return dedupe.normalizeTitle(text).split(' ')
        .filter((word) => word && !dedupe.STOP_WORDS.has(word) && !/^[a-z]$/.test(word));
}

/** The words after a headline's first colon, or '' when it has none. */
function afterColon(title) {
    const at = String(title || '').indexOf(':');
    return at === -1 ? '' : significantWords(String(title).slice(at + 1)).join(' ');
}

const firstThree = (words) => (words.length >= 3 ? words.slice(0, 3).join(' ') : '');
const lastThree = (words) => (words.length >= 3 ? words.slice(-3).join(' ') : '');

/**
 * The recent headline a new one repeats the pattern of, ignoring case and stop
 * words: the same words after a colon, or the same first or last three words.
 *
 * @param {string} title
 * @param {string[]} recentTitles newest first; the first `TITLE_PATTERN_WINDOW` count
 * @returns {{ title: string, why: string }|null}
 */
function titlePatternRepeat(title, recentTitles = []) {
    const words = significantWords(title);
    const tail = afterColon(title);
    for (const recent of (Array.isArray(recentTitles) ? recentTitles : []).slice(0, TITLE_PATTERN_WINDOW)) {
        if (typeof recent !== 'string' || !recent.trim()) continue;
        const theirs = significantWords(recent);
        if (tail && tail === afterColon(recent)) return { title: recent, why: 'the same words after the colon' };
        if (firstThree(words) && firstThree(words) === firstThree(theirs)) return { title: recent, why: 'the same first three words' };
        if (lastThree(words) && lastThree(words) === lastThree(theirs)) return { title: recent, why: 'the same last three words' };
    }
    return null;
}

/** Why a draft's key points (as `validateDraft` cleaned them) are not three short sentences, or null. */
function keyPointsProblem(keyPoints) {
    const points = Array.isArray(keyPoints) ? keyPoints : [];
    if (points.length !== STRUCTURE.keyPoints) {
        return `${points.length || 'no'} key point${points.length === 1 ? '' : 's'}, exactly ${STRUCTURE.keyPoints} needed`;
    }
    const long = points.find((point) => {
        const words = point.split(/\s+/).filter(Boolean).length;
        return words < KEY_POINT_MIN_WORDS || words > KEY_POINT_MAX_WORDS || point.length > KEY_POINT_MAX_CHARS
            || sentenceCount(point) > 1;
    });
    return long ? 'a key point is not one short sentence' : null;
}

const FLEET_HEADING = /^what (?:this|it) means for (?:your|a|the) fleet\b/;

/** The concrete steps the fleet section lists, as the author is asked for them. */
const FLEET_MIN_STEPS = 3;
const FLEET_MAX_STEPS = 5;

/**
 * Why a draft does not end with a "What this means for your fleet" section,
 * its last h2, listing three to five steps, or null. The section may hold h3s.
 */
function fleetSectionProblem(blocks) {
    const list = Array.isArray(blocks) ? blocks : [];
    const isFleet = (block) => block?.type === 'heading' && FLEET_HEADING.test(dedupe.normalizeTitle(block.text));
    if (!list.some(isFleet)) return `no "${STRUCTURE.fleetHeading}" section`;
    const at = list.findLastIndex((block) => block?.type === 'heading' && block.level === 2);
    if (at === -1 || !isFleet(list[at])) return `the "${STRUCTURE.fleetHeading}" section is not the last h2 of the body`;
    let steps = 0;
    // The last h2, so the section runs to the end of the body.
    for (const block of list.slice(at + 1)) {
        if (block?.type === 'list') steps += block.items.length;
    }
    if (steps >= FLEET_MIN_STEPS && steps <= FLEET_MAX_STEPS) return null;
    return `the "${STRUCTURE.fleetHeading}" section lists ${steps || 'no'} concrete step${steps === 1 ? '' : 's'}, three to five needed`;
}

/**
 * The house rules a checked draft breaks, the headline first: each with the
 * outcome a revision that still broke it is refused under, the `detail` for
 * the ledger, and the remark that tells the author what to change.
 *
 * @param {object} validated `validateDraft`'s pass for the draft
 * @param {{ recentTitles?: string[] }} context the latest headlines, newest first
 * @returns {Array<{ rule: string, outcome: string, detail: string, remark: string }>}
 */
function houseRuleProblems(validated, { recentTitles = [] } = {}) {
    const problems = [];
    const repeat = titlePatternRepeat(validated?.title, recentTitles);
    if (repeat) {
        problems.push({
            rule: 'headline',
            outcome: OUTCOME.SKIPPED_NOT_ORIGINAL,
            detail: `the headline repeats the pattern of a recent one, "${repeat.title}" (${repeat.why})`,
            remark: `Write a headline in a pattern of your own: it shares ${repeat.why} with the recent headline "${repeat.title}".`,
        });
    }
    const points = keyPointsProblem(validated?.keyPoints);
    if (points) {
        problems.push({
            rule: 'key_points',
            outcome: OUTCOME.SKIPPED_VALIDATION,
            detail: `key points: ${points}`,
            remark: `Give exactly ${STRUCTURE.keyPoints} key points, each one short sentence a reader should take away.`,
        });
    }
    const section = fleetSectionProblem(validated?.blocks);
    if (section) {
        problems.push({
            rule: 'fleet_section',
            outcome: OUTCOME.SKIPPED_VALIDATION,
            detail: section,
            remark: `End the body with an h2 section headed "${STRUCTURE.fleetHeading}": a list of three to five concrete steps.`,
        });
    }
    return problems;
}

module.exports = {
    TITLE_PATTERN_WINDOW,
    titlePatternRepeat,
    keyPointsProblem,
    fleetSectionProblem,
    houseRuleProblems,
};
