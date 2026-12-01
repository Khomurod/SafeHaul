/**
 * What Blog Posts → Pictures of older articles says, worked out from the check
 * and the rounds of `replaceArticleImages`.
 *
 * Pure functions (`imageBackfillPresentation.test.js`), kept out of the
 * component file so it exports components only, which React Fast Refresh
 * needs. The words are the screen's: an article gets a new *photo*, its
 * SafeHaul *screen* (the drawn cover) or the SafeHaul *illustration*; the
 * photo libraries are named; nothing says provider, backfill or job.
 */

export const LIBRARY_NAMES = Object.freeze({ pexels: 'Pexels', unsplash: 'Unsplash', openverse: 'Openverse' });

/** Rounds in a row that may do nothing because a service failed, before the page stops asking. */
export const MAX_IDLE_ROUNDS = 3;

const count = (value) => (Number.isInteger(value) && value > 0 ? value : 0);

/** "1 article", "3 articles". */
export function articles(number) {
    return `${number} ${number === 1 ? 'article' : 'articles'}`;
}

/** "a", "a and b", "a, b and c". */
export function listWords(words) {
    const list = words.filter(Boolean);
    if (list.length <= 1) return list.join('');
    return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}

const libraryName = (id) => LIBRARY_NAMES[id] || id;

/** Whether only Openverse can be searched, for want of a Pexels or Unsplash key. */
export function onlyOpenverse(libraries) {
    return Boolean(libraries) && !libraries.pexels && !libraries.unsplash;
}

/** The check, in one sentence. */
export function describeCheck(check) {
    const remaining = count(check?.remaining);
    if (remaining === 0) return 'Every article’s picture was chosen the new way.';
    return `${articles(remaining)} still ${remaining === 1 ? 'has' : 'have'} a picture chosen the old way.`;
}

const KINDS = Object.freeze([
    { key: 'photos', one: 'new photo', many: 'new photos' },
    { key: 'covers', one: 'SafeHaul screen', many: 'SafeHaul screens' },
    { key: 'illustrations', one: 'SafeHaul illustration', many: 'SafeHaul illustrations' },
]);

/** Each kind of new picture and how many, in the order the summary lists them: "2 new photos". */
export function pictureCounts(replaced = {}) {
    return KINDS.map(({ key, one, many }) => {
        const value = count(replaced[key]);
        return { key, value, words: `${value} ${value === 1 ? one : many}` };
    });
}

export const replacedCount = (replaced = {}) => pictureCounts(replaced).reduce((sum, entry) => sum + entry.value, 0);

const REASON_LABELS = Object.freeze({
    noFit: 'None of the photos found fitted the article well enough',
    noPhotos: 'No photo was found that the blog has not used',
});

/** Why articles got the illustration, the most common reason first. */
export function illustrationReasons(reasons = {}) {
    return Object.entries(REASON_LABELS)
        .map(([key, label]) => ({ key, label, value: count(reasons[key]) }))
        .filter((entry) => entry.value > 0)
        .sort((a, b) => b.value - a.value);
}

/**
 * The progress of a run before its first round answers. `photos` is the check's
 * count of articles that need a photo, the SafeHaul ones apart, for
 * `photoArticlesLeft`.
 */
export function emptyProgress(remaining, photos) {
    const start = count(remaining);
    return {
        startRemaining: start,
        startPhotos: count(photos),
        remaining: start,
        rounds: 0,
        replaced: { photos: 0, covers: 0, illustrations: 0 },
        reasons: { noPhotos: 0, noFit: 0 },
        limited: [],
        failed: [],
        libraries: null,
    };
}

const sum = (totals, more = {}) => Object.fromEntries(
    Object.entries(totals).map(([key, value]) => [key, value + count(more?.[key])]),
);

/** The run's progress with one more round's answer added. */
export function addRound(progress, result) {
    return {
        ...progress,
        rounds: progress.rounds + 1,
        remaining: Number.isInteger(result?.remaining) ? result.remaining : progress.remaining,
        replaced: sum(progress.replaced, result?.replaced),
        reasons: sum(progress.reasons, result?.illustrationReasons),
        // What the last round met, not every round's.
        limited: Array.isArray(result?.limited) ? result.limited : [],
        failed: Array.isArray(result?.failed) ? result.failed : [],
        libraries: result?.libraries || progress.libraries,
    };
}

/**
 * How many articles of the run may still need a photo. A round's `remaining`
 * counts the SafeHaul articles too, which get their drawn screen and search no
 * library, so this counts down from the check's photo articles instead: each
 * ends with a new photo or the illustration. An article replaced elsewhere
 * since the check is still counted, so this can only overstate.
 */
export function photoArticlesLeft(progress) {
    const done = count(progress?.replaced?.photos) + count(progress?.replaced?.illustrations);
    return Math.max(0, count(progress?.startPhotos) - done);
}

/**
 * Whether a round changed nothing for a reason waiting may not cure: a failed
 * service, or anything but the hourly limit, which always frees up.
 */
export function idleRound(result) {
    return replacedCount(result?.replaced) === 0 && result?.stopped !== 'hourly-limit';
}

/** A round's answer, for the live region. */
export function describeRound(progress, result) {
    const done = replacedCount(result?.replaced);
    const what = done === 0
        ? 'no article could be done'
        : `${done} more ${done === 1 ? 'article has a new picture' : 'articles have new pictures'}`;
    return `Round ${progress.rounds}: ${what}. ${progress.remaining} to go.`;
}

const WAIT_REASONS = Object.freeze({
    'hourly-limit': 'The photo libraries’ hourly limit is reached.',
    libraries: 'A photo library refused or did not answer.',
    ai: 'The AI did not answer.',
});

/** Why the page waits before the next round, and for how long. */
export function describeWait(seconds, stopped) {
    const minutes = Math.max(1, Math.ceil(count(seconds) / 60));
    const why = WAIT_REASONS[stopped] || 'The server asked for a pause.';
    return `${why} The next round starts in about ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`;
}

/** The libraries the last round could not use, or null. */
export function describeRefusals(limited = [], failed = []) {
    const parts = [];
    if (limited.length) parts.push(`${listWords(limited.map(libraryName))} refused more searches for now`);
    if (failed.length) parts.push(`${listWords(failed.map(libraryName))} did not answer`);
    if (parts.length === 0) return null;
    const them = limited.length + failed.length === 1 ? 'it' : 'them';
    return `${parts.join('; ')}. The last round went on without ${them}.`;
}

const IDLE_REASONS = Object.freeze({
    ai: 'the AI did not answer',
    libraries: 'a photo library refused or did not answer',
});

/** Why the page stopped asking after rounds that did nothing. */
export function describeIdleStop(result) {
    const why = IDLE_REASONS[result?.stopped] || 'no article could be changed';
    return `Nothing could be replaced in the last ${MAX_IDLE_ROUNDS} rounds: ${why}. Try again later.`;
}

/**
 * How the run ended, for the summary.
 *
 * @param {object} progress the run's totals
 * @param {'finished'|'stopped'|'failed'} outcome
 * @returns {{ tone: string, title: string, body: string }}
 */
export function describeOutcome(progress, outcome) {
    const done = replacedCount(progress.replaced);
    const kinds = listWords(pictureCounts(progress.replaced)
        .filter((entry) => entry.value > 0)
        .map((entry) => entry.words));
    const changed = done === 0
        ? 'No article was changed.'
        : `${articles(done)} ${done === 1 ? 'has a new picture' : 'have new pictures'}: ${kinds}.`;

    if (outcome === 'finished') {
        return { tone: 'success', title: 'All pictures replaced', body: changed };
    }
    const left = progress.remaining > 0
        ? ` ${articles(progress.remaining)} still ${progress.remaining === 1 ? 'has' : 'have'} the old picture; press Replace pictures to go on.`
        : '';
    if (outcome === 'failed') return { tone: 'danger', title: 'Stopped by a problem', body: `${changed}${left}` };
    return { tone: 'info', title: 'Stopped', body: `${changed}${left}` };
}
