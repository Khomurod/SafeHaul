/**
 * The editor's bar, the figures Super Admin → Blog Posts shows, the examples
 * the author is shown, and the standing notes the editor's lessons become.
 *
 * Pure functions over the published articles the editor scored
 * (`store.recentScoredPosts`, newest first), so the pipeline and the screen
 * work every figure out the same way. Older articles have no score and are
 * never among them.
 *
 * ## The bar
 *
 * The average overall score of the 10 most recent published articles that
 * have one, never below 7 and never above 8.5, to one decimal. It rises with
 * the blog: every article that publishes reached the bar it was judged
 * against, so the average tends to climb. The cap is what stops that for
 * good. Only published articles count, so a bar above what the editor gives
 * most drafts would refuse every draft, no new score would ever bring it
 * down, and the blog would stop.
 */

const { cleanText, firstSentence } = require('./sanitize');

const BAR_FLOOR = 7;
const BAR_CAP = 8.5;
/** How many of the latest scored articles set the bar. */
const BAR_WINDOW = 10;
/** Standing notes kept at most; past it the oldest drop. */
const MAX_LESSONS = 20;
/** The best recent articles the author is shown. */
const EXAMPLE_COUNT = 2;

function tenth(value) {
    return Math.round((value + Number.EPSILON) * 10) / 10;
}

/** An article's overall score, or null for one the editor never scored. */
function scoreOf(post) {
    const overall = post?.editorReview?.overall;
    return typeof overall === 'number' && Number.isFinite(overall) ? overall : null;
}

function averageOf(posts) {
    const scores = posts.map(scoreOf).filter((score) => score !== null);
    if (scores.length === 0) return null;
    return tenth(scores.reduce((sum, score) => sum + score, 0) / scores.length);
}

/**
 * The bar a new article is judged against.
 *
 * @param {object[]} scored scored published articles, newest first
 * @returns {number}
 */
function qualityBar(scored) {
    const average = averageOf((Array.isArray(scored) ? scored : []).slice(0, BAR_WINDOW));
    if (average === null) return BAR_FLOOR;
    return Math.min(BAR_CAP, Math.max(BAR_FLOOR, average));
}

/**
 * What the screen says about the bar: the bar, the average it comes from and
 * how the latest scored article moved that average (the same window one
 * article earlier). Pass one article more than the window to have that.
 *
 * @param {object[]} scored scored published articles, newest first
 */
function qualityFigures(scored) {
    const list = Array.isArray(scored) ? scored : [];
    const window = list.slice(0, BAR_WINDOW);
    return {
        bar: qualityBar(list),
        floor: BAR_FLOOR,
        cap: BAR_CAP,
        window: BAR_WINDOW,
        average: averageOf(window),
        count: window.length,
        previousAverage: averageOf(list.slice(1, BAR_WINDOW + 1)),
    };
}

/**
 * The two best-scored of the latest scored articles, as the author sees them:
 * the title and the first sentence, to keep the prompt small. A tie goes to
 * the newer.
 */
function examplesFrom(scored) {
    return (Array.isArray(scored) ? scored : []).slice(0, BAR_WINDOW)
        .map((post, index) => ({ post, index }))
        .sort((a, b) => (scoreOf(b.post) - scoreOf(a.post)) || (a.index - b.index))
        .slice(0, EXAMPLE_COUNT)
        .map(({ post }) => {
            const lead = (Array.isArray(post.contentBlocks) ? post.contentBlocks : [])
                .find((block) => block?.type === 'paragraph' && block.text);
            return { title: cleanText(post.title, 160), opening: lead ? firstSentence(lead.text) : '' };
        })
        .filter((example) => example.title);
}

/**
 * A lesson's words for comparison: lower case, contractions spelt out, no
 * punctuation. "Don't open with a definition." and "do not open with a
 * definition" are one lesson.
 */
function lessonKey(text) {
    return String(text ?? '')
        .toLowerCase()
        .replace(/[‘’]/g, "'")
        .replace(/\bcan't\b/g, 'cannot')
        .replace(/\bwon't\b/g, 'will not')
        .replace(/n't\b/g, ' not')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
}

/**
 * The standing notes with one review's lessons merged in, newest first.
 *
 * A lesson already kept (the same words, by `lessonKey`) moves to the front in
 * its newest wording, keeping when it was first given and counting how often
 * the editor has given it. Past `MAX_LESSONS` the oldest drop: the ones the
 * editor has not repeated for longest.
 *
 * @param {Array<{ text: string, addedAt: string, lastSeenAt: string, times: number }>} current
 * @param {string[]} lessons one review's, most important first
 * @param {string} at ISO time of the review
 */
function mergeLessons(current, lessons, at) {
    let kept = (Array.isArray(current) ? current : [])
        .filter((lesson) => typeof lesson?.text === 'string' && lessonKey(lesson.text));
    const incoming = [];
    for (const value of Array.isArray(lessons) ? lessons : []) {
        const text = cleanText(value, 160);
        const key = lessonKey(text);
        if (key && !incoming.some((known) => known.key === key)) incoming.push({ text, key });
    }
    // In reverse, so the review's first lesson ends up first.
    for (const { text, key } of incoming.reverse()) {
        const earlier = kept.find((lesson) => lessonKey(lesson.text) === key);
        kept = kept.filter((lesson) => lesson !== earlier);
        kept.unshift({
            text,
            addedAt: earlier?.addedAt || at,
            lastSeenAt: at,
            times: earlier ? (Number(earlier.times) || 1) + 1 : 1,
        });
    }
    return kept.slice(0, MAX_LESSONS);
}

module.exports = {
    BAR_FLOOR,
    BAR_CAP,
    BAR_WINDOW,
    MAX_LESSONS,
    EXAMPLE_COUNT,
    scoreOf,
    qualityBar,
    qualityFigures,
    examplesFrom,
    lessonKey,
    mergeLessons,
};
