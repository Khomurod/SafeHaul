/**
 * The words Blog Posts uses for the editor: scores out of 10 to one decimal,
 * a dash for an older article, the bar and the average in plain sentences, and
 * nothing of the machinery behind them.
 */
import { describe, expect, it } from 'vitest';

import { describeLessons, describeQuality, describeScoreNote, formatScore } from './blogQualityPresentation';

const FORBIDDEN = /provider|model|prompt|undefined|null|NaN/i;
const QUALITY = { bar: 7.6, floor: 7, cap: 8.5, window: 10, average: 7.6, count: 10, previousAverage: 7.4, lessons: [], maxLessons: 20 };

describe('an article\'s score', () => {
    it('is out of 10 to one decimal, or a dash for an article from before the editor', () => {
        expect(formatScore(8.2)).toBe('8.2 / 10');
        expect(formatScore(7)).toBe('7.0 / 10');
        expect(formatScore(null)).toBe('—');
        expect(formatScore(undefined)).toBe('—');
        expect(formatScore(Number.NaN)).toBe('—');
    });

    it('notes the bar it met and a revision, and nothing for an unscored article', () => {
        expect(describeScoreNote({ score: 8.2, scoreBar: 7.4, revised: true })).toBe('bar 7.4 · revised');
        expect(describeScoreNote({ score: 7.5, scoreBar: 7, revised: false })).toBe('bar 7.0');
        expect(describeScoreNote({ score: 7.5 })).toBeNull();
        expect(describeScoreNote({ score: null, scoreBar: 7 })).toBeNull();
    });
});

describe('the figures above the list', () => {
    it('are two tiles in plain words', () => {
        expect(describeQuality(QUALITY)).toEqual({
            bar: {
                label: 'Quality bar now',
                value: '7.6 / 10',
                description: 'The average of the last 10 scored articles, never below 7.0 or above 8.5.',
            },
            average: {
                label: 'Average of the last 10 scored articles',
                value: '7.6 / 10',
                description: 'Up 0.2 with the latest article.',
            },
        });
    });

    it('speak of one article in the singular, and of the first as setting the average', () => {
        const one = describeQuality({ ...QUALITY, bar: 7.8, average: 7.8, count: 1, previousAverage: null });
        expect(one.bar.description).toBe('The average of the one scored article so far, never below 7.0 or above 8.5.');
        expect(one.average.label).toBe('Average of the one scored article so far');
        expect(one.average.description).toBe('The first scored article set it.');
    });

    it('show nothing without figures, and never a word of the machinery', () => {
        expect(describeQuality(null)).toBeNull();
        expect(describeQuality(undefined)).toBeNull();
        expect(describeQuality({})).toBeNull();
        const cases = [
            QUALITY,
            { ...QUALITY, count: 0, average: null, previousAverage: null, bar: 7 },
            { ...QUALITY, average: 6, previousAverage: 6.1, bar: 7 },
            { ...QUALITY, average: 9, previousAverage: 8.8, bar: 8.5 },
        ];
        for (const quality of cases) {
            const tiles = describeQuality(quality);
            for (const tile of [tiles.bar, tiles.average]) {
                for (const words of Object.values(tile)) expect(words).not.toMatch(FORBIDDEN);
            }
        }
    });
});

describe('the standing notes', () => {
    it('say how many, of how many at most, or that there are none yet', () => {
        expect(describeLessons({ lessons: ['a', 'b', 'c'], maxLessons: 20 })).toBe('3 of at most 20, given to the author with every article');
        expect(describeLessons({ lessons: ['a'] })).toBe('1, given to the author with every article');
        expect(describeLessons({ lessons: [] })).toBe('None yet. Each review adds up to three.');
        expect(describeLessons(null)).toBe('None yet. Each review adds up to three.');
    });
});
