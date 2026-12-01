/**
 * Steps 7 to 10: the checks every draft passes before it may publish.
 * Structural validation, the deterministic SafeHaul claim check, the
 * source-backed fact-check (a separate AI request) and originality against
 * recent articles, in that order.
 *
 * One function for the first draft and for the one revision the editor may
 * ask for (`./editor.js`), so a revision passes exactly the checks its draft
 * did and can never publish on lighter ones. Moved here whole from `runSlot`,
 * where they ran once, when the editor's revision needed them a second time.
 */

const dedupe = require('./dedupe');
const sanitize = require('./sanitize');
const knowledgePackage = require('../../ai/knowledge/safehaulCapabilities');
const { verifyArticleClaims } = require('../../ai/tasks/articleGeneration');
const { validateDraft } = require('./validation');
const { OUTCOME } = require('./outcomes');

/**
 * Runs the checks on a draft.
 *
 * @param {object} article the draft as the author returned it
 * @param {object} context
 * @param {Array} context.sources the fact package
 * @param {boolean} context.usesKnowledge the SafeHaul theme: every sentence is
 *   held to the capability package
 * @param {object} context.knowledge the capability briefing
 * @param {Array} context.recentPosts the duplicate window
 * @param {object} [context.aiDeps]
 * @param {object} [options]
 * @param {number} [options.verificationDeadlineMs] less than the fact-check's
 *   own ceiling, for a revision late in a run
 * @returns {Promise<object>} `{ ok: true, validated, plainText, verification,
 *   originality, verdict, verificationTransactionId }`, or `{ ok: false,
 *   outcome, detail, verdict, verificationTransactionId }`. `verdict` is the
 *   fact-check's own answer, `{ supported, unsupportedClaimCount }`, or null
 *   when it did not answer.
 */
async function checkDraft(article, {
    sources, usesKnowledge, knowledge, recentPosts, aiDeps = {},
}, { verificationDeadlineMs } = {}) {
    // What the run ledger keeps of these checks, whichever way they end.
    const record = { verdict: null, verificationTransactionId: null };
    const refuse = (outcome, detail) => ({ ok: false, outcome, detail, ...record });

    // --- 7. Structural validation ---------------------------------------------
    const validated = validateDraft(article);
    if (!validated.ok) return refuse(OUTCOME.SKIPPED_VALIDATION, validated.problems.join('; '));

    const plainText = sanitize.blocksToPlainText(validated.blocks);
    // The key points are published above the body, so both checks read them
    // too, one line each.
    const keyPoints = validated.keyPoints.length ? `${validated.keyPoints.join('\n')}\n` : '';

    // --- 8. SafeHaul claim check (deterministic, runs for every theme) --------
    // Deliberately before the AI verification step: it is free, it cannot be
    // talked out of a verdict, and it applies even to a news article that
    // mentions SafeHaul in passing. There, only what it says about SafeHaul is
    // checked: "run an MVR check on every applicant" is advice to a carrier, not
    // a claim that SafeHaul runs one. The title is its own sentence.
    const claimCheck = knowledgePackage.checkClaims(
        `${validated.title}.\n${keyPoints}${plainText}`,
        { scope: usesKnowledge ? 'all' : 'mentions' },
    );
    if (!claimCheck.ok) {
        return refuse(OUTCOME.SKIPPED_PROHIBITED_CLAIM, claimCheck.violations.map((violation) => violation.claim).join('; '));
    }

    // --- 9. Source-backed claim verification ---------------------------------
    let verification = { supported: true, unsupportedClaims: [], notes: 'not run' };
    if (sources.length > 0 || usesKnowledge) {
        try {
            const checked = await verifyArticleClaims({
                articleText: `${validated.title}\n\n${keyPoints ? `Key points:\n${keyPoints}\n` : ''}${plainText}`,
                sources,
                knowledge: usesKnowledge ? knowledge : null,
                deadlineMs: verificationDeadlineMs,
            }, aiDeps);
            verification = checked.verification;
            record.verificationTransactionId = checked.transactionId || null;
        } catch (error) {
            // A verification step that cannot run must not silently pass an
            // article. Publishing unverified factual claims is the failure mode
            // this whole pipeline exists to avoid. The failed request keeps its
            // transaction, which the router puts on its error, so the ledger
            // row can be joined to the Logs tab.
            record.verificationTransactionId = error?.transactionId ? String(error.transactionId) : null;
            return refuse(OUTCOME.SKIPPED_UNSUPPORTED_CLAIMS, 'verification step unavailable');
        }

        // A verdict that lists unsupported claims is not a pass, whatever its
        // flag says: the prompt asks for `supported: false` whenever anything is
        // listed, and a reply listing claims beside `true` used to publish.
        const listed = Array.isArray(verification.unsupportedClaims) ? verification.unsupportedClaims : [];
        verification = { ...verification, unsupportedClaims: listed, supported: verification.supported === true && listed.length === 0 };

        // The verdict, recorded whichever way it went. A successful fact-check
        // transaction that returned `supported: false` is the case that read as
        // two green rows and no article.
        record.verdict = { supported: verification.supported, unsupportedClaimCount: listed.length };

        if (!verification.supported) {
            return refuse(OUTCOME.SKIPPED_UNSUPPORTED_CLAIMS, listed.slice(0, 3).join(' | ') || 'the fact-check did not confirm the draft');
        }
    }

    // --- 10. Originality against recent articles ------------------------------
    const originality = dedupe.checkForDuplicate(
        { title: validated.title, sourceUrls: sources.map((source) => source.url) },
        recentPosts,
    );
    if (originality.duplicate) {
        return refuse(OUTCOME.SKIPPED_NOT_ORIGINAL, `${originality.reason} (similarity ${originality.similarity})`);
    }

    return { ok: true, validated, plainText, verification, originality, ...record };
}

/** What the run ledger keeps of a draft's writing: who wrote it, in which transaction. */
function noteGeneration(trail, generated) {
    trail.transactions.generation = generated.transactionId || null;
    trail.providerId = generated.providerId || null;
    trail.model = generated.model || null;
    trail.fallbackCount = Number.isInteger(generated.fallbackCount) ? generated.fallbackCount : null;
}

/** What the run ledger keeps of a draft's checks: the fact-check's transaction and verdict. */
function noteChecks(trail, checked) {
    trail.transactions.verification = checked.verificationTransactionId || null;
    trail.verification = checked.verdict || null;
}

module.exports = { checkDraft, noteGeneration, noteChecks };
