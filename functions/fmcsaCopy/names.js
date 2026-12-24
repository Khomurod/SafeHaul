/**
 * How a carrier's name is compared, and in which file of the copy it is kept.
 *
 * Drivers and FMCSA write one name in many ways: "J.B. Hunt Transport, Inc.",
 * "J B HUNT TRANSPORT INC", "JB Hunt". Two names are one when their keys are.
 */

const LEGAL_FORMS = new Set([
    'INC', 'INCORPORATED', 'LLC', 'LC', 'LLP', 'LP', 'CORP', 'CORPORATION', 'CO', 'COMPANY', 'LTD', 'LIMITED',
]);
const SMALL_WORDS = new Set(['THE', 'AND']);

/** What a search by the beginning of a name can rely on: names that share it are in one file. */
const PREFIX_LENGTH = 5;

/**
 * Letters and digits only, without the legal form at the end, "the" or "and":
 * `JBHUNTTRANSPORT`. `''` for a name with neither letters nor digits.
 */
function nameKey(name) {
    const words = String(name ?? '')
        .normalize('NFKD')
        .toUpperCase()
        .replace(/[\p{M}'’`.]+/gu, '')
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim()
        .replace(/ L L C$/, ' LLC')
        .split(' ');
    while (words.length > 1 && LEGAL_FORMS.has(words[words.length - 1])) words.pop();
    const telling = words.filter((word) => !SMALL_WORDS.has(word));
    return (telling.length > 0 ? telling : words).join('');
}

/** 32-bit FNV-1a: the same text always lands in the same file. */
function hashOf(text) {
    let hash = 0x811c9dc5;
    for (let index = 0; index < text.length; index += 1) {
        hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
    }
    return hash >>> 0;
}

/** The file that holds every name beginning as this key does. */
function nameShard(key, shardCount) {
    return hashOf(key.slice(0, PREFIX_LENGTH)) % shardCount;
}

module.exports = { nameKey, nameShard, hashOf, PREFIX_LENGTH };
