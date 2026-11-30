/**
 * Dates as a person reads them: US English, month first, in a time zone the
 * caller names (UTC unless it says otherwise), never the runtime's own locale
 * or zone.
 *
 * - A stored calendar day, `YYYY-MM-DD`, reads `MM/DD/YYYY`, and a stored month,
 *   `YYYY-MM`, reads `MM/YYYY`: the same digits reordered, with no time zone in
 *   play. Any other text is returned exactly as it came, so a value that is
 *   already words ("November 28, 2026") or something a person typed passes
 *   through untouched.
 * - An instant (a `Date`, a Firestore `Timestamp` or epoch milliseconds) reads
 *   as its day, or its day and 12-hour time, in the named zone. Nothing to read
 *   is `''`.
 *
 * The text is assembled from `formatToParts`, so it never depends on which
 * separators a runtime's ICU puts between the parts (some put a narrow no-break
 * space before AM/PM, which the PDFs' standard font cannot draw).
 *
 * Only what a person reads goes through here: stored values, keys, query
 * bounds, file names and anything compared as a string keep their own formats.
 */
const { millisOf } = require('./millisOf');

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_MONTH = /^(\d{4})-(\d{2})$/;

const DAY_PARTS = { year: 'numeric', month: '2-digit', day: '2-digit' };

const formatters = new Map();

/** The named parts of `date` in `timeZone`, from one cached en-US formatter per shape. */
function partsOf(date, timeZone, options) {
    const key = `${timeZone}|${JSON.stringify(options)}`;
    if (!formatters.has(key)) {
        formatters.set(key, new Intl.DateTimeFormat('en-US', { ...options, timeZone }));
    }
    const parts = {};
    for (const part of formatters.get(key).formatToParts(date)) {
        if (part.type !== 'literal') parts[part.type] = part.value;
    }
    return parts;
}

/**
 * The instant a Date, Timestamp (or anything with its `toDate`) or epoch
 * milliseconds holds, or null, also for a number past the range a Date can hold
 * (`1e20`): formatting that would throw, and one stored value must never stop a
 * caller that formats many, such as the daily PEV reminders.
 */
function instantOf(value) {
    let millis = typeof value === 'number' ? value : millisOf(value);
    if (millis === null && typeof value?.toDate === 'function') millis = millisOf(value.toDate());
    if (!Number.isFinite(millis)) return null;
    const at = new Date(millis);
    return Number.isNaN(at.getTime()) ? null : at;
}

/**
 * `MM/DD/YYYY` (a stored day, or an instant's day in `timeZone`), `MM/YYYY`
 * (a stored month), any other text as it is, else `''`.
 */
function formatUsDate(value, { timeZone = 'UTC' } = {}) {
    if (typeof value === 'string') {
        const text = value.trim();
        const day = ISO_DAY.exec(text);
        if (day) return `${day[2]}/${day[3]}/${day[1]}`;
        const month = ISO_MONTH.exec(text);
        return month ? `${month[2]}/${month[1]}` : value;
    }
    const at = instantOf(value);
    if (!at) return '';
    const { month, day, year } = partsOf(at, timeZone, DAY_PARTS);
    return `${month}/${day}/${year}`;
}

/** An instant's 12-hour time in `timeZone`: "3:04 PM", "3:04:05 PM" with seconds, "3:04 PM UTC" with the zone; else `''`. */
function formatUsTime(value, { timeZone = 'UTC', seconds = false, zone = false } = {}) {
    const at = instantOf(value);
    if (!at) return '';
    const parts = partsOf(at, timeZone, {
        hour: 'numeric',
        minute: '2-digit',
        ...(seconds ? { second: '2-digit' } : {}),
        hour12: true,
        ...(zone ? { timeZoneName: 'short' } : {}),
    });
    const clock = [parts.hour, parts.minute, ...(seconds ? [parts.second] : [])].join(':');
    return [clock, parts.dayPeriod, ...(zone ? [parts.timeZoneName] : [])].join(' ');
}

/** An instant as "11/28/2026, 3:04 PM UTC" in `timeZone`, its zone always named; else `''`. */
function formatUsDateTime(value, { timeZone = 'UTC', seconds = false } = {}) {
    const at = instantOf(value);
    if (!at) return '';
    return `${formatUsDate(at, { timeZone })}, ${formatUsTime(at, { timeZone, seconds, zone: true })}`;
}

module.exports = { formatUsDate, formatUsDateTime, formatUsTime };
