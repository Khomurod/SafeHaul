/**
 * What Blog Posts says about the editor: each article's score, the bar a new
 * article must reach and how far days without an article brought it down,
 * the average it comes from and how the latest article moved it, and the
 * standing notes.
 *
 * Pure functions (`blogQualityPresentation.test.js`), kept out of the
 * component file so it exports components only, which React Fast Refresh
 * needs. The figures come from `listBlogPosts`, which works them out as the
 * pipeline does (`functions/blog/pipeline/quality.js`); nothing here
 * recomputes the bar.
 */

const isScore = (value) => typeof value === 'number' && Number.isFinite(value);

const tenths = (value) => value.toFixed(1);

/**
 * A bar to one decimal, or two once a step down of 0.25 made it 8.05: the
 * bar an article is judged against is exact, so the screen says it exactly.
 */
function barFigure(value) {
    return Math.round(value * 100) % 10 === 0 ? tenths(value) : value.toFixed(2);
}

/** "8.2 / 10", or "—" for an article from before the editor. */
export function formatScore(score) {
    return isScore(score) ? `${tenths(score)} / 10` : '—';
}

/** "8.05 / 10": a bar, to two decimals when it needs them; "—" without one. */
export function formatBar(bar) {
    return isScore(bar) ? `${barFigure(bar)} / 10` : '—';
}

/** Under an article's score: the bar it met, and whether it needed its one revision. */
export function describeScoreNote(post) {
    if (!isScore(post?.score)) return null;
    const parts = [];
    if (isScore(post.scoreBar)) parts.push(`bar ${barFigure(post.scoreBar)}`);
    if (post.revised) parts.push('revised');
    return parts.length ? parts.join(' · ') : null;
}

function lastScored(count) {
    return count === 1 ? 'the one scored article so far' : `the last ${count} scored articles`;
}

/**
 * While days the editor closed bring the bar down: by how much, after how
 * many days, and that it ends with the next article. Never the figure it
 * ends at: that article's score changes the average too. Null when it is
 * not lowered.
 */
function loweredNote(quality) {
    if (!isScore(quality.barReduction) || quality.barReduction <= 0) return null;
    const days = Number.isInteger(quality.closedDays) && quality.closedDays > 0 ? quality.closedDays : null;
    const after = days ? ` after ${days} ${days === 1 ? 'day' : 'days'} without an article` : ' while no article publishes';
    return `Lowered by ${barFigure(quality.barReduction)}${after}. `
        + 'The step-down ends when an article publishes, and the bar is worked out again from the latest scores.';
}

function barNote(quality) {
    const lowered = loweredNote(quality);
    if (lowered) return lowered;
    if (!quality.count) return `No article has a score yet, so the bar starts at ${tenths(quality.floor)}.`;
    if (isScore(quality.average) && quality.average < quality.floor) {
        return `The average is below ${tenths(quality.floor)}, so the bar stays at ${tenths(quality.floor)}.`;
    }
    if (isScore(quality.average) && quality.average > quality.cap) {
        return `The average is above ${tenths(quality.cap)}, so the bar stops at ${tenths(quality.cap)}.`;
    }
    return `The average of ${lastScored(quality.count)}, never below ${tenths(quality.floor)} or above ${tenths(quality.cap)}.`;
}

/** How the latest scored article moved the average. */
function trend(quality) {
    if (!quality.count) return 'Each new article is scored from 1 to 10 before it publishes.';
    if (!isScore(quality.previousAverage)) return 'The first scored article set it.';
    const change = Math.round((quality.average - quality.previousAverage) * 10) / 10;
    if (change > 0) return `Up ${tenths(change)} with the latest article.`;
    if (change < 0) return `Down ${tenths(-change)} with the latest article.`;
    return 'Unchanged by the latest article.';
}

/**
 * The two tiles above the article list, or null when there are no figures.
 *
 * @param {object|null|undefined} quality `listBlogPosts`' `quality`
 * @returns {{ bar: object, average: object }|null} each `{ label, value, description }`
 */
export function describeQuality(quality) {
    if (!quality || !isScore(quality.bar)) return null;
    return {
        bar: { label: 'Quality bar now', value: formatBar(quality.bar), description: barNote(quality) },
        average: {
            label: quality.count ? `Average of ${lastScored(quality.count)}` : 'Average score',
            value: formatScore(quality.average),
            description: trend(quality),
        },
    };
}

/** The standing notes' line under their title: how many, of how many at most. */
export function describeLessons(quality) {
    const count = Array.isArray(quality?.lessons) ? quality.lessons.length : 0;
    if (count === 0) return 'None yet. Each review adds up to three.';
    const most = Number.isInteger(quality.maxLessons) ? ` of at most ${quality.maxLessons}` : '';
    return `${count}${most}, given to the author with every article`;
}
