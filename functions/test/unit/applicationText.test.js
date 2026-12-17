/**
 * The application PDF's own wording for instants: the day in US words, the
 * time on a 12-hour clock, always said to be UTC.
 */
const { formatDay, formatInstant, formatMonth } = require('../../shared/pdf/applicationText');

describe('application PDF dates and times', () => {
    it('states an instant as its UTC day in words and its 12-hour UTC time', () => {
        expect(formatInstant('2026-07-14T15:22:41.000Z')).toBe('July 14, 2026 at 3:22 PM UTC');
        expect(formatInstant('2026-03-14T09:07:00Z')).toBe('March 14, 2026 at 9:07 AM UTC');
        expect(formatInstant('2026-01-01T00:05:00Z')).toBe('January 1, 2026 at 12:05 AM UTC');
        // The time and the day are the same instant's, in the same zone.
        expect(formatInstant('2026-11-29T03:00:00-05:00')).toBe('November 29, 2026 at 8:00 AM UTC');
    });

    it('keeps the day alone, and a month, in words', () => {
        expect(formatDay('2026-07-14T23:59:00Z')).toBe('July 14, 2026');
        expect(formatMonth('2026-03')).toBe('March 2026');
    });

    it('prints what it cannot read as it was, and nothing for nothing', () => {
        expect(formatInstant('not a time')).toBe('not a time');
        expect(formatInstant('')).toBeNull();
        expect(formatInstant(null)).toBeNull();
    });
});
