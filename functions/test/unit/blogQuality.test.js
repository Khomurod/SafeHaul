/**
 * The editor's bar, the screen's figures, the author's examples and the
 * standing notes (`blog/pipeline/quality.js`). Pure functions: no Firestore,
 * no AI.
 */

const {
    BAR_FLOOR, BAR_CAP, BAR_STEP, BAR_WINDOW, MAX_LESSONS, EXAMPLE_COUNT,
    qualityBar, loweredBar, qualityFigures, examplesFrom, lessonKey, mergeLessons,
} = require('../../blog/pipeline/quality');

/** Scored published articles, newest first, one per overall given. */
const scored = (...overalls) => overalls.map((overall, index) => ({
    id: `2026-11-${String(30 - index).padStart(2, '0')}_industry-news`,
    title: `Article scored ${overall}, number ${index + 1}`,
    contentBlocks: [
        { type: 'heading', level: 2, text: 'What changed' },
        { type: 'paragraph', text: `Opening sentence of article ${index + 1}. A second sentence follows.` },
    ],
    editorReview: { overall },
}));

describe('the bar', () => {
    it('is 7 while no published article has a score', () => {
        expect(BAR_FLOOR).toBe(7);
        expect(qualityBar([])).toBe(7);
        expect(qualityBar(undefined)).toBe(7);
    });

    it('is the average overall of the 10 latest scored articles, to one decimal', () => {
        expect(BAR_WINDOW).toBe(10);
        expect(qualityBar(scored(8, 7.5))).toBe(7.8);
        expect(qualityBar(scored(7.1, 7.2, 7.3))).toBe(7.2);
        // The eleventh and older do not count.
        expect(qualityBar(scored(8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 1, 1))).toBe(8);
    });

    it('never falls below 7', () => {
        expect(qualityBar(scored(6.2, 6.8, 5))).toBe(7);
    });

    it('never rises above 8.5, or the blog could stop for good', () => {
        expect(BAR_CAP).toBe(8.5);
        expect(qualityBar(scored(9.5, 9, 9.2))).toBe(8.5);
        expect(qualityBar(scored(8.5))).toBe(8.5);
    });

    it('counts only articles with a score', () => {
        const mixed = [...scored(8), { title: 'Older', editorReview: {} }, { title: 'Oldest' }, ...scored(7)];
        expect(qualityBar(mixed)).toBe(7.5);
    });
});

describe('the bar while no article publishes', () => {
    it('comes down 0.25 for each day the editor closed since the newest article', () => {
        expect(BAR_STEP).toBe(0.25);
        expect(loweredBar(8.3, 0)).toEqual({ bar: 8.3, reduction: 0, closedDays: 0 });
        expect(loweredBar(8.3, 1)).toEqual({ bar: 8.05, reduction: 0.25, closedDays: 1 });
        expect(loweredBar(8.3, 2)).toEqual({ bar: 7.8, reduction: 0.5, closedDays: 2 });
        expect(loweredBar(8.5, 3)).toEqual({ bar: 7.75, reduction: 0.75, closedDays: 3 });
        // In hundredths: no 7.799999 from floating point.
        expect(loweredBar(7.7, 1).bar).toBe(7.45);
    });

    it('never comes below 7, and the cap stays', () => {
        expect(loweredBar(7.2, 2)).toEqual({ bar: 7, reduction: 0.2, closedDays: 2 });
        expect(loweredBar(8.5, 6)).toEqual({ bar: 7, reduction: 1.5, closedDays: 6 });
        expect(loweredBar(8.5, 20)).toEqual({ bar: 7, reduction: 1.5, closedDays: 20 });
        expect(loweredBar(7, 3)).toEqual({ bar: 7, reduction: 0, closedDays: 3 });
        expect(loweredBar(9, 0).bar).toBe(8.5);
    });

    it('treats a missing or nonsense count as no days', () => {
        for (const days of [undefined, null, -1, 1.5, '2', Number.NaN]) {
            expect(loweredBar(8, days)).toEqual({ bar: 8, reduction: 0, closedDays: 0 });
        }
    });
});

describe('the figures the screen shows', () => {
    it('gives the bar, its floor and cap, the average of the window and how the latest article moved it', () => {
        // Newest first: the latest scored 9; the ten before it averaged 7.5.
        const list = scored(9, 8, 7, 8, 7, 8, 7, 8, 7, 8, 7);
        expect(qualityFigures(list)).toEqual({
            bar: 7.7,
            baseBar: 7.7,
            barReduction: 0,
            closedDays: 0,
            floor: 7,
            cap: 8.5,
            window: 10,
            average: 7.7,
            count: 10,
            previousAverage: 7.5,
        });
    });

    it('gives the bar a new article must reach, the bar the average sets, and the step down between them', () => {
        const list = scored(9, 8, 7, 8, 7, 8, 7, 8, 7, 8, 7);
        expect(qualityFigures(list, { closedDays: 2 })).toMatchObject({
            bar: 7.2, baseBar: 7.7, barReduction: 0.5, closedDays: 2, average: 7.7,
        });
    });

    it('says nothing of an average before any article is scored', () => {
        expect(qualityFigures([])).toEqual({
            bar: 7, baseBar: 7, barReduction: 0, closedDays: 0, floor: 7, cap: 8.5, window: 10, average: null, count: 0, previousAverage: null,
        });
        expect(qualityFigures(scored(8))).toMatchObject({ bar: 8, average: 8, count: 1, previousAverage: null });
    });
});

describe('the examples the author is shown', () => {
    it('are the two best-scored recent articles, the newer on a tie, by title and first sentence only', () => {
        const list = scored(7.2, 8.4, 7.9, 8.4, 6.5);
        expect(EXAMPLE_COUNT).toBe(2);
        expect(examplesFrom(list)).toEqual([
            { title: 'Article scored 8.4, number 2', opening: 'Opening sentence of article 2.' },
            { title: 'Article scored 8.4, number 4', opening: 'Opening sentence of article 4.' },
        ]);
    });

    it('come only from the latest ten, and are as many as there are', () => {
        const list = scored(7, 7, 7, 7, 7, 7, 7, 7, 7, 7.5, 9.9);
        expect(examplesFrom(list).map((example) => example.title)[0]).toBe('Article scored 7.5, number 10');
        expect(examplesFrom(scored(8))).toHaveLength(1);
        expect(examplesFrom([])).toEqual([]);
    });
});

describe('the standing notes', () => {
    const AT = '2026-12-01T13:00:00.000Z';
    const LATER = '2026-12-02T13:00:00.000Z';

    it('reads two wordings of one lesson as one', () => {
        expect(lessonKey("Don't open with a definition.")).toBe(lessonKey('do not open with a definition'));
        expect(lessonKey('Don’t open with a definition!')).toBe('do not open with a definition');
        expect(lessonKey("Can't is cannot")).toBe('cannot is cannot');
        expect(lessonKey('Cite the rule number.')).not.toBe(lessonKey('Cite the rule.'));
    });

    it('puts a review\'s lessons first, in its order', () => {
        const merged = mergeLessons([], ['Cite the rule number.', 'Lead with the deadline.'], AT);
        expect(merged).toEqual([
            { text: 'Cite the rule number.', addedAt: AT, lastSeenAt: AT, times: 1 },
            { text: 'Lead with the deadline.', addedAt: AT, lastSeenAt: AT, times: 1 },
        ]);
    });

    it('merges a duplicate into one, in its newest wording, moved to the front and counted', () => {
        const first = mergeLessons([], ['Cite the rule number.', "Don't open with a definition."], AT);
        const merged = mergeLessons(first, ['do not open with a definition', 'Name the agency.'], LATER);

        expect(merged).toEqual([
            { text: 'do not open with a definition', addedAt: AT, lastSeenAt: LATER, times: 2 },
            { text: 'Name the agency.', addedAt: LATER, lastSeenAt: LATER, times: 1 },
            { text: 'Cite the rule number.', addedAt: AT, lastSeenAt: AT, times: 1 },
        ]);
    });

    it('takes a lesson once even when a review repeats it', () => {
        const merged = mergeLessons([], ['Cite the rule number.', 'cite the rule number'], AT);
        expect(merged).toEqual([{ text: 'Cite the rule number.', addedAt: AT, lastSeenAt: AT, times: 1 }]);
    });

    it('keeps at most 20, dropping the oldest', () => {
        expect(MAX_LESSONS).toBe(20);
        let notes = [];
        for (let index = 1; index <= 20; index += 1) notes = mergeLessons(notes, [`Rule number ${index}.`], AT);
        expect(notes).toHaveLength(20);

        notes = mergeLessons(notes, ['A new rule.', 'Another new rule.'], LATER);
        expect(notes).toHaveLength(20);
        expect(notes.slice(0, 2).map((note) => note.text)).toEqual(['A new rule.', 'Another new rule.']);
        expect(notes.map((note) => note.text)).not.toContain('Rule number 1.');
        expect(notes.map((note) => note.text)).not.toContain('Rule number 2.');
        expect(notes[notes.length - 1].text).toBe('Rule number 3.');
    });

    it('ignores empty lessons and stored entries it cannot read', () => {
        const merged = mergeLessons([{ text: '' }, null, { nope: true }, { text: 'Kept.', addedAt: AT, lastSeenAt: AT, times: 3 }], ['', '  ', '!!'], LATER);
        expect(merged).toEqual([{ text: 'Kept.', addedAt: AT, lastSeenAt: AT, times: 3 }]);
    });
});
