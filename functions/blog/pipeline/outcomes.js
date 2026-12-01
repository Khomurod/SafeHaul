/**
 * What a run did with a slot. A published contract: the run ledger stores
 * these words, `runLedger.js` maps each to its stage, and Super Admin and the
 * hourly watcher say each in plain words. Add one; never rename one.
 */
const OUTCOME = Object.freeze({
    PUBLISHED: 'published',
    SKIPPED_NO_SOURCES: 'skipped_no_sources',
    SKIPPED_ALL_DUPLICATES: 'skipped_all_duplicates',
    SKIPPED_VALIDATION: 'skipped_validation',
    SKIPPED_UNSUPPORTED_CLAIMS: 'skipped_unsupported_claims',
    SKIPPED_PROHIBITED_CLAIM: 'skipped_prohibited_claim',
    SKIPPED_NOT_ORIGINAL: 'skipped_not_original',
    // The editor scored the article below the bar after its one revision
    // (`./editor.js`). The day it was offered then closes.
    SKIPPED_QUALITY: 'skipped_quality',
    // The editor could not review the article: no service answered, or the
    // bar could not be read. Never published unreviewed; the day stays open.
    SKIPPED_UNREVIEWED: 'skipped_unreviewed',
    SKIPPED_SLOT_TAKEN: 'skipped_slot_taken',
    FAILED_GENERATION: 'failed_generation',
});

module.exports = { OUTCOME };
