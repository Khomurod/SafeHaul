/**
 * The one server helper for dates a person reads: month first, US English, in
 * the zone the caller names, whatever the runtime's own locale and zone.
 */
const { formatUsDate, formatUsDateTime, formatUsTime } = require('../../shared/usDate');

const AT = Date.UTC(2026, 10, 28, 21, 4, 5); // 2026-11-28T21:04:05Z
const timestamp = (millis) => ({ toMillis: () => millis, toDate: () => new Date(millis) });

describe('formatUsDate', () => {
    it('reorders a stored day and a stored month, with no time zone in play', () => {
        expect(formatUsDate('2026-11-28')).toBe('11/28/2026');
        expect(formatUsDate('2026-01-05')).toBe('01/05/2026');
        expect(formatUsDate('2026-11')).toBe('11/2026');
        expect(formatUsDate(' 2026-11-28 ')).toBe('11/28/2026');
        // The day stays the stored day in any zone: it is not an instant.
        expect(formatUsDate('2026-11-28', { timeZone: 'Pacific/Kiritimati' })).toBe('11/28/2026');
    });

    it('passes any other text through exactly as it came', () => {
        for (const text of ['November 28, 2026', '11/28/2026', 'Present', 'N/A', '', '2026-11-28T21:04:05Z', '2026-1-5']) {
            expect(formatUsDate(text)).toBe(text);
        }
    });

    it('reads an instant from a Date, a Firestore Timestamp or epoch milliseconds, in UTC unless told otherwise', () => {
        expect(formatUsDate(new Date(AT))).toBe('11/28/2026');
        expect(formatUsDate(timestamp(AT))).toBe('11/28/2026');
        expect(formatUsDate(AT)).toBe('11/28/2026');
        expect(formatUsDate({ toDate: () => new Date(AT) })).toBe('11/28/2026');
    });

    it('reads the instant\'s day in the zone it is given', () => {
        const lateEvening = Date.UTC(2026, 10, 29, 3, 0); // 9 pm on the 28th in Chicago
        expect(formatUsDate(lateEvening)).toBe('11/29/2026');
        expect(formatUsDate(lateEvening, { timeZone: 'America/Chicago' })).toBe('11/28/2026');
    });

    it('gives nothing for nothing, and for an instant that is not one', () => {
        for (const value of [null, undefined, new Date('not a date'), Number.NaN, {}, timestamp(Number.NaN)]) {
            expect(formatUsDate(value)).toBe('');
        }
    });

    it('gives nothing, and never throws, for a number past the range a Date can hold', () => {
        // A stored employment date of 1e20 once threw here and would have stopped
        // the daily PEV reminders for every company.
        for (const value of [1e20, -1e20, Number.MAX_VALUE]) {
            expect(formatUsDate(value)).toBe('');
            expect(formatUsTime(value)).toBe('');
            expect(formatUsDateTime(value)).toBe('');
        }
    });
});

describe('formatUsTime', () => {
    it('is a 12-hour clock with AM or PM', () => {
        expect(formatUsTime(AT)).toBe('9:04 PM');
        expect(formatUsTime(Date.UTC(2026, 0, 1, 0, 5))).toBe('12:05 AM');
        expect(formatUsTime(Date.UTC(2026, 0, 1, 12, 0))).toBe('12:00 PM');
        expect(formatUsTime(AT, { seconds: true })).toBe('9:04:05 PM');
    });

    it('reads the zone it is given, and names it when asked', () => {
        expect(formatUsTime(AT, { timeZone: 'America/Chicago' })).toBe('3:04 PM');
        expect(formatUsTime(AT, { zone: true })).toBe('9:04 PM UTC');
        expect(formatUsTime(AT, { timeZone: 'America/Chicago', zone: true })).toBe('3:04 PM CST');
    });

    it('gives nothing for an instant that is not one', () => {
        expect(formatUsTime(new Date('not a date'))).toBe('');
        expect(formatUsTime(null)).toBe('');
    });
});

describe('formatUsDateTime', () => {
    it('is the day, then the 12-hour time and its zone', () => {
        expect(formatUsDateTime(AT)).toBe('11/28/2026, 9:04 PM UTC');
        expect(formatUsDateTime(timestamp(AT), { seconds: true })).toBe('11/28/2026, 9:04:05 PM UTC');
        expect(formatUsDateTime(new Date(AT), { timeZone: 'America/Chicago' })).toBe('11/28/2026, 3:04 PM CST');
        expect(formatUsDateTime(Date.UTC(2026, 6, 1, 12, 0), { timeZone: 'America/Chicago' })).toBe('07/01/2026, 7:00 AM CDT');
    });

    it('takes the day and the time from the same zone across midnight', () => {
        expect(formatUsDateTime(Date.UTC(2026, 10, 29, 3, 0), { timeZone: 'America/Los_Angeles' }))
            .toBe('11/28/2026, 7:00 PM PST');
    });

    it('uses only plain spaces, which the PDFs\' standard font can draw', () => {
        expect(formatUsDateTime(AT, { seconds: true })).toMatch(/^[\x20-\x7e]+$/);
    });

    it('gives nothing for nothing, and does not reformat text', () => {
        expect(formatUsDateTime(undefined)).toBe('');
        expect(formatUsDateTime(new Date('not a date'))).toBe('');
        expect(formatUsDateTime('2026-11-28')).toBe('');
    });
});
