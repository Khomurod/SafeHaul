/**
 * Blog publication scheduler.
 *
 * Runs hourly rather than once a day, on purpose. On a publication day
 * (Monday, Wednesday and Friday, `PUBLICATION_DAYS` in `pipeline/themes.js`)
 * each run asks "does today have its article yet" and, if not, offers the day
 * to one theme, the next in the rotation each hour (`dueSlots`). On any other
 * day nothing is due: a run returns at once, reads nothing and records nothing.
 * That single design choice gives four properties the requirements ask for,
 * without extra machinery:
 *
 *  - **Idempotent.** A day that holds an article is skipped, and the create is
 *    keyed on the document id, so a duplicate invocation cannot double-publish.
 *  - **Retry-safe.** A retried run recomputes the same slot keys and loses the
 *    create race rather than adding a second article.
 *  - **Recovers from an outage.** If every AI provider was down at 07:00, the
 *    08:00 run publishes the day's article. The day stays open for the rest of
 *    the local day.
 *  - **One article a publication day.** A run does nothing once any of the
 *    day's slots holds an article, and makes one attempt at most.
 *
 * A day also closes without an article when the editor scored the day's draft
 * below the bar after its one revision (`skipped_quality`): the run records
 * it in `blog_days/{publicationDate}` (`store.closeDay`), and every later run
 * that day does nothing, as for a published one. Only that verdict closes a
 * day. A refused draft, a failed generation or an editor that could not
 * answer leaves it open for the next theme an hour later, as before.
 *
 * It never reaches into a previous day: yesterday's missed article is not
 * published today under today's date.
 */

const { onSchedule } = require('firebase-functions/v2/scheduler');

const {
    dueSlots, allSlotsFor, isPublicationDay, publicationDateFor, publicationDayAfter, TIMEZONE, THEMES,
} = require('./pipeline/themes');
const { runSlot, OUTCOME } = require('./pipeline/generate');
const store = require('./store');
const mediaStore = require('./media/credentials');
const { recordSlotRun } = require('./runLedger');

/**
 * Whether the day is done: `published` when any of its three slots holds an
 * article, `skipped` when the editor closed it, otherwise `open`. A deleted
 * article counts, because `slotIsFilled` sees its tombstone; deleting the day's
 * article does not invite a second one (docs/news-and-insights.md).
 */
async function dayState(publicationDate) {
    const day = allSlotsFor(publicationDate);
    if ((await store.unfilledSlots(day)).length < day.length) return 'published';
    return (await store.dayIsClosed(publicationDate)) ? 'skipped' : 'open';
}

/**
 * Closes the day a run's draft was refused on by the editor, after its one
 * revision. A failed write cannot unpublish anything: it leaves the day open,
 * so a later run may offer it to another theme, and the ledger says so.
 *
 * @returns {Promise<string|null>} the detail to record
 */
async function closeDay(slot, detail) {
    try {
        await store.closeDay(slot.publicationDate, { slotKey: slot.key, themeId: slot.themeId, detail });
        return detail;
    } catch (error) {
        console.error(`[blog/scheduler] could not close ${slot.publicationDate}: ${error?.message || 'unknown'}`);
        return `${detail || ''} The day could not be closed, so a later run may try another theme.`.trim();
    }
}

/**
 * Does the work. Exported separately from the scheduled wrapper so it can be
 * driven directly by tests and by the manual catch-up callable.
 *
 * @param {object} [options]
 * @param {Function} [options.clock] the wall clock the editor's time budget reads
 * @param {number} [options.startedAt] when the run started, by `clock`: the
 *   manual callable's own start; by default, this call's
 */
async function publishDueSlots({
    now = Date.now(), fetchImpl, aiDeps, mediaCredentials, trigger = 'scheduled', clock = Date.now, startedAt,
} = {}) {
    // The run's start, taken once and before anything is read, so the editor's
    // budget (420 of the function's 540 s, `pipeline/editor.js`) counts the
    // day's state and the media credentials too.
    const runStartedAt = Number.isFinite(startedAt) ? startedAt : clock();
    const slots = dueSlots(now);
    const today = publicationDateFor(now);
    // Added for the console, which says when the next article is due: the
    // first publication day after today.
    const next = { nextPublicationDate: publicationDayAfter(today) };
    if (slots.length === 0) {
        // Before 07:00, or a day with no article at all (`notPublicationDay`,
        // added for the console). Nothing is read and nothing is recorded.
        return {
            attempted: 0, published: 0, results: [], dueCount: 0, ...next,
            ...(!isPublicationDay(today) && { notPublicationDay: true }),
        };
    }
    const state = await dayState(slots[0].publicationDate);
    if (state !== 'open') {
        return {
            attempted: 0,
            published: 0,
            results: [],
            dueCount: slots.length,
            ...next,
            // Added for the console: nothing was attempted because the editor
            // closed the day, not because its article is out.
            ...(state === 'skipped' && { daySkipped: true }),
        };
    }

    const credentials = mediaCredentials || await mediaStore.readAllMediaCredentials();
    const results = [];
    let published = 0;

    for (const slot of slots) {
        let result;
        try {
            result = await runSlot(slot, {
                store, mediaCredentials: credentials, fetchImpl, aiDeps, now, clock, startedAt: runStartedAt,
            });
        } catch (error) {
            // Recorded as a failed generation rather than failing the run, so the
            // ledger says so. Message only: article drafts and provider bodies
            // never reach a log.
            console.error(`[blog/scheduler] slot ${slot.key} threw: ${error?.message || 'unknown'}`);
            result = { outcome: OUTCOME.FAILED_GENERATION, slot, detail: 'unhandled error' };
        }

        if (result.outcome === OUTCOME.PUBLISHED) published += 1;
        if (result.closesDay) result.detail = await closeDay(slot, result.detail || null);

        results.push({
            outcome: result.outcome,
            slot: { key: slot.key, themeId: slot.themeId, publicationDate: slot.publicationDate },
            detail: result.detail || null,
            slug: result.post?.slug || null,
        });

        // The ledger row. Every outcome, not only the failures and not only the
        // successes: a refusal used to exist nowhere but this console line, so
        // "yesterday's 07:00 article is missing" had no answer in the product.
        // `recordSlotRun` never throws — a ledger write must not turn a published
        // article into a failed run.
        await recordSlotRun({
            outcome: result.outcome,
            slot: { key: slot.key, themeId: slot.themeId, publicationDate: slot.publicationDate },
            detail: result.detail || null,
            slug: result.post?.slug || null,
            stage: result.stage || null,
            trigger,
            transactions: result.transactions,
            verification: result.verification,
            providerId: result.providerId,
            model: result.model,
            fallbackCount: result.fallbackCount,
        });

        // Counts and outcomes only.
        console.log(
            `[blog/scheduler] ${slot.key} -> ${result.outcome}${result.detail ? ` (${result.detail})` : ''}`,
        );
    }

    return { attempted: results.length, published, results, dueCount: slots.length, ...next };
}

/**
 * Hourly schedule. The timezone is declared so Cloud Scheduler evaluates the
 * cron in America/Chicago; the pipeline separately derives the publication date
 * in the same zone, so the two cannot disagree about which day it is.
 */
exports.publishScheduledBlogPosts = onSchedule({
    schedule: '15 * * * *',
    timeZone: TIMEZONE,
    timeoutSeconds: 540,
    memory: '512MiB',
    retryCount: 2,
}, async () => {
    const summary = await publishDueSlots();
    console.log(
        `[blog/scheduler] due=${summary.dueCount} outstanding=${summary.attempted} published=${summary.published}`,
    );
});

module.exports.publishDueSlots = publishDueSlots;
module.exports.THEMES = THEMES;
