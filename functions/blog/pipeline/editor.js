/**
 * Step 11, the editor: a second AI request after the author scores the
 * checked draft (`ai/tasks/articleEditorReview.js`) against the bar
 * (`./quality.js`) before it may publish, and the house rules it checks
 * without an AI (`./standards.js`): a headline that does not repeat a recent
 * one's pattern, three key points, and "What this means for your fleet".
 *
 *  - At or above the bar, breaking no house rule, the draft goes on to its
 *    image.
 *  - Below it, or breaking a house rule, one revision: the author is asked
 *    again with the broken rules and the editor's remarks, the revision passes
 *    every check again (`./checks.js`), whole, then the house rules, and the
 *    editor scores it again. Never a second revision.
 *  - A revision that still breaks a house rule is refused under the rule's
 *    outcome (`skipped_not_original` for the headline, `skipped_validation`
 *    for the structure), the day left open.
 *  - Still below the bar: `skipped_quality`, and, when the first draft was
 *    below it too, the run says the day closes (`closesDay`): the scheduler
 *    records that, so no other theme is offered the day (`../scheduler.js`),
 *    and the bar of the next one comes down a step (`./quality.js`). A draft
 *    that met the bar and was sent back only for a house rule leaves the day
 *    open, as any refused draft does.
 *  - A review that cannot be had (no service answered, an unreadable answer,
 *    no time left, the bar unreadable) is `skipped_unreviewed`. Never
 *    published unreviewed; the day stays open, as after a failed generation,
 *    so a later run tries again.
 *
 * Each review's lessons join the editor's standing notes, which the author is
 * given with the two best recent articles as examples (`loadEditorial`).
 *
 * ## Time
 *
 * A run has the function's 540 seconds, and the image step after this one may
 * take about 100 of them. A revision is three more AI requests, so each is
 * given what is left before `REVISION_ENDS_BY_MS`, up to its own ceiling, less
 * the least the requests after it need. A revision there is no time for is not
 * started: the draft is not published, the day stays open, and a later run,
 * with a whole run's time, tries again.
 */

const {
    GENERATION_DEADLINE_MS, VERIFICATION_DEADLINE_MS, generateArticle,
} = require('../../ai/tasks/articleGeneration');
const { REVIEW_DEADLINE_MS, reviewArticle } = require('../../ai/tasks/articleEditorReview');
const { OUTCOME } = require('./outcomes');
const { checkDraft, noteChecks, noteGeneration } = require('./checks');
const { examplesFrom, loweredBar, qualityBar } = require('./quality');
const { houseRuleProblems } = require('./standards');

/** When the editor's work must be done by, from the start of the run. */
const REVISION_ENDS_BY_MS = 420000;

/** Each request's ceiling, and the least worth starting it with. */
const MAX_MS = Object.freeze({
    generation: GENERATION_DEADLINE_MS,
    verification: VERIFICATION_DEADLINE_MS,
    review: REVIEW_DEADLINE_MS,
});
const MIN_MS = Object.freeze({ generation: 60000, verification: 30000, review: 20000 });

/**
 * What the editor works from, read before any paid AI request: the bar, the
 * two best recent articles as examples, and the standing notes. The bar is
 * required, since no draft can be judged without it; the notes only help the
 * author, so they are left out, and logged, when they cannot be read. So are
 * the days the editor closed since the newest article, which only bring the
 * bar down: unread, a draft is judged against the average's own bar.
 *
 * @throws when the scored articles cannot be read
 * @returns {Promise<{ bar: number, barDecay: object|null, examples: object[], notes: string[] }>}
 *   `barDecay` is `{ base, closedDays, reduction }` while days without an
 *   article bring the bar down, recorded on the article
 */
async function loadEditorial(store) {
    const scored = await store.recentScoredPosts();
    let closedDays = 0;
    try {
        closedDays = await store.closedDaysSinceLastArticle();
    } catch (error) {
        console.warn(`[blog/editor] closed days unavailable, the bar is not lowered: ${error?.message || 'unknown'}`);
    }
    let lessons = [];
    try {
        lessons = await store.readEditorLessons();
    } catch (error) {
        console.warn(`[blog/editor] standing notes unavailable: ${error?.message || 'unknown'}`);
    }
    const base = qualityBar(scored);
    const lowered = loweredBar(base, closedDays);
    return {
        bar: lowered.bar,
        barDecay: lowered.closedDays > 0 ? { base, closedDays: lowered.closedDays, reduction: lowered.reduction } : null,
        examples: examplesFrom(scored),
        notes: lessons.map((lesson) => lesson.text),
    };
}

/** A review's lessons into the standing notes. Never fails the run. */
async function keepLessons(store, lessons) {
    if (!lessons.length) return;
    try {
        await store.mergeEditorLessons(lessons);
    } catch (error) {
        console.warn(`[blog/editor] lessons not kept: ${error?.message || 'unknown'}`);
    }
}

const score = (value) => Number(value).toFixed(1);
/** A bar to one decimal, or two once a step down has made it 8.05. */
const barText = (value) => (Math.round(Number(value) * 100) % 10 === 0 ? Number(value).toFixed(1) : Number(value).toFixed(2));
/** The broken house rules, for the ledger. */
const brokenRules = (problems) => problems.map((problem) => problem.detail).join('; ');

/** Why a request failed, as provider ids and categories: never a prompt or an answer. */
const why = (error, fallback) => error?.detail || error?.category || fallback;

/**
 * Reviews the checked draft and, below the bar, has it revised once.
 *
 * @param {object} params
 * @param {object} params.checked `checkDraft`'s pass for the draft
 * @param {object} params.generated the author's answer that wrote it
 * @param {object} params.brief what the author was asked; a revision asks it again
 * @param {object} params.checks `checkDraft`'s context, for the revision
 * @param {object} params.editorial `loadEditorial`'s answer
 * @param {object} params.trail the run ledger's trail, noted as the step goes
 * @param {object} params.store the blog store, for the standing notes
 * @param {object} [params.aiDeps]
 * @param {number} params.startedAt when the run started, by `clock`
 * @param {Function} [params.clock]
 * @returns {Promise<{ ok: true, checked: object, generated: object, record: object }
 *   | { ok: false, refusal: { outcome: string, detail: string, closesDay?: boolean } }>}
 *   `record` is the post's `editorReview`
 */
async function runEditor({
    checked, generated, brief, checks, editorial, trail, store, aiDeps = {}, startedAt, clock = Date.now,
}) {
    const { bar } = editorial;
    const refuse = (outcome, detail, extra = {}) => ({ ok: false, refusal: { outcome, detail, ...extra } });
    // What a request may take now: what is left, less what the ones after it need.
    const budget = (step, after = []) => {
        const reserve = after.reduce((sum, next) => sum + MIN_MS[next], 0);
        const available = Math.min(MAX_MS[step], REVISION_ENDS_BY_MS - (clock() - startedAt) - reserve);
        return available >= MIN_MS[step] ? available : null;
    };
    const review = async (draft, deadlineMs) => {
        let answer;
        try {
            answer = await reviewArticle({
                article: {
                    title: draft.validated.title,
                    excerpt: draft.validated.excerpt,
                    keyPoints: draft.validated.keyPoints,
                    blocks: draft.validated.blocks,
                },
                theme: brief.theme,
                format: brief.format,
                sources: brief.sources,
                recentTitles: brief.recentTitles,
                writtenFromKnowledge: checks.usesKnowledge,
                // The capability an article about SafeHaul explains, as the
                // package describes it, so "sources" is scored against it.
                capability: brief.capability || null,
                bar,
                deadlineMs,
            }, aiDeps);
        } catch (error) {
            // A failed request has its transaction too, for the Logs tab.
            if (error?.transactionId) trail.transactions.editor.push(String(error.transactionId));
            throw error;
        }
        trail.transactions.editor.push(answer.transactionId || null);
        await keepLessons(store, answer.review.lessons);
        return answer.review;
    };
    const record = (final, first = null, firstProblems = []) => ({
        scores: final.scores,
        overall: final.overall,
        bar,
        // While days without an article bring the bar down: the average's
        // own bar, how many days, and by how much.
        ...(editorial.barDecay && { barDecay: editorial.barDecay }),
        revised: Boolean(first),
        remarks: final.remarks,
        ...(first && {
            firstReview: {
                scores: first.scores,
                overall: first.overall,
                remarks: first.remarks,
                ...(firstProblems.length > 0 && { houseRules: firstProblems.map((problem) => problem.detail) }),
            },
            firstDraftTransactionIds: trail.transactions.firstDraft,
        }),
        transactionIds: trail.transactions.editor.filter(Boolean),
    });
    const rulesFor = (draft) => houseRuleProblems(draft.validated, { recentTitles: brief.lastTitles });

    const firstDeadline = budget('review');
    if (firstDeadline === null) return refuse(OUTCOME.SKIPPED_UNREVIEWED, 'No time was left to review the article.');
    let first;
    try {
        first = await review(checked, firstDeadline);
    } catch (error) {
        return refuse(OUTCOME.SKIPPED_UNREVIEWED, `The editor could not review the article (${why(error, 'no answer')}).`);
    }
    const problems = rulesFor(checked);
    if (first.overall >= bar && problems.length === 0) return { ok: true, checked, generated, record: record(first) };

    // Below the bar, or a house rule broken: one revision, when there is time
    // for all of it.
    const noTime = 'and no time was left for a revision; a later run tries again.';
    const writing = budget('generation', ['verification', 'review']);
    if (writing === null && first.overall < bar) {
        return refuse(OUTCOME.SKIPPED_QUALITY, `The editor scored it ${score(first.overall)}, below the bar of ${barText(bar)}, ${noTime}`);
    }
    if (writing === null) return refuse(problems[0].outcome, `${brokenRules(problems)}, ${noTime}`);
    // From here the trail is the revision's: the first draft's writing and
    // fact-check move aside, and nothing of them stands in for the revision.
    trail.transactions.firstDraft = [trail.transactions.generation, trail.transactions.verification].filter(Boolean);
    noteGeneration(trail, {});
    noteChecks(trail, {});
    let revised;
    try {
        revised = await generateArticle({
            ...brief,
            revision: {
                title: checked.validated.title,
                excerpt: checked.validated.excerpt,
                text: checked.plainText,
                // The broken house rules first: they decide whether it can publish at all.
                remarks: [...problems.map((problem) => problem.remark), ...first.remarks],
            },
            deadlineMs: writing,
        }, aiDeps);
    } catch (error) {
        // The failed request's own transaction, for the Logs tab.
        if (error?.transactionId) trail.transactions.generation = String(error.transactionId);
        return refuse(OUTCOME.FAILED_GENERATION, `revision: ${why(error, 'generation failed')}`);
    }
    noteGeneration(trail, revised);

    const checking = budget('verification', ['review']);
    if (checking === null) return refuse(OUTCOME.SKIPPED_UNSUPPORTED_CLAIMS, 'revision: no time was left to fact-check it');
    const rechecked = await checkDraft(revised.article, checks, { verificationDeadlineMs: checking });
    noteChecks(trail, rechecked);
    if (!rechecked.ok) return refuse(rechecked.outcome, `revision: ${rechecked.detail}`);
    // A house rule the revision still breaks: refused before another paid
    // review, and the day left open, since the editor's score did not decide it.
    const stillBroken = rulesFor(rechecked);
    if (stillBroken.length > 0) return refuse(stillBroken[0].outcome, `revision: ${brokenRules(stillBroken)}`);

    const reviewing = budget('review');
    if (reviewing === null) return refuse(OUTCOME.SKIPPED_UNREVIEWED, 'No time was left to review the revision.');
    let second;
    try {
        second = await review(rechecked, reviewing);
    } catch (error) {
        return refuse(OUTCOME.SKIPPED_UNREVIEWED, `The editor could not review the revision (${why(error, 'no answer')}).`);
    }
    if (second.overall >= bar) {
        return { ok: true, checked: rechecked, generated: revised, record: record(second, first, problems) };
    }

    // The day closes only on two scores below the bar. A draft that met it and
    // was sent back for a house rule leaves the day open for the next theme,
    // and so does not bring the next bar down.
    if (first.overall >= bar) {
        return refuse(
            OUTCOME.SKIPPED_QUALITY,
            `The editor scored the revision ${score(second.overall)} (the first draft ${score(first.overall)}, sent back for `
                + `its house rules), below the bar of ${barText(bar)}; a later run may try another theme.`,
        );
    }
    return refuse(
        OUTCOME.SKIPPED_QUALITY,
        `The editor scored the revision ${score(second.overall)} (the first draft ${score(first.overall)}), `
            + `below the bar of ${barText(bar)}, so the day has no article.`,
        { closesDay: true },
    );
}

module.exports = {
    REVISION_ENDS_BY_MS,
    MIN_MS,
    loadEditorial,
    runEditor,
};
