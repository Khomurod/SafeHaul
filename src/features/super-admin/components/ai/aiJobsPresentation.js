/**
 * What the Jobs tab of AI Integrations says, worked out from `listAiProviders`.
 *
 * Pure functions, so the words and the rules behind them are a tested table
 * (`aiJobsPresentation.test.js`) rather than strings scattered through the
 * cards. The screen's vocabulary is the owner's: a *service* (never a provider),
 * its *key*, the *default order*, a job's *own order*.
 *
 * The orders come from the server: `routing.order` is the default order and each
 * entry of `routing.jobs` carries its own order (`ownOrder`, `null` without one)
 * and the walk its tasks take (`effectiveOrder`), by the router's own rule. What
 * is decided here is only how to read them:
 *
 *  - whether a service can answer a job now comes from the router's own verdict
 *    for the job's kind of work (`routing.lanes`: photos are the vision lane,
 *    text the text lane), so the screen and the router agree. A job whose
 *    services all rest, have no key or are off has no working service;
 *  - a job with its own order shows every service in it, so one that lost its
 *    key is seen; a job on the default order shows the services that walk would
 *    reach for it: those that can do the job and have a key;
 *  - the default order shows the services with a key: the rest are skipped
 *    anyway, and the order saved keeps them after the ones shown.
 */

/** The kind of work a job's needs put it on, as the router names its lanes. */
const LANE_FOR_NEEDS = Object.freeze({ photos: 'vision', text: 'text' });

const sameDay = (a, b) => a.toDateString() === b.toDateString();

/**
 * When a resting service is tried again: "4:52 PM" today, "Dec 1, 4:52 PM" on
 * another day, `null` when the time is unknown.
 */
export function formatRestingUntil(until, now = Date.now()) {
    if (until === null || until === undefined || until === '') return null;
    const date = new Date(until);
    if (Number.isNaN(date.getTime())) return null;
    const time = date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    if (sameDay(date, new Date(now))) return time;
    return `${date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}, ${time}`;
}

/** "A", "A and B", "A, B and C". */
export function joinNames(names, last = 'and') {
    if (names.length <= 1) return names.join('');
    return `${names.slice(0, -1).join(', ')} ${last} ${names[names.length - 1]}`;
}

/** Whether a service has its key: set up, or saved but unreadable here. */
export function hasKey(provider) {
    return Boolean(provider?.configured) || provider?.credentialAccess === 'unreadable';
}

const state = (key, label, tone, note, ready = false) => ({ key, label, tone, note, ready });

function resting(provider, now) {
    const until = formatRestingUntil(provider?.cooldown?.until, now);
    return state('resting', until ? `Resting until ${until}` : 'Resting', 'warning', 'Resting');
}

/**
 * A service as a whole: what its badge says in the default order. `note` is the
 * short word a chip carries, `null` for a working one.
 */
export function describeService(provider, now = Date.now()) {
    // Before "Not set up": a saved key this server cannot read needs a grant, not a new key.
    if (provider?.credentialAccess === 'unreadable') return state('unreadable', "Key can't be read", 'danger', "Key can't be read");
    if (!provider?.configured) return state('not_set_up', 'Not set up', 'neutral', 'Not set up');
    if (provider.enabled === false) return state('off', 'Off', 'neutral', 'Off');
    if (provider.cooldown?.active) return resting(provider, now);
    return state('working', 'Working', 'success', null, true);
}

/**
 * A service for one job: whether the router would let it answer the job's work
 * now, and why not. `laneRow` is its row in the job's lane (`routing.lanes`);
 * without one the service as a whole decides.
 */
export function describeServiceForJob(job, provider, laneRow, now = Date.now()) {
    if (!job.capableProviderIds?.includes(provider.id)) {
        return state('cannot', "Can't do this job", 'neutral', "Can't do this job");
    }
    if (!laneRow) return describeService(provider, now);
    if (laneRow.eligible) return state('working', 'Working', 'success', null, true);
    switch (laneRow.reason) {
        case 'cooldown': return resting(provider, now);
        case 'disabled': return state('off', 'Off', 'neutral', 'Off');
        case 'unconfigured': return state('not_set_up', 'Not set up', 'neutral', 'Not set up');
        case 'credential_error': return state('unreadable', "Key can't be read", 'danger', "Key can't be read");
        case 'no_model': return state('no_model', 'No model to use', 'danger', 'No model');
        case 'config_unavailable': return state('settings', "Settings can't be read", 'danger', "Settings can't be read");
        case 'incapable': return state('cannot', "Can't do this job", 'neutral', "Can't do this job");
        default: return state('skipped', 'Skipped', 'neutral', 'Skipped');
    }
}

/**
 * The page's data indexed once: services by id, the default order, and each
 * lane's verdicts by service.
 */
export function indexServices(providers = [], routing = null) {
    const byId = new Map(providers.map((provider) => [provider.id, provider]));
    // The server's order, then any service it did not name (none, today), so
    // the order saved still names every service.
    const listed = (Array.isArray(routing?.order) ? routing.order : []).filter((id) => byId.has(id));
    const order = [...new Set([...listed, ...byId.keys()])];
    const lanes = new Map((routing?.lanes || []).map((lane) => [
        lane.id,
        new Map((lane.providers || []).map((row) => [row.providerId, row])),
    ]));
    return { byId, order, lanes };
}

const nameOf = (index, id) => index.byId.get(id)?.displayName || id;

/** One service of a job, as its card and its editor show it. */
function jobService(job, index, id, now) {
    const provider = index.byId.get(id) || { id, displayName: id };
    const lane = index.lanes.get(LANE_FOR_NEEDS[job.needs] || 'text');
    return { id, name: nameOf(index, id), state: describeServiceForJob(job, provider, lane?.get(id), now) };
}

/** The services of the default order that can do a job and have a key, in order. */
export function defaultIdsForJob(job, index) {
    return index.order.filter((id) => job.capableProviderIds?.includes(id) && hasKey(index.byId.get(id)));
}

/** The services of the default order with a key, in order: what its card shows and its editor reorders. */
export function defaultOrderIds(index) {
    return index.order.filter((id) => hasKey(index.byId.get(id)));
}

/**
 * What the default-order save sends: the services as reordered, then every
 * other service in the place it has now, so nothing the editor did not show
 * moves. The server takes the same list of ids it always has.
 */
export function defaultOrderPayload(ids, index) {
    return [...ids, ...index.order.filter((id) => !ids.includes(id))];
}

/** A job's own order, or `null` when it follows the default order. */
export function ownOrderOf(job) {
    return Array.isArray(job?.ownOrder) && job.ownOrder.length > 0 ? job.ownOrder : null;
}

/** The services a job's card shows, in the order its tasks try them. */
export function jobChain(job, index, now = Date.now()) {
    const own = ownOrderOf(job);
    const ids = own || defaultIdsForJob(job, index);
    return ids.map((id) => jobService(job, index, id, now));
}

/**
 * The job's status line. `working`: a service in its order can answer now, and
 * the first one that can is named. `waiting`: the only ones that could are
 * resting. `stopped`: none can.
 */
export function describeJobStatus(chain) {
    const ready = chain.find((service) => service.state.ready);
    if (ready) return { kind: 'working', tone: 'success', label: 'Working', detail: `${ready.name} answers first.` };
    const rests = chain.filter((service) => service.state.key === 'resting');
    if (rests.length > 0) {
        const verb = rests.length === 1 ? 'is' : 'are';
        const until = rests.length === 1 ? rests[0].state.label.replace(/^Resting/, '') : '';
        return {
            kind: 'waiting',
            tone: 'warning',
            label: 'No working service',
            detail: `${joinNames(rests.map((service) => service.name))} ${verb} resting${until}, and no other service in its order can answer.`,
        };
    }
    return {
        kind: 'stopped',
        tone: 'danger',
        label: 'No working service',
        detail: chain.length > 0
            ? 'No service in its order can answer. Add a key, turn a service on, or change its order.'
            : 'No service with a key can do this job. Add a key in Services.',
    };
}

/**
 * The services that cannot do a job, and why, in plain words: "Cerebras and
 * SambaNova can't read photos." Empty when every service can.
 */
export function describeCannotDo(job, providers = []) {
    const groups = new Map();
    for (const provider of providers) {
        if (job.capableProviderIds?.includes(provider.id)) continue;
        const declared = (provider.capabilities || []).map((capability) => capability?.id ?? capability);
        const missing = (job.capabilities || []).filter((capability) => !declared.includes(capability));
        let phrase = "can't do this job";
        if (missing.includes('vision')) phrase = "can't read photos";
        else if (missing.includes('long_context')) phrase = "can't read long texts";
        groups.set(phrase, [...(groups.get(phrase) || []), provider.displayName]);
    }
    return [...groups].map(([phrase, names]) => `${joinNames(names)} ${phrase}.`).join(' ');
}

/** "Tries Groq, Google Gemini and Mistral, in that order." for the "Use the default order" choice. */
export function describeDefaultForJob(job, index) {
    const names = defaultIdsForJob(job, index).map((id) => nameOf(index, id));
    if (names.length === 0) return 'No service in it has a key and can do this job.';
    if (names.length === 1) return `Tries ${names[0]}.`;
    return `Tries ${joinNames(names)}, in that order.`;
}

/**
 * Why a job's own order would be refused before it is sent, in the screen's
 * words, or `null`. The server checks the same and more; this saves the round
 * trip for the two a person can make by hand.
 */
export function checkOwnOrder(job, ids, index) {
    if (ids.length === 0) return 'Add at least one service, or choose the default order.';
    const readers = Array.isArray(job.maxPagesProviderIds) ? job.maxPagesProviderIds : null;
    if (job.maxPages > 1 && readers && !ids.some((id) => readers.includes(id))) {
        return `This job can send up to ${job.maxPages} pages at once, and none of these services reads that many.`
            + ` Add one that does: ${joinNames(readers.map((id) => nameOf(index, id)), 'or')}.`;
    }
    return null;
}

/** A service in the "Add a service" list, with its state when it cannot answer now. */
export function addOptionLabel(service) {
    const { key, label } = service.state;
    if (key === 'working' || key === 'cannot') return service.name;
    return `${service.name} (${label.charAt(0).toLowerCase()}${label.slice(1)})`;
}

/** The services a job's own order may still take: those that can do it and have a key. */
export function addableForJob(job, ids, index, now = Date.now()) {
    return index.order
        .filter((id) => !ids.includes(id) && job.capableProviderIds?.includes(id) && hasKey(index.byId.get(id)))
        .map((id) => jobService(job, index, id, now));
}

/** The default order's chips: its services with a key, each with what keeps it from answering. */
export function defaultChain(index, now = Date.now()) {
    return defaultOrderIds(index).map((id) => ({
        id,
        name: nameOf(index, id),
        state: describeService(index.byId.get(id), now),
    }));
}

/** The services one job's editor lists, with their states for that job. */
export function jobRows(job, ids, index, now = Date.now()) {
    return ids.map((id) => jobService(job, index, id, now));
}

/** "Google Gemini is resting until 4:52 PM", "OpenRouter's key can't be read", or `null`. */
function problemOf(service) {
    const { key, label } = service.state;
    if (key === 'resting') return `${service.name} is ${label.charAt(0).toLowerCase()}${label.slice(1)}`;
    if (key === 'unreadable') return `${service.name}'s key can't be read`;
    return null;
}

/**
 * The notice over the jobs. Success when every job has a working service;
 * otherwise the jobs that have none, warning when they only wait for a resting
 * service and danger when one has nothing that can answer. Its second line
 * names each service in some job's order that rests or whose key cannot be
 * read, once.
 */
export function describeJobsNotice(jobs) {
    const named = new Set();
    const problems = [];
    for (const job of jobs) {
        for (const service of job.chain) {
            const problem = named.has(service.id) ? null : problemOf(service);
            if (!problem) continue;
            named.add(service.id);
            problems.push(problem);
        }
    }

    const failing = jobs.filter((job) => job.status.kind !== 'working');
    if (failing.length === 0) {
        return {
            tone: 'success',
            title: jobs.length === 1 ? 'The job is working.' : `All ${jobs.length} jobs are working.`,
            lines: problems.length > 0
                ? [`${joinNames(problems)}; backups cover ${problems.length === 1 ? 'it' : 'them'}.`]
                : [],
        };
    }
    const one = failing.length === 1;
    return {
        tone: failing.some((job) => job.status.kind === 'stopped') ? 'danger' : 'warning',
        title: `${failing.length} ${one ? 'job has' : 'jobs have'} no working service: ${failing.map((job) => job.label).join(', ')}.`,
        lines: [
            `Add a key or change ${one ? 'its' : 'their'} order.`,
            ...(problems.length > 0 ? [`${joinNames(problems)}.`] : []),
        ],
    };
}

/**
 * Every job as its card shows it, and the notice over them. `routing.jobs` is
 * the server's list: its labels, descriptions and orders are used as sent.
 */
export function buildJobsView(providers = [], routing = null, now = Date.now()) {
    const index = indexServices(providers, routing);
    const jobs = (routing?.jobs || []).map((job) => {
        const chain = jobChain(job, index, now);
        return { ...job, own: ownOrderOf(job) !== null, chain, status: describeJobStatus(chain) };
    });
    return { index, jobs, notice: jobs.length > 0 ? describeJobsNotice(jobs) : null };
}
