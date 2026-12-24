/**
 * Keeps our own copy of FMCSA's Company Census File, so that finding a former
 * employer does not wait for FMCSA, which refuses or stalls now and then.
 *
 * `refreshFmcsaCopy` looks every six hours whether a copy is due: when there is
 * none, and three months after the last one. It then downloads the whole census
 * (`./census.js`), writes it beside the copy in use (`./files.js`), looks a
 * hundred companies up in it and compares them with the file they came from,
 * and only then names it as the copy in use. Whatever fails before that, the
 * copy in use stays. After a failure it tries again, less and less often: a
 * download is long, and an address that refuses today may refuse all day.
 *
 * The same hundred companies are then asked of the live census, for the record:
 * a difference there can be a row FMCSA has just changed, so it undoes nothing.
 *
 * What is known is in `system_jobs/fmcsaCopy` (server-only): `current` (which
 * place, since when, how many), and `attempt`, how the last run went. The alert
 * chat hears of each new copy and of a new failure; a message it could not get
 * (`untold`) is sent again at the next look, also to a chat connected later.
 */

const { onSchedule } = require('firebase-functions/v2/scheduler');

const { db } = require('../firebaseAdmin');
const settings = require('../ops/alertSettings');
const telegram = require('../ops/telegram');
const {
    COLUMNS, KNOWN_CARRIERS, CensusError, downloadCensus, liveCarriers,
} = require('./census');
const { LAYOUT, CopyFiles } = require('./files');
const { carrierByDot, carriersByName } = require('./lookup');
const { copyMessage, failureMessage } = require('./messages');
const { hashOf } = require('./names');

const STATE_PATH = Object.freeze(['system_jobs', 'fmcsaCopy']);
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** "Every three months", as the owner asked. */
const COPY_LASTS_MS = 90 * DAY_MS;
/** After the first failure in a row, the second, and so on: twice a day later, then weekly. */
const RETRY_AFTER_MS = Object.freeze([5 * HOUR_MS, DAY_MS, DAY_MS, 7 * DAY_MS]);

/**
 * The longest a scheduled function may run is 30 minutes. The download gets the
 * first 20; writing and trying the copy take about two; the comparison with the
 * live census starts no question after 25.
 */
const TIMEOUT_SECONDS = 1800;
const DOWNLOAD_MS = 20 * 60 * 1000;
const COMPARE_UNTIL_MS = 25 * 60 * 1000;
const LEASE_MS = 35 * 60 * 1000;

/** One carrier in so many is taken for the check, by its number: about a hundred, from the whole list. */
const SAMPLE_ONE_IN = 45000;
const MOST_SAMPLED = 200;
const LIVE_AT_ONCE = 25;

const stateRef = () => db.collection(STATE_PATH[0]).doc(STATE_PATH[1]);
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** Whether a new copy is wanted now. */
function isDue(stored, now) {
    if (Number(stored.leaseUntil) > now || Number(stored.retryAt) > now) return false;
    const { current } = stored;
    return !current || current.layout !== LAYOUT || now - Date.parse(current.loadedAt) >= COPY_LASTS_MS;
}

/**
 * Takes this run's turn when a copy is due (`due`). The next try is set now: a
 * run that is stopped halfway cannot set it afterwards.
 */
async function begin(now) {
    return db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(stateRef());
        const stored = snapshot.exists ? snapshot.data() || {} : {};
        if (!isDue(stored, now)) return { stored, due: false };
        const failures = (Number(stored.failures) || 0) + 1;
        transaction.set(stateRef(), {
            leaseUntil: now + LEASE_MS,
            failures,
            retryAt: now + RETRY_AFTER_MS[Math.min(failures, RETRY_AFTER_MS.length) - 1],
            attempt: { status: 'running', startedAt: new Date(now).toISOString() },
        }, { mergeFields: ['leaseUntil', 'failures', 'retryAt', 'attempt'] });
        return { stored, due: true };
    });
}

const save = (patch) => stateRef().set(patch, { mergeFields: Object.keys(patch) });

const sameRow = (row, carrier) => Boolean(carrier) && COLUMNS.every((column, index) => row[index] === carrier[column]);

/** Looks the sample up in the new copy, as a screen would. */
async function tryCopy(place, sample) {
    const result = { companies: sample.length, byNumber: 0, byName: 0, slowestMs: 0 };
    for (const row of sample) {
        const startedAt = Date.now();
        const carrier = await carrierByDot(place, row[0]);
        const matches = await carriersByName(place, { name: row[1], state: row[5] });
        result.slowestMs = Math.max(result.slowestMs, Date.now() - startedAt);
        if (sameRow(row, carrier)) result.byNumber += 1;
        if (matches.some((match) => match.dot_number === row[0])) result.byName += 1;
    }
    return result;
}

/** Compares the sample with the live census. `asked` is how many FMCSA answered for, in time. */
async function compareWithFmcsa(sample, untilAt, deps) {
    const result = { asked: 0, same: 0, different: {} };
    for (let from = 0; from < sample.length && Date.now() < untilAt; from += LIVE_AT_ONCE) {
        const rows = sample.slice(from, from + LIVE_AT_ONCE);
        const live = await liveCarriers(rows.map(([dot]) => dot), deps);
        if (!live) break;
        const byDot = new Map(live.map((row) => [row[0], row]));
        for (const row of rows) {
            result.asked += 1;
            const now = byDot.get(row[0]);
            const differing = now ? COLUMNS.filter((_column, index) => row[index] !== now[index]) : ['missing'];
            if (differing.length === 0) result.same += 1;
            for (const column of differing) result.different[column] = (result.different[column] || 0) + 1;
        }
    }
    return result;
}

/** Sends to the alert chat. True when it arrived; a copy never depends on it. */
async function send(text, telegramDeps) {
    try {
        const { telegram: connection } = await settings.readSettings();
        const chatId = connection?.chatId;
        const token = chatId === undefined || chatId === null ? null : await settings.readBotToken();
        if (!token) return false;
        await telegram.sendMessage(token, chatId, text, telegramDeps);
        return true;
    } catch (error) {
        console.error(`[fmcsaCopy] message not sent code=${error?.code || 'unknown'}`);
        return false;
    }
}

/** Tells the alert chat, or keeps the message for the next look. */
async function tell(text, telegramDeps) {
    await save({ untold: await send(text, telegramDeps) ? null : text });
}

/** Tells of a failure: one message per reason, not one per try. */
async function tellFailure(code, stored, telegramDeps) {
    if (stored.toldFailure === code) return;
    await save({ toldFailure: code });
    await tell(failureMessage(code, Boolean(stored.current)), telegramDeps);
}

/** Downloads, writes and checks a copy, and puts it in use. */
async function makeCopy(stored, { now, deps }) {
    const startedAt = Date.now();
    const current = stored.current?.layout === LAYOUT ? stored.current : null;
    const sleep = deps.sleep || wait;

    const sample = [];
    const startFiles = () => {
        const files = new CopyFiles();
        sample.length = 0;
        return {
            add(row) {
                files.add(row);
                if (sample.length < MOST_SAMPLED && hashOf(row[0]) % (deps.sampleOneIn || SAMPLE_ONE_IN) === 0) sample.push(row);
            },
            save: (...args) => files.save(...args),
        };
    };

    const { files, stats, expected, tried } = await downloadCensus({
        ...deps, startFiles, deadlineAt: startedAt + DOWNLOAD_MS, usual: current?.carriers || deps.usualCarriers || KNOWN_CARRIERS,
    });
    const downloadSeconds = Math.round((Date.now() - startedAt) / 1000);

    const place = stored.current?.place === 'a' ? 'b' : 'a';
    const changes = await files.save(place, current?.place || null, { sleep });
    const check = await tryCopy(place, sample);
    if (check.companies === 0 || check.byNumber !== check.companies) throw new CensusError('copy_differs', tried);

    const loadedAt = new Date(now).toISOString();
    const attempt = {
        status: 'done',
        startedAt: loadedAt,
        ...stats,
        expected,
        tried,
        changes,
        check,
        downloadSeconds,
        seconds: Math.round((Date.now() - startedAt) / 1000),
    };
    // In one write with how it went: a run stopped after this has still said so.
    await save({
        current: { place, layout: LAYOUT, loadedAt, carriers: stats.carriers },
        failures: 0,
        retryAt: 0,
        toldFailure: null,
        attempt,
        untold: copyMessage(attempt),
    });
    // The copy is in use by now: whatever happens to the comparison, it stays.
    const live = await compareWithFmcsa(sample, startedAt + COMPARE_UNTIL_MS, deps).catch(() => ({ asked: 0, same: 0, different: {} }));
    return { ...attempt, live };
}

/**
 * One look, and a new copy when one is due. Exported apart from the schedule so
 * that tests drive it directly.
 *
 * @param {object} [options]
 * @param {number} [options.now]
 * @param {object} [options.deps] `{ fetchImpl, sleep, sampleOneIn, usualCarriers, telegramDeps }`
 */
async function refreshCopy({ now = Date.now(), deps = {} } = {}) {
    const { stored, due } = await begin(now);
    if (!due) {
        // Not while another run is going: it has its own to tell.
        if (stored.untold && !(Number(stored.leaseUntil) > now)) await tell(stored.untold, deps.telegramDeps);
        return { status: 'not_due' };
    }

    // A run that was stopped (out of time or memory) could not say so itself.
    if (stored.attempt?.status === 'running') await tellFailure('stopped', stored, deps.telegramDeps);

    let attempt;
    try {
        attempt = await makeCopy(stored, { now, deps });
        await tell(copyMessage(attempt), deps.telegramDeps);
    } catch (error) {
        const code = error instanceof CensusError ? error.code : `error_${error?.code || error?.name || 'unknown'}`;
        attempt = { status: 'failed', startedAt: new Date(now).toISOString(), code, tried: error?.tried || [] };
        await tellFailure(code, stored, deps.telegramDeps);
    }
    await save({ attempt, leaseUntil: 0 });
    return attempt;
}

exports.refreshFmcsaCopy = onSchedule({
    // Clear of the hourly jobs, and of FMCSA's own daily update at noon Eastern.
    schedule: '50 4,10,16,22 * * *',
    timeZone: 'America/Chicago',
    timeoutSeconds: TIMEOUT_SECONDS,
    // The whole list is held in memory until it is written.
    memory: '8GiB',
    maxInstances: 1,
    retryCount: 0,
}, async () => {
    const attempt = await refreshCopy();
    // Counts and fixed words only.
    console.log(`[fmcsaCopy] ${JSON.stringify(attempt)}`);
});

Object.assign(exports, { STATE_PATH, stateRef, isDue, refreshCopy });
