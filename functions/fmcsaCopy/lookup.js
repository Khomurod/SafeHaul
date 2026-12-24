/**
 * Finds carriers in the copy of FMCSA's census, by USDOT number or by name. One
 * lookup reads one small file.
 *
 * A search by name finds the names that begin with what was asked; a name of
 * fewer than five letters and digits, only when it is the whole name. A word
 * from the middle of a name is not found here: that is what asking FMCSA itself
 * is for.
 */

const { COLUMNS } = require('./census');
const { SHARDS, dotShard, readShard } = require('./files');
const { nameKey, nameShard, PREFIX_LENGTH } = require('./names');

const STATE = COLUMNS.indexOf('phy_state');
const COUNTRY = COLUMNS.indexOf('phy_country');
const STATUS = COLUMNS.indexOf('status_code');

/** As many as the verification request offers. */
const MATCHES_OFFERED = 5;

/** A stored row as FMCSA's own answer has it. */
const asCarrier = (row) => Object.fromEntries(COLUMNS.map((column, index) => [column, row[index]]));

/**
 * @param {string} place where the copy in use is (`current.place`)
 * @param {string|number} dot
 * @returns {Promise<object|null>}
 */
async function carrierByDot(place, dot) {
    const digits = String(dot ?? '').trim();
    if (!/^\d{1,9}$/.test(digits)) return null;
    const wanted = String(Number(digits));
    const row = (await readShard(place, 'dot', dotShard(wanted))).find(([number]) => number === wanted);
    return row ? asCarrier(row) : null;
}

/**
 * Carriers of this name, at most five: the ones of exactly that name first,
 * then the ones in that state, then the ones still in business.
 *
 * @param {string} place where the copy in use is (`current.place`)
 * @param {{ name: string, state?: string, country?: string }} employer `state` and
 *   `country` as FMCSA writes them, "TX", "US"; the country only when the state's
 *   code is another country's too
 * @returns {Promise<object[]>}
 */
async function carriersByName(place, { name, state = '', country = '' }) {
    const wanted = nameKey(name);
    if (!wanted) return [];
    const inState = String(state || '').trim().toUpperCase();
    const isLocal = (row) => row[STATE] === inState && (!country || row[COUNTRY] === country);
    const found = [];
    for (const [legal, trade, ...row] of await readShard(place, 'name', nameShard(wanted, SHARDS.name))) {
        const exact = legal === wanted || trade === wanted;
        // The names a short text begins are spread over many files: a few of them here would be chance.
        const begins = wanted.length >= PREFIX_LENGTH && (legal.startsWith(wanted) || trade.startsWith(wanted));
        if (!exact && !begins) continue;
        const rank = (exact ? 4 : 0) + (inState && isLocal(row) ? 2 : 0) + (row[STATUS] === 'A' ? 1 : 0);
        found.push({ row, rank, length: Math.min(...[legal, trade].filter((key) => key.startsWith(wanted)).map((key) => key.length)) });
    }
    // Of equals, the name closest to what was asked, and then the oldest number.
    found.sort((one, other) => other.rank - one.rank || one.length - other.length || Number(one.row[0]) - Number(other.row[0]));
    return found.slice(0, MATCHES_OFFERED).map(({ row }) => asCarrier(row));
}

module.exports = { MATCHES_OFFERED, carrierByDot, carriersByName };
