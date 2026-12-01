/**
 * The words Blog Posts uses for the editor: scores out of 10 to one decimal,
 * a dash for an older article, the bar and the average in plain sentences, and
 * nothing of the machinery behind them.
 */
import { describe, expect, it } from 'vitest';

import {
    describeLessons, describeQuality, describeScoreNote, formatBar, formatScore,
} from './blogQualityPresentation';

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
        // A bar a step down made exact to the hundredth is said exactly.
        expect(describeScoreNote({ score: 8.1, scoreBar: 8.05, revised: false })).toBe('bar 8.05');
        expect(describeScoreNote({ score: 7.5 })).toBeNull();
        expect(describeScoreNote({ score: null, scoreBar: 7 })).toBeNull();
    });
});

describe('a bar', () => {
    it('is out of 10, to two decimals only when a step down needs them', () => {
        expect(formatBar(7.6)).toBe('7.6 / 10');
        expect(formatBar(7)).toBe('7.0 / 10');
        expect(formatBar(8.05)).toBe('8.05 / 10');
        expect(formatBar(7.75)).toBe('7.75 / 10');
        expect(formatBar(null)).toBe('—');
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

    it('say how far days without an article brought the bar down, and when the step-down ends', () => {
        const lowered = describeQuality({ ...QUALITY, bar: 7.8, baseBar: 8.3, barReduction: 0.5, closedDays: 2 });
        expect(lowered.bar).toEqual({
            label: 'Quality bar now',
            value: '7.8 / 10',
            description: 'Lowered by 0.5 after 2 days without an article. The step-down ends when an article publishes, and the bar is worked out again from the latest scores.',
        });
        expect(describeQuality({ ...QUALITY, bar: 8.25, baseBar: 8.5, barReduction: 0.25, closedDays: 1 }).bar).toMatchObject({
            value: '8.25 / 10',
            description: 'Lowered by 0.25 after 1 day without an article. The step-down ends when an article publishes, and the bar is worked out again from the latest scores.',
        });
        // At the floor it can come no lower: the usual words.
        expect(describeQuality({ ...QUALITY, bar: 7, baseBar: 7, barReduction: 0, closedDays: 3, average: 6.8 }).bar.description)
            .toBe('The average is below 7.0, so the bar stays at 7.0.');
        // A server from before the step down sends none of it.
        expect(describeQuality(QUALITY).bar.description).toBe('The average of the last 10 scored articles, never below 7.0 or above 8.5.');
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
            { ...QUALITY, bar: 7.8, baseBar: 8.3, barReduction: 0.5, closedDays: 2 },
            { ...QUALITY, bar: 7.8, baseBar: null, barReduction: 0.5, closedDays: null },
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
