// src/shared/utils/helpers.js

import { parseIsoDateParts } from './dateFormHelpers';
import { nationalDigits } from './applicantIdentity';

/**
 * Returns a "Not Specified" string if the value is empty, otherwise returns the value.
 */
export function getFieldValue(value) {
    if (value === null || value === undefined || value === "") {
        return "Not Specified";
    }
    return value;
}

/**
 * Converts a string to Title Case (e.g., "JOHN DOE" -> "John Doe").
 * Handles ALL CAPS, all lowercase, and mixed case inputs.
 */
export function toTitleCase(str) {
    if (!str || typeof str !== 'string') return str;

    return str
        .toLowerCase()
        .split(' ')
        .map(word => word.charAt(0).toUpperCase() + word.slice(1))
        .join(' ');
}

/**
 * A phone's national digits: digits only, a leading US 1 on eleven digits
 * dropped, whatever length is left ('' for none). The one reading of a phone's
 * digits (`nationalDigits`, which the server's `phoneNormalized` and a resumed
 * application's match use too). The server's E.164 form is `toE164Us`.
 */
export function normalizePhone(phone) {
    return nationalDigits(phone);
}

/**
 * Formats a phone number string into (XXX) XXX-XXXX format.
 * If formatting fails (e.g. international number), returns the original input.
 */
export function formatPhoneNumber(phone) {
    if (!phone) return "Not Specified";

    // We use the normalizer to try and get clean digits
    const cleaned = normalizePhone(phone);

    // Standard US Formatting
    if (cleaned.length === 10) {
        const match = cleaned.match(/^(\d{3})(\d{3})(\d{4})$/);
        if (match) {
            return `(${match[1]}) ${match[2]}-${match[3]}`;
        }
    }

    // If it's not a standard 10-digit US number, return the input as-is 
    // rather than "Not Specified" so we don't hide international numbers.
    return phone || "Not Specified";
}

/**
 * A stored calendar date (`YYYY-MM-DD`) or month (`YYYY-MM`) as itself, or
 * `null` for any other text. It is a day or a month, not an instant: read as
 * midnight UTC and shown in the viewer's zone, it fell a day early west of UTC.
 * It has no time to show.
 */
function formatCalendarText(text) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
        const parts = parseIsoDateParts(text);
        if (!parts) return '--';
        return new Date(Date.UTC(parts.year, parts.month - 1, parts.day))
            .toLocaleDateString('en-US', { timeZone: 'UTC', year: 'numeric', month: 'short', day: 'numeric' });
    }
    const month = text.match(/^(\d{4})-(\d{2})$/);
    if (month) {
        const monthNumber = Number(month[2]);
        if (monthNumber < 1 || monthNumber > 12) return '--';
        return new Date(Date.UTC(Number(month[1]), monthNumber - 1, 1))
            .toLocaleDateString('en-US', { timeZone: 'UTC', year: 'numeric', month: 'short' });
    }
    return null;
}

const ISO_TIME = /^\d{4}-\d{2}-\d{2}T/;
const ISO_TEXT = /^\d{4}-\d{2}(-\d{2}(T.*)?)?$/;

/**
 * A stored date as a screen shows it, in `formatDate`'s words: a day
 * "Mar 7, 2026", a month "Mar 2026", an instant its day. Text that is no ISO
 * date (a legacy "3/5/2024", "Present") is shown as it came, never re-read or
 * hidden; nothing is `''`.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function formatStoredDate(value) {
    const text = typeof value === 'string' ? value.trim() : null;
    if (text !== null && !ISO_TEXT.test(text)) return text;
    const shown = formatDate(text ?? value);
    if (shown !== '--') return shown;
    return text ?? '';
}

/** An instant as a Date: a Date, a Firestore Timestamp or its `{ seconds }`, epoch ms, or ISO time text. */
function instantOf(value) {
    if (value instanceof Date) return value;
    if (typeof value?.toDate === 'function') return value.toDate();
    if (typeof value?.seconds === 'number') return new Date(value.seconds * 1000);
    if (typeof value === 'number') return new Date(value);
    if (typeof value === 'string' && ISO_TIME.test(value)) return new Date(value);
    return null;
}

/**
 * A date as numbers, month first: `MM/DD/YYYY`, or `MM/YYYY` for a stored month,
 * whatever the device's language: the style of documents (the VOE, the preserved
 * record). A screen reads in words (`formatDate`, `formatStoredDate`, К3).
 *
 * A stored day (`YYYY-MM-DD`) or month (`YYYY-MM`) reads as written, with no time
 * zone. A Date, a Firestore Timestamp, epoch ms or ISO time text is an instant,
 * read on the viewer's calendar unless `timeZone` names another. Other text (a
 * legacy "3/5/2024", "Present") is returned as it came, never re-read; nothing,
 * or an instant that is no date, is `''`.
 *
 * @param {unknown} value
 * @param {{ timeZone?: string }} [options]
 * @returns {string}
 */
export function formatNumericDate(value, { timeZone } = {}) {
    if (value === null || value === undefined) return '';
    const text = typeof value === 'string' ? value.trim() : null;
    if (text === '') return '';
    if (text !== null && !ISO_TIME.test(text)) {
        const day = parseIsoDateParts(text);
        if (day) return `${String(day.month).padStart(2, '0')}/${String(day.day).padStart(2, '0')}/${day.year}`;
        const month = /^(\d{4})-(\d{2})$/.exec(text);
        if (month && Number(month[2]) >= 1 && Number(month[2]) <= 12) return `${month[2]}/${month[1]}`;
        return text;
    }
    const at = instantOf(text ?? value);
    if (!at || Number.isNaN(at.getTime())) return '';
    return at.toLocaleDateString('en-US', { timeZone, month: '2-digit', day: '2-digit', year: 'numeric' });
}

export function formatDate(date, includeTime = false) {
    if (!date) return '--';

    try {
        const calendar = typeof date === 'string' ? formatCalendarText(date.trim()) : null;
        if (calendar !== null) return calendar;

        let dateObj = date;

        // Handle Firestore Timestamp
        if (date && typeof date.toDate === 'function') {
            dateObj = date.toDate();
        } else if (typeof date === 'string') {
            dateObj = new Date(date);
        }

        // Validate Date
        if (!(dateObj instanceof Date) || Number.isNaN(dateObj.getTime())) {
            return '--';
        }

        /** @type {Intl.DateTimeFormatOptions} */
        const options = {
            year: 'numeric',
            month: 'short',
            day: 'numeric'
        };

        if (includeTime) {
            options.hour = '2-digit';
            options.minute = '2-digit';
        }

        return dateObj.toLocaleDateString('en-US', options);
    } catch (err) {
        console.warn('Date formatting error:', err);
        return '--';
    }
}