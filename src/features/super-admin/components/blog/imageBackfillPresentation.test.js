/**
 * The words of Blog Posts → Pictures of older articles: counts in sentences a
 * person reads aloud, singular and plural right, the most common reason for
 * the illustration first, and no word of the machinery behind it.
 */
import { describe, expect, it } from 'vitest';

import {
    MAX_IDLE_ROUNDS,
    addRound,
    articles,
    describeCheck,
    describeIdleStop,
    describeOutcome,
    describeRefusals,
    describeRound,
    describeWait,
    emptyProgress,
    idleRound,
    illustrationReasons,
    listWords,
    onlyOpenverse,
    photoArticlesLeft,
    pictureCounts,
    replacedCount,
} from './imageBackfillPresentation';

const FORBIDDEN = /provider|vendor|credential|backfill|telemetry|undefined|null|NaN/i;

const round = (over = {}) => ({
    done: false,
    remaining: 3,
    replaced: { photos: 1, covers: 1, illustrations: 0 },
    illustrationReasons: { noPhotos: 0, noFit: 0 },
    libraries: { pexels: true, unsplash: true },
    limited: [],
    failed: [],
    stopped: 'batch',
    waitSeconds: 0,
    ...over,
});

describe('counts in sentences', () => {
    it('reads the check', () => {
        expect(describeCheck({ remaining: 0 })).toBe('Every article’s picture was chosen the new way.');
        expect(describeCheck(null)).toBe('Every article’s picture was chosen the new way.');
        expect(describeCheck({ remaining: 1 })).toBe('1 article still has a picture chosen the old way.');
        expect(describeCheck({ remaining: 42 })).toBe('42 articles still have a picture chosen the old way.');
    });

    it('names each kind of picture in the singular or the plural', () => {
        expect(pictureCounts({ photos: 1, covers: 2, illustrations: 0 }).map((entry) => entry.words))
            .toEqual(['1 new photo', '2 SafeHaul screens', '0 SafeHaul illustrations']);
        expect(replacedCount({ photos: 1, covers: 2, illustrations: 3 })).toBe(6);
        expect(replacedCount({})).toBe(0);
        expect(articles(1)).toBe('1 article');
        expect(listWords(['a', 'b', 'c'])).toBe('a, b and c');
        expect(listWords(['a'])).toBe('a');
    });

    it('puts the most common reason for the illustration first, and only those that happened', () => {
        expect(illustrationReasons({ noPhotos: 1, noFit: 3 }).map((entry) => [entry.key, entry.value]))
            .toEqual([['noFit', 3], ['noPhotos', 1]]);
        expect(illustrationReasons({ noPhotos: 0, noFit: 0 })).toEqual([]);
    });

    it('warns of Openverse alone only when neither key is set', () => {
        expect(onlyOpenverse({ pexels: false, unsplash: false })).toBe(true);
        expect(onlyOpenverse({ pexels: true, unsplash: false })).toBe(false);
        expect(onlyOpenverse(null)).toBe(false);
    });
});

describe('a run’s progress', () => {
    it('adds each round to the totals and keeps what the last round met', () => {
        let progress = emptyProgress(5);
        progress = addRound(progress, round({ limited: ['unsplash'] }));
        progress = addRound(progress, round({
            remaining: 1, replaced: { photos: 0, covers: 0, illustrations: 2 }, illustrationReasons: { noPhotos: 1, noFit: 1 },
        }));

        expect(progress).toMatchObject({
            startRemaining: 5,
            remaining: 1,
            rounds: 2,
            replaced: { photos: 1, covers: 1, illustrations: 2 },
            reasons: { noPhotos: 1, noFit: 1 },
            limited: [],
        });
    });

    it('counts the photo articles left apart from the SafeHaul ones, which need no photo', () => {
        // Four left, two of them SafeHaul articles: a round's `remaining`
        // counts both kinds, so it cannot say whether a photo is still needed.
        let progress = emptyProgress(4, 2);
        expect(photoArticlesLeft(progress)).toBe(2);
        progress = addRound(progress, round({ remaining: 2, replaced: { photos: 1, covers: 0, illustrations: 1 } }));
        expect(progress.remaining).toBe(2);
        expect(photoArticlesLeft(progress)).toBe(0);

        // SafeHaul articles alone: no photo to find from the start.
        expect(photoArticlesLeft(emptyProgress(3, 0))).toBe(0);
        expect(photoArticlesLeft(addRound(emptyProgress(3), round({ replaced: { photos: 0, covers: 3, illustrations: 0 } })))).toBe(0);
        expect(photoArticlesLeft(null)).toBe(0);
    });

    it('tells each round, and a round a failure left empty', () => {
        const progress = addRound(emptyProgress(5), round());
        expect(describeRound(progress, round())).toBe('Round 1: 2 more articles have new pictures. 3 to go.');
        const empty = round({ replaced: { photos: 0, covers: 0, illustrations: 0 }, stopped: 'ai' });
        expect(describeRound(progress, empty)).toBe('Round 1: no article could be done. 3 to go.');
        expect(idleRound(empty)).toBe(true);
        // Waiting for the hourly limit is not a failure; anything else that changes nothing is.
        expect(idleRound({ ...empty, stopped: 'hourly-limit' })).toBe(false);
        expect(idleRound({ ...empty, stopped: null })).toBe(true);
        expect(idleRound(round())).toBe(false);
        expect(describeIdleStop({ stopped: 'time' })).toBe(`Nothing could be replaced in the last ${MAX_IDLE_ROUNDS} rounds: no article could be changed. Try again later.`);
        expect(describeIdleStop(empty)).toBe(`Nothing could be replaced in the last ${MAX_IDLE_ROUNDS} rounds: the AI did not answer. Try again later.`);
    });

    it('says why it waits, in whole minutes', () => {
        expect(describeWait(600, 'hourly-limit'))
            .toBe('The photo libraries’ hourly limit is reached. The next round starts in about 10 minutes.');
        expect(describeWait(30, 'ai')).toBe('The AI did not answer. The next round starts in about 1 minute.');
        expect(describeWait(901, 'libraries')).toMatch(/refused or did not answer\. The next round starts in about 16 minutes\.$/);
    });

    it('names the libraries the last round went without', () => {
        expect(describeRefusals([], [])).toBeNull();
        expect(describeRefusals(['unsplash'], [])).toBe('Unsplash refused more searches for now. The last round went on without it.');
        expect(describeRefusals(['pexels', 'unsplash'], ['openverse']))
            .toBe('Pexels and Unsplash refused more searches for now; Openverse did not answer. The last round went on without them.');
    });
});

describe('the summary', () => {
    const progress = { ...emptyProgress(4), remaining: 1, replaced: { photos: 2, covers: 1, illustrations: 0 } };

    it('sums up a finished run', () => {
        expect(describeOutcome({ ...progress, remaining: 0 }, 'finished')).toEqual({
            tone: 'success',
            title: 'All pictures replaced',
            body: '3 articles have new pictures: 2 new photos and 1 SafeHaul screen.',
        });
    });

    it('says what is left after a stop or a failure, and how to go on', () => {
        expect(describeOutcome(progress, 'stopped')).toEqual({
            tone: 'info',
            title: 'Stopped',
            body: '3 articles have new pictures: 2 new photos and 1 SafeHaul screen. 1 article still has the old picture; press Replace pictures to go on.',
        });
        expect(describeOutcome(emptyProgress(2), 'failed')).toEqual({
            tone: 'danger',
            title: 'Stopped by a problem',
            body: 'No article was changed. 2 articles still have the old picture; press Replace pictures to go on.',
        });
    });

    it('never names the machinery, or prints a missing value', () => {
        const sentences = [
            describeCheck({ remaining: 3 }),
            describeRound(addRound(emptyProgress(3), round()), round()),
            describeWait(120, 'libraries'),
            describeWait(120, 'something-new'),
            describeRefusals(['unsplash'], ['pexels']),
            describeIdleStop({ stopped: 'libraries' }),
            ...['finished', 'stopped', 'failed'].flatMap((outcome) => Object.values(describeOutcome(progress, outcome))),
            ...illustrationReasons({ noPhotos: 1, noFit: 1 }).map((entry) => entry.label),
        ];
        for (const sentence of sentences) expect(sentence).not.toMatch(FORBIDDEN);
    });
});
