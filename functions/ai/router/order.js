/**
 * Operator-controlled provider order.
 *
 * The registry's `priority` field is the *default* order SafeHaul ships with.
 * A Super Admin can override it — "try Mistral first, then Gemini" — and that
 * override lives in one Firestore document, `ai_routing_config/order`.
 *
 * The same document can also give a job its own order (`byJob`, keyed by the
 * jobs of `../registry/jobs.js`): "licence photos go to Groq, then Gemini". A
 * job with its own order is tried with only the providers it lists, in that
 * order, which is the operator's choice of who may do that job. A job without
 * one walks the default order, exactly as every task did before jobs existed.
 *
 * Two properties make this safe to put in front of every AI call in the
 * platform:
 *
 *  1. **It degrades, it never disables.** A missing document, an empty list, a
 *     malformed field, an unreadable collection — every one of them yields the
 *     built-in registry order. A job's own order that no longer covers the job
 *     (none of its providers can do it all: a removed provider, a capability a
 *     release took away, a hand edit) is no own order, and the job walks the
 *     default order. `orderProviders` and `orderProvidersForJob` cannot return
 *     an empty list from a non-empty registry, and `readRoutingOrders` cannot
 *     throw. AI stopping platform-wide because a configuration document was
 *     deleted is the failure this module exists to make impossible.
 *  2. **It decides the walk, never eligibility.** Ordering happens *before*
 *     eligibility, so capability gating, `enabled`, retirement, cooldown and
 *     model resolution are unchanged and still apply afterwards. Promoting a
 *     provider to first place cannot make it serve a task it cannot do.
 *
 * One document rather than a field per provider, so a reorder is a single
 * atomic write: there is no interval during which the stored order is half of
 * the old one and half of the new. Both writes merge and touch only their own
 * fields, so the default order and a job's order never undo each other: the
 * Production screen, which saves only the default order, keeps every job's.
 */

const { admin, db } = require('../../firebaseAdmin');
const { JOBS, getJob, coversJob } = require('../registry/jobs');

/** Server-only collection. `src/firestore.rules` denies every client. */
const COLLECTION = 'ai_routing_config';

/** The single document: the one default order, and each job's own. */
const ORDER_DOC = 'order';

/**
 * Ceiling on how many ids are read out of the stored document. It is far above
 * the registry's eight, so it never truncates a legitimate order; it exists so a
 * corrupt or hostile document cannot hand the router an unbounded array.
 */
const MAX_STORED_IDS = 50;

/**
 * Reduces whatever is in the document to a list of plausible provider ids.
 * Ids are *not* checked against the registry here — `orderProviders` ignores
 * anything it cannot resolve, which is the one place that decision belongs.
 *
 * @param {unknown} value
 * @returns {string[]}
 */
function sanitizeOrder(value) {
    if (!Array.isArray(value)) return [];
    const out = [];
    for (const entry of value) {
        if (typeof entry !== 'string') continue;
        const trimmed = entry.trim();
        if (!trimmed) continue;
        out.push(trimmed);
        if (out.length >= MAX_STORED_IDS) break;
    }
    return out;
}

/**
 * Reduces the stored `byJob` map to the known jobs' plausible lists. A key that
 * names no job is left behind, as an id that names no provider is, and a job
 * whose list holds nothing plausible has no own order.
 *
 * @param {unknown} value
 * @returns {Object<string, string[]>}
 */
function sanitizeJobOrders(value) {
    const out = {};
    if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
    for (const job of JOBS) {
        if (!Object.hasOwn(value, job.id)) continue;
        const ids = sanitizeOrder(value[job.id]);
        if (ids.length > 0) out[job.id] = ids;
    }
    return out;
}

/** Registry rows with an id, in the order given. */
function registryRows(registryProviders) {
    return Array.isArray(registryProviders)
        ? registryProviders.filter((provider) => provider && typeof provider.id === 'string')
        : [];
}

/**
 * The rows a stored list names, in its order. An id not in the registry is
 * ignored and a repeated id keeps its first place.
 */
function namedProviders(providers, storedOrder) {
    const byId = new Map(providers.map((provider) => [provider.id, provider]));
    const named = [];
    const placed = new Set();
    for (const id of sanitizeOrder(storedOrder)) {
        const provider = byId.get(id);
        // An unknown id is dropped rather than treated as a gap: the registry
        // is the authority on which providers exist, and a stale document
        // naming a removed provider must not shrink the order.
        if (!provider || placed.has(id)) continue;
        placed.add(id);
        named.push(provider);
    }
    return named;
}

/**
 * Applies a stored order to the registry rows.
 *
 * Pure and synchronous, so the fail-safe behaviour above can be asserted
 * without a Firestore double.
 *
 *  - providers named in `storedOrder` come first, in that order;
 *  - every provider the list does not name follows, in registry order;
 *  - ids that are not in the registry are ignored;
 *  - a repeated id keeps its first occurrence;
 *  - a missing, empty or malformed list yields the registry order unchanged.
 *
 * @param {object[]} registryProviders registry rows, already in `priority` order
 * @param {unknown} storedOrder the stored `providerIds`, or anything at all
 * @returns {object[]} every registry row, exactly once
 */
function orderProviders(registryProviders, storedOrder) {
    const providers = registryRows(registryProviders);
    if (providers.length === 0) return [];

    const ranked = namedProviders(providers, storedOrder);
    if (ranked.length === 0) return providers.slice();

    // Anything the operator did not rank keeps its registry position, so a
    // partial list is a valid list and a newly added provider appears without
    // anyone having to re-save the order.
    const placed = new Set(ranked.map((provider) => provider.id));
    for (const provider of providers) {
        if (!placed.has(provider.id)) ranked.push(provider);
    }

    return ranked;
}

/**
 * The providers a job's own order puts in the walk, or none when it is no own
 * order: it names no registry provider, or none of those it names can do the
 * whole job any more (`coversJob`). A provider that cannot stays in the walk
 * while another covers the job, so the walk records it as skipped.
 */
function ownProviders(registryProviders, ownOrder, job) {
    const own = namedProviders(registryRows(registryProviders), ownOrder);
    return job && !coversJob(own, job) ? [] : own;
}

/**
 * The order one job's tasks walk.
 *
 *  - a job with its own order walks only the providers it names, in that
 *    order: who may do this job is the operator's choice, so a licence photo
 *    does not go to a provider left out of its list while the list can be read;
 *  - ids not in the registry are ignored and a repeated id keeps its first place;
 *  - an own order that names no registry provider (missing, empty, malformed),
 *    or none that can still do the whole job, is no own order: the job walks the
 *    default order (`orderProviders`).
 *
 * Pure, like `orderProviders`, and the one rule the router and the console use.
 *
 * @param {object[]} registryProviders registry rows, already in `priority` order
 * @param {unknown} defaultOrder the stored `providerIds`, or anything at all
 * @param {unknown} ownOrder the job's stored list, or anything at all
 * @param {object|null} [job] the job, from `../registry/jobs.js`; without one,
 *   any registry provider the list names makes it an own order
 * @returns {object[]} never empty from a non-empty registry
 */
function orderProvidersForJob(registryProviders, defaultOrder, ownOrder, job = null) {
    const own = ownProviders(registryProviders, ownOrder, job);
    return own.length > 0 ? own : orderProviders(registryProviders, defaultOrder);
}

/**
 * A job's own order as the router applies it: the registry ids it names, in
 * order, or `null` when it is no own order and the job walks the default order.
 *
 * @returns {string[]|null}
 */
function jobOwnOrder(registryProviders, ownOrder, job = null) {
    const own = ownProviders(registryProviders, ownOrder, job);
    return own.length > 0 ? own.map((provider) => provider.id) : null;
}

function orderRef() {
    return db.collection(COLLECTION).doc(ORDER_DOC);
}

/**
 * The routing document as stored: the default order and each job's own,
 * reduced to plausible ids. Throws when the document cannot be read, for a
 * save that must not guess; the router reads through `readRoutingOrders`.
 *
 * @returns {Promise<{ providerIds: string[], byJob: Object<string, string[]> }>}
 */
async function loadRoutingOrders() {
    const snapshot = await orderRef().get();
    const data = snapshot && snapshot.exists ? (snapshot.data() || {}) : {};
    return { providerIds: sanitizeOrder(data.providerIds), byJob: sanitizeJobOrders(data.byJob) };
}

/**
 * Reads the stored orders, the default and every job's, in one read. Never
 * throws and never rejects: an unavailable document is reported as "no
 * override", which the caller turns into the registry order for every job.
 *
 * @returns {Promise<{ providerIds: string[], byJob: Object<string, string[]> }>}
 */
async function readRoutingOrders() {
    try {
        return await loadRoutingOrders();
    } catch (error) {
        // Deliberately a warning, not an error: routing continues on the
        // registry order, so this is degraded configuration rather than a
        // failed request.
        console.warn('[ai/router] Routing order unavailable; using the registry default.', {
            message: error?.message || 'unknown',
        });
        return { providerIds: [], byJob: {} };
    }
}

/**
 * Reads the stored default order. Never throws and never rejects: an
 * unavailable document is reported as "no override", which the caller turns
 * into the registry order.
 *
 * @returns {Promise<string[]>}
 */
async function readProviderOrder() {
    return (await readRoutingOrders()).providerIds;
}

/**
 * Replaces the stored default order. Callers must have authorized and must have
 * validated every id against the registry first — this writes what it is given.
 *
 * Merged, so every job's own order (`byJob`) stays as it is.
 *
 * @param {string[]} providerIds
 * @param {string|null} updatedBy actor uid, for the document's own record
 */
async function writeProviderOrder(providerIds, updatedBy = null) {
    const ids = sanitizeOrder(providerIds);
    await orderRef().set({
        providerIds: ids,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        updatedBy: typeof updatedBy === 'string' ? updatedBy : null,
    }, { merge: true });
    return ids;
}

/**
 * Sets or clears one job's own order. Callers must have authorized and must have
 * validated every id against the registry and the job first; an unknown job is
 * refused here as well, so no key of a caller's choosing reaches the document.
 *
 * Merged, and as a nested map: Firestore then changes only `byJob.<jobId>`, so
 * the default order and every other job's order stay. (A dotted key would not
 * do: `set` stores `"byJob.x"` as one field name, it does not read a path.) A
 * `null` or empty list deletes the job's entry, and it walks the default order
 * again.
 *
 * @param {string} jobId
 * @param {string[]|null} providerIds
 * @param {string|null} updatedBy actor uid, for the document's own record
 * @returns {Promise<string[]|null>} the job's own order as stored, or `null`
 */
async function writeJobProviderOrder(jobId, providerIds, updatedBy = null) {
    const job = getJob(jobId);
    if (!job) throw new Error(`Unknown AI job "${String(jobId)}".`);
    const ids = sanitizeOrder(providerIds);
    await orderRef().set({
        byJob: { [job.id]: ids.length > 0 ? ids : admin.firestore.FieldValue.delete() },
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        updatedBy: typeof updatedBy === 'string' ? updatedBy : null,
    }, { merge: true });
    return ids.length > 0 ? ids : null;
}

module.exports = {
    COLLECTION,
    ORDER_DOC,
    MAX_STORED_IDS,
    orderProviders,
    orderProvidersForJob,
    jobOwnOrder,
    loadRoutingOrders,
    readRoutingOrders,
    readProviderOrder,
    sanitizeOrder,
    sanitizeJobOrders,
    writeProviderOrder,
    writeJobProviderOrder,
};
