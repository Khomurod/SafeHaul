/**
 * The AI jobs: what an operator orders providers for.
 *
 * An operator thinks "who reads licence photos" or "who writes the blog", not
 * `cdl_extraction`, so a provider order can be set per job (see
 * `../router/order.js`). A job is a fixed set of task types, and every task type
 * except `health_check` belongs to exactly one (`aiJobs.test.js`). The job
 * follows the task type, not the screen that asked: a licence a carrier sends as
 * photos is read by `cdl_extraction` and so follows `licence_photo`, as a PSP
 * report or MVR does `reports`. Connection tests, the hourly watcher's probes
 * and the model check belong to no job: they target providers directly or walk
 * the default order.
 *
 * What a job needs is derived from what its tasks ask for (`TASK_NEEDS`, pinned
 * to what the task modules send by the same test). A provider may stand in a
 * job's own order only when it can do every task of the job, and the order must
 * hold one that reads the job's largest request (`maxPages`, the callers' own
 * page limits): a job with its own order is tried with no one else, so a photo
 * job listing only text providers would leave every page with no one able to
 * read it, and one listing only providers that read three pages would fail every
 * five-page document.
 *
 * The ids are a contract with the console and with stored orders
 * (`ai_routing_config/order.byJob`): renaming one orphans a saved order. A job id
 * from a browser is only ever looked up here.
 */

const { CAPABILITIES } = require('./capabilities');
const { TASK_TYPES } = require('../tasks/contract');

const {
    TEXT, STRUCTURED_JSON, VISION, MULTI_IMAGE, LONG_CONTEXT, ARTICLE_WRITING,
} = CAPABILITIES;

/**
 * The most page images one request of a photo job can carry: the limit the
 * photo callers enforce (the report import's `MAX_PAGES`, the carrier reader's
 * `MAX_PAGES_PER_DOCUMENT`, E-Doc's `MAX_PAGES_PER_REQUEST`; a driver's own
 * licence photo is one), pinned to them by `aiJobs.test.js`. The article
 * photo job declares its own, smaller limit.
 */
const PHOTO_JOB_MAX_PAGES = 5;

/**
 * What each task type asks of a provider on every request, its smallest one: a
 * single page or document. A second page adds multi-image, which the router
 * checks per request (`../router/eligibility.js`), so it is not a job's need. A
 * task type nothing sends today asks for nothing.
 */
const TASK_NEEDS = Object.freeze({
    [TASK_TYPES.CDL_EXTRACTION]: Object.freeze([VISION, STRUCTURED_JSON]),
    [TASK_TYPES.PSP_REPORT_EXTRACTION]: Object.freeze([VISION, STRUCTURED_JSON]),
    [TASK_TYPES.MVR_EXTRACTION]: Object.freeze([VISION, STRUCTURED_JSON]),
    [TASK_TYPES.APPLICATION_DOCUMENT_EXTRACTION]: Object.freeze([TEXT, STRUCTURED_JSON, LONG_CONTEXT]),
    [TASK_TYPES.MEDICAL_CARD_EXTRACTION]: Object.freeze([VISION, STRUCTURED_JSON]),
    [TASK_TYPES.EDOC_FIELD_PLACEMENT]: Object.freeze([VISION, STRUCTURED_JSON]),
    [TASK_TYPES.ARTICLE_GENERATION]: Object.freeze([ARTICLE_WRITING, STRUCTURED_JSON, LONG_CONTEXT]),
    [TASK_TYPES.ARTICLE_FACT_CHECK]: Object.freeze([TEXT, STRUCTURED_JSON, LONG_CONTEXT]),
    [TASK_TYPES.ARTICLE_EDITOR_REVIEW]: Object.freeze([TEXT, STRUCTURED_JSON, LONG_CONTEXT]),
    [TASK_TYPES.ARTICLE_IMAGE_SELECTION]: Object.freeze([VISION, STRUCTURED_JSON]),
    [TASK_TYPES.ARTICLE_IMAGE_QUERIES]: Object.freeze([TEXT, STRUCTURED_JSON]),
    [TASK_TYPES.ARTICLE_COVER_CHOICE]: Object.freeze([TEXT, STRUCTURED_JSON]),
    [TASK_TYPES.CAPABILITY_CLAIM_CHECK]: Object.freeze([]),
    [TASK_TYPES.TOPIC_SELECTION]: Object.freeze([]),
});

/**
 * One job: its capabilities are every capability its task types need, and a
 * job that reads pages can be sent up to `PHOTO_JOB_MAX_PAGES` at once.
 */
function defineJob(id, label, description, taskTypes, { maxPages = PHOTO_JOB_MAX_PAGES } = {}) {
    const capabilities = [];
    for (const taskType of taskTypes) {
        for (const capability of TASK_NEEDS[taskType]) {
            if (!capabilities.includes(capability)) capabilities.push(capability);
        }
    }
    const readsPages = capabilities.includes(VISION);
    return Object.freeze({
        id,
        label,
        description,
        taskTypes: Object.freeze([...taskTypes]),
        capabilities: Object.freeze(capabilities),
        // The plain word the console shows. Photos decide it, as they decide
        // the model: a job that reads any page needs a provider that sees.
        needs: readsPages ? 'photos' : 'text',
        maxPages: readsPages ? maxPages : 0,
    });
}

const JOBS = Object.freeze([
    defineJob('licence_photo', "Read a driver's licence photo",
        "CDL auto-fill in a driver's application, and a licence a carrier sends as photos.",
        [TASK_TYPES.CDL_EXTRACTION]),
    defineJob('reports', 'Import PSP and MVR reports',
        "An applicant's own PSP report or MVR, and one a carrier sends as photos.",
        [TASK_TYPES.PSP_REPORT_EXTRACTION, TASK_TYPES.MVR_EXTRACTION]),
    defineJob('company_documents', 'Read company documents',
        "A carrier's attached paperwork read as text, and medical cards sent as photos.",
        [TASK_TYPES.APPLICATION_DOCUMENT_EXTRACTION, TASK_TYPES.MEDICAL_CARD_EXTRACTION]),
    defineJob('edoc_fields', 'Place fields in E-Docs',
        "The AI Field Assistant's signer-field placement on E-Doc pages.",
        [TASK_TYPES.EDOC_FIELD_PLACEMENT]),
    // The editor reads the whole article as text, as the fact-check does, so
    // it asks for nothing the job's services did not already offer.
    defineJob('blog', 'Write daily blog articles',
        'Writing, fact-checking and scoring News & Insights articles.',
        [
            TASK_TYPES.ARTICLE_GENERATION,
            TASK_TYPES.ARTICLE_FACT_CHECK,
            TASK_TYPES.ARTICLE_EDITOR_REVIEW,
            TASK_TYPES.CAPABILITY_CLAIM_CHECK,
            TASK_TYPES.TOPIC_SELECTION,
        ]),
    // Its own job, so the blog's writing keeps its text-only services: this one
    // looks at photos, so it needs services that see.
    // It sends at most `MAX_PHOTOS_PER_REQUEST` photos (three) per request, so
    // a service that reads three serves it; `aiJobs.test.js` pins the two.
    // Replacing an older article's picture asks two text questions first (its
    // photo searches; a SafeHaul article's capability), so they follow the
    // same order. Every service that sees also writes text, so adding text
    // leaves the services that can do the job as they were.
    defineJob('article_photos', 'Choose article photos',
        'Picking a photo that fits each News & Insights article.',
        [TASK_TYPES.ARTICLE_IMAGE_SELECTION, TASK_TYPES.ARTICLE_IMAGE_QUERIES, TASK_TYPES.ARTICLE_COVER_CHOICE],
        { maxPages: 3 }),
]);

const JOBS_BY_ID = new Map(JOBS.map((job) => [job.id, job]));
const JOBS_BY_TASK_TYPE = new Map(JOBS.flatMap((job) => job.taskTypes.map((taskType) => [taskType, job])));

/**
 * The single lookup for a job id from a browser or a stored document. Returns
 * `null` for anything not in the table.
 *
 * @param {unknown} jobId
 * @returns {object|null}
 */
function getJob(jobId) {
    if (typeof jobId !== 'string') return null;
    return JOBS_BY_ID.get(jobId) || null;
}

/**
 * The job a task type belongs to, or `null` for one that belongs to none
 * (`health_check`) and anything unknown.
 *
 * @param {unknown} taskType
 * @returns {object|null}
 */
function jobForTaskType(taskType) {
    if (typeof taskType !== 'string') return null;
    return JOBS_BY_TASK_TYPE.get(taskType) || null;
}

/**
 * The capabilities a job needs that a provider does not declare, in the job's
 * order. Empty when the provider can do the whole job.
 *
 * @param {object} provider registry row
 * @param {object} job
 * @returns {string[]}
 */
function missingJobCapabilities(provider, job) {
    const declared = Array.isArray(provider?.capabilities) ? provider.capabilities : [];
    return job.capabilities.filter((capability) => !declared.includes(capability));
}

/** Whether a provider can do every task of a job. */
function canDoJob(provider, job) {
    return missingJobCapabilities(provider, job).length === 0;
}

/**
 * Whether a provider can read a job's largest request, every page at once. The
 * router asks the same of each request (multi-image, and the vendor's
 * `maxImages`, in `../router/eligibility.js`); this asks it of the biggest one.
 */
function readsLargestRequest(provider, job) {
    if (job.maxPages <= 1) return true;
    const declared = Array.isArray(provider?.capabilities) ? provider.capabilities : [];
    if (!declared.includes(MULTI_IMAGE)) return false;
    return !Number.isInteger(provider.maxImages) || provider.maxImages >= job.maxPages;
}

/**
 * Whether a list of providers can do the whole job: one of them does every task
 * and reads the job's largest request. A job's own order must, to be saved
 * (`setAiJobProviderOrder`), and a stored one that no longer does is no own
 * order (`../router/order.js`).
 */
function coversJob(providers, job) {
    return providers.some((provider) => canDoJob(provider, job) && readsLargestRequest(provider, job));
}

module.exports = {
    JOBS,
    TASK_NEEDS,
    PHOTO_JOB_MAX_PAGES,
    getJob,
    jobForTaskType,
    missingJobCapabilities,
    canDoJob,
    readsLargestRequest,
    coversJob,
};
