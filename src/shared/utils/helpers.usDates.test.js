/**
 * Dates read US style, month first, on any device:
 * - `formatStoredDate`, a stored date on a screen, in the app's words (K3);
 * - `formatNumericDate`, a date as numbers (`MM/DD/YYYY`, a month `MM/YYYY`),
 *   the style of documents.
 * A stored day or month reads as written; an instant reads on the viewer's
 * calendar unless a zone is named; other text is left as it came.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { pretendDeviceLocale } from '@/tests/deviceLocale.support';
import { formatNumericDate, formatStoredDate } from './helpers';

let zone;
let restoreLocale;

beforeEach(() => {
    zone = process.env.TZ;
    process.env.TZ = 'America/Chicago';
    // A Russian phone: a call that named no locale would read 28.11.2026.
    restoreLocale = pretendDeviceLocale('ru-RU');
});

afterEach(() => {
    restoreLocale();
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
});

describe('formatNumericDate', () => {
    it('runs on a device that reads dates day first', () => {
        expect(new Date(2026, 10, 28).toLocaleDateString()).toBe('28.11.2026');
    });

    it('reads a stored ISO day month first, whatever the zone', () => {
        expect(formatNumericDate('2026-11-28')).toBe('11/28/2026');
        expect(formatNumericDate(' 1990-05-04 ')).toBe('05/04/1990');
    });

    it('reads a stored ISO month as MM/YYYY', () => {
        expect(formatNumericDate('2021-04')).toBe('04/2021');
    });

    it('reads a Date on the viewer\'s calendar, or in the zone it is given', () => {
        // 01:30 UTC on 1 November is the evening of 31 October in Chicago.
        const at = new Date('2026-11-01T01:30:00Z');
        expect(formatNumericDate(at)).toBe('10/31/2026');
        expect(formatNumericDate(at, { timeZone: 'UTC' })).toBe('11/01/2026');
        expect(formatNumericDate('2026-11-01T01:30:00.000Z')).toBe('10/31/2026');
        expect(formatNumericDate(at.getTime())).toBe('10/31/2026');
    });

    it('reads a Firestore Timestamp and its stored { seconds } form', () => {
        const millis = Date.parse('2026-06-02T16:05:00Z');
        expect(formatNumericDate({ toDate: () => new Date(millis) })).toBe('06/02/2026');
        expect(formatNumericDate({ seconds: millis / 1000, nanoseconds: 0 })).toBe('06/02/2026');
    });

    it('is empty for nothing, and for an instant that is no date', () => {
        expect(formatNumericDate(undefined)).toBe('');
        expect(formatNumericDate(null)).toBe('');
        expect(formatNumericDate('')).toBe('');
        expect(formatNumericDate('   ')).toBe('');
        expect(formatNumericDate(new Date('nonsense'))).toBe('');
        expect(formatNumericDate({})).toBe('');
    });

    it('leaves other text as it came rather than re-reading it', () => {
        expect(formatNumericDate('Present')).toBe('Present');
        expect(formatNumericDate('3/5/2024')).toBe('3/5/2024');
        // Not a real day or month: shown as stored, never turned into another one.
        expect(formatNumericDate('2026-02-30')).toBe('2026-02-30');
        expect(formatNumericDate('2026-13')).toBe('2026-13');
    });
});

describe('formatStoredDate', () => {
    it('reads a stored day or month in the app\'s words, whatever the zone', () => {
        expect(formatStoredDate('1986-09-14')).toBe('Sep 14, 1986');
        expect(formatStoredDate(' 2021-04 ')).toBe('Apr 2021');
    });

    it('reads an instant on the viewer\'s calendar', () => {
        // 01:30 UTC on 1 November is the evening of 31 October in Chicago.
        expect(formatStoredDate('2026-11-01T01:30:00.000Z')).toBe('Oct 31, 2026');
        expect(formatStoredDate(new Date('2026-11-01T01:30:00Z'))).toBe('Oct 31, 2026');
        expect(formatStoredDate({ toDate: () => new Date('2026-06-02T16:05:00Z') })).toBe('Jun 2, 2026');
    });

    it('leaves other text as it came, and never hides it', () => {
        expect(formatStoredDate('Present')).toBe('Present');
        expect(formatStoredDate('3/5/2024')).toBe('3/5/2024');
        expect(formatStoredDate('2026-02-30')).toBe('2026-02-30');
    });

    it('is empty for nothing', () => {
        expect(formatStoredDate(undefined)).toBe('');
        expect(formatStoredDate(null)).toBe('');
        expect(formatStoredDate('  ')).toBe('');
        expect(formatStoredDate(new Date('nonsense'))).toBe('');
    });
});
