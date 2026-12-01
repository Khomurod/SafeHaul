/**
 * What Blog Posts says after a publication check that attempted nothing:
 * plain words for each reason, the next publication day by name, and what an
 * older server, which names no next day, can still be told.
 */
import { describe, expect, it } from 'vitest';

import { describeQuietCheck, formatPublicationDay } from './blogPublicationPresentation';

const quiet = (extra) => ({ dueCount: 1, attempted: 0, published: 0, results: [], ...extra });

describe('the next publication day', () => {
    it('is named as a calendar day, whatever the browser\'s time zone', () => {
        expect(formatPublicationDay('2026-12-02')).toBe('Wednesday, Dec 2');
        expect(formatPublicationDay('2026-11-02')).toBe('Monday, Nov 2');
        expect(formatPublicationDay(null)).toBeNull();
        expect(formatPublicationDay('Dec 2')).toBeNull();
    });
});

describe('a check that attempted nothing', () => {
    it('says a day with no article is not a publication day, and when the next one is', () => {
        expect(describeQuietCheck(quiet({ dueCount: 0, notPublicationDay: true, nextPublicationDate: '2026-12-02' })))
            .toBe('Today is not a publication day. Articles publish on Monday, Wednesday and Friday from 07:00 Chicago time; '
                + 'the next is due Wednesday, Dec 2.');
        expect(describeQuietCheck(quiet({ dueCount: 0, notPublicationDay: true })))
            .toBe('Today is not a publication day. Articles publish on Monday, Wednesday and Friday from 07:00 Chicago time.');
    });

    it('says a publication day before 07:00 is not due yet', () => {
        expect(describeQuietCheck(quiet({ dueCount: 0, nextPublicationDate: '2026-12-02' })))
            .toBe('Nothing is due yet: the day’s article publishes from 07:00 Chicago time.');
    });

    it('says a day the editor closed has no article, and names the next publication day', () => {
        expect(describeQuietCheck(quiet({ daySkipped: true, nextPublicationDate: '2026-12-04' })))
            .toBe('Today has no article: the editor scored it below the quality bar after one revision. '
                + 'The next one is due Friday, Dec 4, from 07:00 Chicago time.');
        expect(describeQuietCheck(quiet({ daySkipped: true })))
            .toBe('Today has no article: the editor scored it below the quality bar after one revision. '
                + 'The next one is due on the next publication day, from 07:00 Chicago time.');
    });

    it('otherwise says the day\'s article is out', () => {
        expect(describeQuietCheck(quiet({ nextPublicationDate: '2026-12-04' }))).toBe('Today’s article is already published.');
        expect(describeQuietCheck(undefined)).toBe('Today’s article is already published.');
    });
});
