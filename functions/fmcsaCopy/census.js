/**
 * Downloads FMCSA's Company Census File, the public list of every carrier with
 * a USDOT number (data.transportation.gov, dataset `az4n-8mr2`, about 4.5
 * million rows), and keeps the columns the verification request reads.
 *
 * Two addresses give the same list. `columns` is asked first: only our columns,
 * a third of the size. `export` is the whole file FMCSA offers for download.
 * FMCSA refuses, stalls or breaks off now and then, so they are asked in turn,
 * with pauses, until one gives a whole file or the time is up.
 *
 * A file is used only when it is whole (`problemWith`): a download can end early
 * without an error, and would then hide thousands of companies.
 */

const { createCsvReader } = require('./csv');

const ORIGIN = 'https://data.transportation.gov';
const DATASET = 'az4n-8mr2';

/** The columns kept, in the order a stored row holds them: `FMCSA_SELECT_PEV` in the site's fmcsaEmployerSocrata.js. */
const COLUMNS = Object.freeze([
    'dot_number', 'legal_name', 'dba_name', 'phy_street', 'phy_city', 'phy_state', 'phy_country',
    'phone', 'cell_phone', 'email_address', 'status_code', 'phy_zip', 'fax',
]);
const NAME = COLUMNS.indexOf('legal_name');
const EMAIL = COLUMNS.indexOf('email_address');

const RESOURCE = `${ORIGIN}/resource/${DATASET}`;
const SOURCES = Object.freeze([
    { id: 'columns', url: `${RESOURCE}.csv?${new URLSearchParams({ $select: COLUMNS.join(','), $limit: '20000000' })}` },
    { id: 'export', url: `${ORIGIN}/api/v3/views/${DATASET}/export.csv?accessType=DOWNLOAD` },
]);

/** The pauses before asking again: six downloads in all, the two addresses in turn. */
const PAUSES_MS = Object.freeze([5000, 30000, 60000, 120000, 120000]);
/** How long FMCSA may stay silent, before its first answer and between two pieces. */
const SILENCE_MS = 120 * 1000;
/** With less than this left, a new download would not finish. */
const LEAST_TIME_MS = 4 * 60 * 1000;

/** The list had 4,542,847 rows on 2026-12-12 and grows: what the first copy is measured against. */
const KNOWN_CARRIERS = 4540000;

class CensusError extends Error {
    /** @param {string} code what went wrong, from the fixed words below and `http_<status>` */
    constructor(code, tried = []) {
        super(`FMCSA census: ${code}`);
        this.name = 'CensusError';
        this.code = code;
        /** Every download tried and how it ended, for the record. */
        this.tried = tried;
    }
}

/** "DOT_NUMBER", "Dot Number" and "dot_number" are one column. */
const columnName = (text) => String(text).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_');

/** Reads one address to its end, handing each carrier to `files.add`. */
async function readSource(source, files, { deadlineAt, fetchImpl }) {
    const controller = new AbortController();
    const silence = setTimeout(() => controller.abort(), SILENCE_MS);
    const stats = { source: source.id, carriers: 0, named: 0, emails: 0, unreadable: 0, bytes: 0 };
    let width = 0;
    let lastWidth = 0;

    const reader = createCsvReader((fields, fieldCount) => {
        if (width === 0) {
            const header = fields.map(columnName);
            const positions = COLUMNS.map((column) => header.indexOf(column));
            if (positions.includes(-1)) throw new CensusError('columns_missing');
            width = fieldCount;
            lastWidth = fieldCount;
            return positions;
        }
        lastWidth = fieldCount;
        const row = fields.map((value) => value.trim());
        const dot = row[0].replace(/,/g, '');
        if (fieldCount !== width || !/^\d{1,9}$/.test(dot) || Number(dot) === 0) {
            stats.unreadable += 1;
            return undefined;
        }
        row[0] = String(Number(dot));
        stats.carriers += 1;
        if (row[NAME]) stats.named += 1;
        if (row[EMAIL]) stats.emails += 1;
        files.add(row);
        return undefined;
    });

    try {
        let response;
        try {
            response = await fetchImpl(source.url, { headers: { Accept: 'text/csv' }, signal: controller.signal });
        } catch {
            throw new CensusError('no_answer');
        }
        if (response.status !== 200) {
            await response.body?.cancel().catch(() => {});
            throw new CensusError(`http_${response.status}`);
        }
        const decoder = new TextDecoder('utf-8');
        try {
            for await (const piece of response.body) {
                silence.refresh();
                if (Date.now() > deadlineAt) throw new CensusError('too_slow');
                stats.bytes += piece.length;
                reader.write(decoder.decode(piece, { stream: true }));
            }
            reader.write(decoder.decode());
            reader.end();
        } catch (error) {
            if (error instanceof CensusError) throw error;
            throw new CensusError(error?.name === 'CsvError' ? error.code : 'broke_off');
        }
        if (width === 0) throw new CensusError('columns_missing');
        if (lastWidth !== width) throw new CensusError('csv_cut_short');
        return stats;
    } finally {
        clearTimeout(silence);
        controller.abort();
    }
}

/**
 * Why this download may not become the copy, or null.
 *
 * @param {object} stats what `readSource` counted
 * FMCSA's own count decides whether the file is whole, so that a list FMCSA has
 * cleaned up can still replace ours; not one that lost a fifth, which is more
 * likely a list FMCSA is filling again. Without the count the list is taken to
 * have grown, as it does.
 *
 * @param {{ usual: number, expected?: number|null }} known how many carriers the
 *   copy in use has, and how many FMCSA says it has now (null when it did not say)
 */
function problemWith(stats, { usual, expected = null }) {
    const rows = stats.carriers + stats.unreadable;
    if (stats.unreadable > rows * 0.001) return 'unreadable_rows';
    // FMCSA counts a moment after the file: a few rows may have come between.
    const least = expected ? Math.max(expected * 0.999, usual * 0.8) : usual * 0.995;
    if (rows < least) return 'too_few_carriers';
    // A column that arrives empty would take every company's name or email away.
    if (stats.named < stats.carriers * 0.9 || stats.emails < stats.carriers * 0.25) return 'columns_empty';
    return null;
}

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** An answer that another try will not change: the address is not asked again. */
const isFinal = (code) => code === 'columns_missing' || (/^http_4/.test(code) && !['http_408', 'http_429'].includes(code));

/**
 * One whole census, or a `CensusError` that names the last failure and lists all.
 *
 * @param {object} options
 * @param {() => { add: (row: string[]) => void }} options.startFiles an empty
 *   set of files for each download, so that a broken one leaves nothing behind
 * @param {number} options.deadlineAt when to give up
 * @param {number} options.usual how many carriers the copy in use has
 * @returns {Promise<{ files: object, stats: object, expected: number|null, tried: string[] }>}
 *   `expected`: how many FMCSA says it has, null when it did not say
 */
async function downloadCensus({ startFiles, deadlineAt, usual, fetchImpl = fetch, sleep = wait }) {
    const tried = [];
    let expected = null;
    const givenUp = new Set();
    let code = 'too_slow';
    for (let turn = 0; turn <= PAUSES_MS.length; turn += 1) {
        const source = SOURCES[turn % SOURCES.length];
        if (givenUp.has(source.id)) continue;
        if (tried.length > 0) await sleep(PAUSES_MS[turn - 1]);
        if (Date.now() + LEAST_TIME_MS > deadlineAt) break;
        const files = startFiles();
        try {
            const stats = await readSource(source, files, { deadlineAt, fetchImpl });
            expected = expected ?? await countCarriers({ fetchImpl, sleep });
            const problem = problemWith(stats, { usual, expected });
            if (!problem) return { files, stats, expected, tried };
            code = problem;
            tried.push(`${source.id}:${problem}:${stats.carriers}`);
        } catch (error) {
            if (!(error instanceof CensusError)) throw error;
            code = error.code;
            tried.push(`${source.id}:${code}`);
            if (isFinal(code)) givenUp.add(source.id);
        }
    }
    throw new CensusError(code, tried);
}

/** The pauses before asking a small question again. */
const QUESTION_PAUSES_MS = Object.freeze([2000, 10000, 30000]);
const QUESTION_MS = 20 * 1000;

/** A small question to the live census, asked patiently. Null when it will not answer. */
async function askCensus(query, { fetchImpl = fetch, sleep = wait } = {}) {
    for (let turn = 0; ; turn += 1) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), QUESTION_MS);
        try {
            const response = await fetchImpl(`${RESOURCE}.json?${new URLSearchParams(query)}`, {
                headers: { Accept: 'application/json' }, signal: controller.signal,
            });
            const rows = response.status === 200 ? await response.json() : null;
            if (Array.isArray(rows)) return rows;
        } catch {
            // No answer: asked again below.
        } finally {
            clearTimeout(timer);
            // Lets go of a refusal nobody reads.
            controller.abort();
        }
        if (turn >= QUESTION_PAUSES_MS.length) return null;
        await sleep(QUESTION_PAUSES_MS[turn]);
    }
}

/** How many carriers FMCSA says the census has now, or null. */
async function countCarriers(deps) {
    const rows = await askCensus({ $select: 'count(*)' }, deps);
    const count = Number(Object.values(rows?.[0] || {})[0]);
    return Number.isSafeInteger(count) && count > 0 ? count : null;
}

/** The live rows for these USDOT numbers, as stored rows, or null when FMCSA will not answer. */
async function liveCarriers(dots, deps) {
    const rows = await askCensus({
        $select: COLUMNS.join(','), $where: `dot_number in (${dots.map(Number).join(', ')})`, $limit: String(dots.length),
    }, deps);
    return rows && rows.map((row) => COLUMNS.map((column) => String(row[column] ?? '').trim()));
}

module.exports = {
    COLUMNS,
    SOURCES,
    KNOWN_CARRIERS,
    CensusError,
    problemWith,
    downloadCensus,
    countCarriers,
    liveCarriers,
};
