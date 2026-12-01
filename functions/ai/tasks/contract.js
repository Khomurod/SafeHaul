/**
 * The normalized, provider-neutral AI task contract.
 *
 * Features describe *what they need*, never *who should answer*. A task names
 * its capabilities, its schema and its privacy classification; the router
 * decides the vendor. Nothing in a task refers to a provider, a model or an
 * endpoint.
 *
 * There is deliberately no generic "send any prompt" entry point. Every task
 * type below is a narrow, server-side interface owned by the AI platform, so
 * the set of prompts SafeHaul can issue is fixed at deploy time rather than
 * chosen by a caller.
 */

const { normalizeCapabilities } = require('../registry/capabilities');

/** Every task type the platform knows how to run. */
const TASK_TYPES = Object.freeze({
    CDL_EXTRACTION: 'cdl_extraction',
    // Optional, company-enabled imports of an applicant's own PSP report and
    // motor vehicle record. Everything they read is a SUGGESTION the applicant
    // confirms; nothing is written into an answer on their behalf.
    PSP_REPORT_EXTRACTION: 'psp_report_extraction',
    MVR_EXTRACTION: 'mvr_extraction',
    // A carrier's own reading of a driver's paperwork: the text of any subset of
    // licence, medical card, PSP report and motor vehicle record, in one request.
    APPLICATION_DOCUMENT_EXTRACTION: 'application_document_extraction',
    MEDICAL_CARD_EXTRACTION: 'medical_card_extraction',
    EDOC_FIELD_PLACEMENT: 'edoc_field_placement',
    ARTICLE_GENERATION: 'article_generation',
    ARTICLE_FACT_CHECK: 'article_fact_check',
    // The editor: scores a checked article from 1 to 10 on six points before
    // it may publish, with remarks for a revision and standing lessons.
    ARTICLE_EDITOR_REVIEW: 'article_editor_review',
    // Looks at candidate stock photos and says which, if any, fits an article.
    ARTICLE_IMAGE_SELECTION: 'article_image_selection',
    // For an article stored without them, when its picture is replaced: the
    // photo searches its draft would have brought, and the SafeHaul capability
    // a SafeHaul article explains, which chooses its drawn cover.
    ARTICLE_IMAGE_QUERIES: 'article_image_queries',
    ARTICLE_COVER_CHOICE: 'article_cover_choice',
    CAPABILITY_CLAIM_CHECK: 'capability_claim_check',
    TOPIC_SELECTION: 'topic_selection',
    HEALTH_CHECK: 'health_check',
});

/**
 * Privacy classification, which decides what may be logged about a task.
 *
 * `restricted` covers anything containing a real person's documents or data:
 * CDL photographs, document pages. Nothing about the content of a restricted
 * task is ever logged — not the prompt, not the response, not an excerpt.
 * `public` covers material already published on the internet plus SafeHaul's
 * own approved marketing knowledge.
 */
const PRIVACY = Object.freeze({
    RESTRICTED: 'restricted',
    INTERNAL: 'internal',
    PUBLIC: 'public',
});

/**
 * Builds a validated task. Throws on a malformed task rather than letting a
 * half-specified request reach a vendor.
 *
 * @param {object} spec
 * @returns {Readonly<object>}
 */
function defineTask(spec) {
    const {
        taskType,
        capabilities,
        systemInstructions = '',
        inputText,
        images = null,
        outputSchema = null,
        schemaName = 'safehaul_task_output',
        temperature = 0,
        maxOutputTokens = 2048,
        privacy = PRIVACY.INTERNAL,
        totalDeadlineMs,
        perAttemptDeadlineMs = null,
        verdictOf = null,
    } = spec;

    if (!Object.values(TASK_TYPES).includes(taskType)) {
        throw new Error(`Unknown AI task type "${String(taskType)}".`);
    }
    if (typeof inputText !== 'string' || !inputText.trim()) {
        throw new Error('An AI task requires input text.');
    }
    if (!Object.values(PRIVACY).includes(privacy)) {
        throw new Error(`Unknown privacy classification "${String(privacy)}".`);
    }
    if (verdictOf !== null && typeof verdictOf !== 'function') {
        throw new Error('verdictOf must be a function when supplied.');
    }

    return Object.freeze({
        taskType,
        capabilities: normalizeCapabilities(capabilities),
        systemInstructions,
        inputText,
        images: images ? Object.freeze([...images]) : null,
        outputSchema,
        schemaName,
        temperature,
        maxOutputTokens,
        privacy,
        totalDeadlineMs,
        /**
         * Optional cap on how long ANY ONE provider may take, distinct from the
         * total. Without it the first provider can consume the whole
         * `totalDeadlineMs`, so a single stalled provider leaves no time to fail
         * over to a healthy one — which is exactly how a rate-limited provider at
         * the top of the routing order timed out the whole request. Set it below
         * the total on a task that must fail over, and the router gives each
         * attempt at most this much (and never more than the budget that remains).
         */
        perAttemptDeadlineMs,
        /**
         * Optional: reduces a successful answer to one short, safe word for
         * telemetry.
         *
         * Exists because "a provider answered in a valid shape" and "the answer
         * was the one we wanted" are different facts, and for the fact-check task
         * they are opposite ones. A verdict of `supported: false` is a perfectly
         * valid payload, so the transaction is recorded as a success and the
         * article is correctly refused — which is how the Logs tab came to show
         * `article_generation: Success` and `article_fact_check: Success` for a
         * run that published nothing.
         *
         * A *word*, never content: the router pattern-checks the result before it
         * reaches telemetry, so a task cannot smuggle an article, a claim or a
         * source through this hook.
         */
        verdictOf,
    });
}

module.exports = { TASK_TYPES, PRIVACY, defineTask };
