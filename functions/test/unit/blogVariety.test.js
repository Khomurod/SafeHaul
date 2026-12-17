/**
 * Variety and the one structure, as pure functions: the headline pattern a
 * new article may not repeat, its key points and fleet section
 * (`blog/pipeline/standards.js`), the format rotation (`formats.js`), which
 * capability an article about SafeHaul explains (`featureChoice.js`), and
 * excerpts and meta descriptions cut whole (`sanitize.clipToSentence`,
 * `validation.js`). No Firestore, no AI: `blogPipeline.variety.test.js` runs
 * them through the pipeline.
 */

const {
    TITLE_PATTERN_WINDOW, titlePatternRepeat, keyPointsProblem, fleetSectionProblem, houseRuleProblems,
} = require('../../blog/pipeline/standards');
const { FORMATS, FORMAT_IDS, chooseFormat, formatFits } = require('../../blog/pipeline/formats');
const {
    ANGLES, FEATURE_REPEAT_DAYS, capabilityTopic, chooseFeature,
} = require('../../blog/pipeline/featureChoice');
const { clipToSentence, sentenceCount } = require('../../blog/pipeline/sanitize');
const { cleanKeyPoints, validateDraft } = require('../../blog/pipeline/validation');
const { availableFeatures } = require('../../ai/knowledge/safehaulCapabilities');
const { draftArticle } = require('./blogPipeline.support');

/** The three headlines the owner saw, newest first. */
const FORMULA = [
    'CDL Photo Auto-fill: Capabilities and Limits',
    'Electronic Signatures: What It Does and Its Limits',
    'Driver Applicant Tracking: What It Does and Where It Stops',
];

describe('a headline that repeats a recent pattern', () => {
    it('is the same words after a colon, ignoring case and stop words', () => {
        expect(titlePatternRepeat('Document Storage: WHAT it does and where it stops!', FORMULA)).toEqual({
            title: FORMULA[2], why: 'the same words after the colon',
        });
        expect(titlePatternRepeat('Offline Applications: The Capabilities and the Limits', FORMULA)).toEqual({
            title: FORMULA[0], why: 'the same words after the colon',
        });
    });

    it('is the same first three or last three words, ignoring case and stop words', () => {
        const recent = ['FMCSA Proposes New Hours-of-Service Rule for Short-Haul Drivers', 'Why Recruiters Lose Drivers in the First Ninety Days'];
        expect(titlePatternRepeat('FMCSA proposes the hours change carriers asked for', recent))
            .toEqual({ title: recent[0], why: 'the same first three words' });
        expect(titlePatternRepeat('Five Habits That Keep Drivers Past the First Ninety Days', recent))
            .toEqual({ title: recent[1], why: 'the same last three words' });
    });

    it('lets a headline of its own through', () => {
        expect(titlePatternRepeat('How a Carrier Keeps Its DQ Files Ready for an Audit', FORMULA)).toBeNull();
        expect(titlePatternRepeat('Electronic Signatures Save a Week of Hiring Paperwork', FORMULA)).toBeNull();
        // Too few words to compare three, and nothing after a colon.
        expect(titlePatternRepeat('ELD Rules', ['ELD Rules Change'])).toBeNull();
        expect(titlePatternRepeat('A headline', [])).toBeNull();
    });

    it('looks at the last ten headlines only', () => {
        expect(TITLE_PATTERN_WINDOW).toBe(10);
        const older = [...Array.from({ length: 10 }, (_, index) => `Unrelated headline number ${index} about yards`), FORMULA[2]];
        expect(titlePatternRepeat('Document Storage: What It Does and Where It Stops', older)).toBeNull();
    });

    it('is a failed point with its own outcome, detail and remark', () => {
        const validated = validateDraft(draftArticle({ title: 'Document Storage: What It Does and Where It Stops' }));
        expect(houseRuleProblems(validated, { recentTitles: FORMULA })).toEqual([{
            rule: 'headline',
            outcome: 'skipped_not_original',
            detail: `the headline repeats the pattern of a recent one, "${FORMULA[2]}" (the same words after the colon)`,
            remark: `Write a headline in a pattern of your own: it shares the same words after the colon with the recent headline "${FORMULA[2]}".`,
        }]);
    });
});

describe('the one structure', () => {
    it('is three key points, each one short sentence, after cleaning', () => {
        expect(cleanKeyPoints(['- First point to keep', '2) Second point to keep.', '  third   point to keep!  ', 42, null, '', 'first point to keep.']))
            .toEqual(['First point to keep.', 'Second point to keep.', 'third point to keep!']);
        expect(keyPointsProblem(['One fact to keep.', 'Two facts to keep.', 'Three facts to keep.'])).toBeNull();
        expect(keyPointsProblem([])).toBe('no key points, exactly 3 needed');
        expect(keyPointsProblem(['One fact to keep.'])).toBe('1 key point, exactly 3 needed');
        expect(keyPointsProblem(['a b c.', 'd e f.', 'g h i.', 'j k l.'])).toBe('4 key points, exactly 3 needed');
        expect(keyPointsProblem(['Two words.', 'Three words here.', 'Four words right here.'])).toBe('a key point is not one short sentence');
        expect(keyPointsProblem(['word '.repeat(41).trim(), 'Three words here.', 'Four words right here.']))
            .toBe('a key point is not one short sentence');
    });

    it('is one sentence per key point, an abbreviation or an initial ending none', () => {
        const rest = ['Three words here.', 'Four words right here.'];
        expect(keyPointsProblem(['The rule takes effect in October. Carriers must update their records.', ...rest]))
            .toBe('a key point is not one short sentence');
        expect(keyPointsProblem(['Is your fleet ready? Most carriers are not yet.', ...rest]))
            .toBe('a key point is not one short sentence');
        expect(keyPointsProblem([
            'U.S. carriers must keep the records for three years.',
            'Docket No. 5 sets the comment deadline for Jan. 5 this year.',
            'Ask J. Smith at the agency before you file anything.',
        ])).toBeNull();
    });

    it('keeps a figure a key point starts with: only a bullet or a list number followed by a space is stripped', () => {
        expect(cleanKeyPoints([
            '3.5 million CDL holders must re-certify by June.',
            '10.5 hours is the new daily driving limit.',
            '1) First point to keep.',
            '- Second point to keep.',
            '2. Third point to keep.',
            '-5% fewer applicants than last year.',
        ])).toEqual([
            '3.5 million CDL holders must re-certify by June.',
            '10.5 hours is the new daily driving limit.',
            'First point to keep.',
            'Second point to keep.',
            'Third point to keep.',
            '-5% fewer applicants than last year.',
        ]);
    });

    it('is "What this means for your fleet" with a list of steps, in any case, under its own heading', () => {
        const heading = (text, level = 2) => ({ type: 'heading', level, text });
        const steps = { type: 'list', items: ['Check the records.', 'Brief the team.', 'Confirm the dates.'] };
        expect(fleetSectionProblem([heading('What This Means for Your Fleet:'), steps])).toBeNull();
        expect(fleetSectionProblem([heading('What it means for your fleet'), heading('Step one', 3), steps])).toBeNull();
        expect(fleetSectionProblem([heading('Background'), steps])).toBe('no "What this means for your fleet" section');
        expect(fleetSectionProblem([heading('What this means for your fleet'), { type: 'paragraph', text: 'Act now.' }]))
            .toBe('the "What this means for your fleet" section lists no concrete steps, three to five needed');
        expect(fleetSectionProblem([heading('What this means for your fleet'), { type: 'list', items: ['Only one.'] }]))
            .toBe('the "What this means for your fleet" section lists 1 concrete step, three to five needed');
    });

    it('is the last h2 of the body: an h3 inside it stays valid, an h2 after it fails, and so does an h3 fleet heading', () => {
        const heading = (text, level = 2) => ({ type: 'heading', level, text });
        const fleet = (level = 2) => heading('What this means for your fleet', level);
        const steps = { type: 'list', items: ['Check the records.', 'Brief the team.', 'Confirm the dates.'] };
        const notLast = 'the "What this means for your fleet" section is not the last h2 of the body';
        expect(fleetSectionProblem([heading('Background'), fleet(), heading('Step one', 3), steps])).toBeNull();
        expect(fleetSectionProblem([fleet(), steps, heading('What is still unclear'), { type: 'paragraph', text: 'The date.' }]))
            .toBe(notLast);
        expect(fleetSectionProblem([heading('Background'), fleet(3), steps])).toBe(notLast);
        expect(fleetSectionProblem([fleet(3), steps])).toBe(notLast);
    });

    it('lists three to five steps in that section, as the author is asked', () => {
        const fleet = { type: 'heading', level: 2, text: 'What this means for your fleet' };
        const list = (count) => ({ type: 'list', items: Array.from({ length: count }, (_, index) => `Take step ${index + 1} now.`) });
        expect(fleetSectionProblem([fleet, list(2)]))
            .toBe('the "What this means for your fleet" section lists 2 concrete steps, three to five needed');
        expect(fleetSectionProblem([fleet, list(3)])).toBeNull();
        expect(fleetSectionProblem([fleet, list(2), { type: 'paragraph', text: 'And then.' }, list(3)])).toBeNull();
        expect(fleetSectionProblem([fleet, list(5)])).toBeNull();
        expect(fleetSectionProblem([fleet, list(6)]))
            .toBe('the "What this means for your fleet" section lists 6 concrete steps, three to five needed');
    });

    it('names each broken rule, the headline first, with the outcome a revision still breaking it gets', () => {
        const validated = validateDraft(draftArticle({
            title: 'Document Storage: What It Does and Where It Stops',
            keyPoints: ['Only one point here.'],
            blocks: draftArticle().blocks.slice(0, 7),
        }));
        expect(houseRuleProblems(validated, { recentTitles: FORMULA }).map((problem) => [problem.rule, problem.outcome, problem.detail])).toEqual([
            ['headline', 'skipped_not_original', expect.stringMatching(/^the headline repeats the pattern of a recent one/)],
            ['key_points', 'skipped_validation', 'key points: 1 key point, exactly 3 needed'],
            ['fleet_section', 'skipped_validation', 'no "What this means for your fleet" section'],
        ]);
        expect(houseRuleProblems(validateDraft(draftArticle()), { recentTitles: FORMULA })).toEqual([]);
    });
});

describe('the format', () => {
    const LEAD_RULE = { documentType: 'Rule' };
    const LEAD_NOTICE = { documentType: 'Notice' };
    const posted = (theme, format) => ({ theme, format });

    it('is one of four, in a fixed rotation', () => {
        expect(FORMAT_IDS).toEqual(['analysis', 'checklist', 'guide', 'qa']);
        expect(FORMATS.map((format) => format.label)).toEqual(['News analysis', 'Checklist', 'Step-by-step guide', 'Questions and answers']);
        for (const format of FORMATS) expect(format.structure.length).toBeGreaterThan(80);
    });

    it('differs from the previous article of its theme, going round in order', () => {
        const next = (themeId, previous, lead = null) => chooseFormat({ themeId, recentPosts: [posted(themeId, previous)], lead }).format.id;
        expect(next('recruitment', 'analysis')).toBe('checklist');
        expect(next('recruitment', 'checklist')).toBe('guide');
        expect(next('recruitment', 'guide')).toBe('qa');
        expect(next('recruitment', 'qa')).toBe('analysis');
        expect(next('industry-news', 'checklist', LEAD_RULE)).toBe('guide');
    });

    it('looks only at its own theme\'s latest article, a deleted one included, and takes an older one as an analysis', () => {
        const recentPosts = [
            posted('recruitment', 'guide'),
            { theme: 'industry-news', format: 'qa', status: 'deleted' },
            posted('industry-news', 'checklist'),
        ];
        expect(chooseFormat({ themeId: 'industry-news', recentPosts, lead: LEAD_RULE })).toMatchObject({ format: { id: 'analysis' }, previous: 'qa' });
        // From before formats: no format stored, written as an analysis.
        expect(chooseFormat({ themeId: 'recruitment', recentPosts: [{ theme: 'recruitment' }] })).toMatchObject({
            format: { id: 'checklist' }, previous: 'analysis',
        });
        // None of the theme in the window: the rotation starts.
        expect(chooseFormat({ themeId: 'recruitment', recentPosts: [] })).toMatchObject({ format: { id: 'analysis' }, previous: null });
    });

    it('is never an analysis for an article about SafeHaul, which has no news to analyse', () => {
        expect(formatFits('analysis', { themeId: 'safehaul-education' })).toBe(false);
        expect(chooseFormat({ themeId: 'safehaul-education', recentPosts: [] }).format.id).toBe('checklist');
        expect(chooseFormat({ themeId: 'safehaul-education', recentPosts: [posted('safehaul-education', 'qa')] }).format.id).toBe('checklist');
    });

    it('keeps a Federal Register notice an analysis, even after an analysis, and rotates a rule or any other story', () => {
        expect(formatFits('checklist', { themeId: 'industry-news', lead: LEAD_NOTICE })).toBe(false);
        expect(formatFits('qa', { themeId: 'industry-news', lead: { documentType: 'Presidential Document' } })).toBe(false);
        const after = (previous, lead) => chooseFormat({ themeId: 'industry-news', recentPosts: [posted('industry-news', previous)], lead }).format.id;
        expect(after('analysis', LEAD_NOTICE)).toBe('analysis');
        expect(after('qa', LEAD_NOTICE)).toBe('analysis');
        expect(after('analysis', { documentType: 'Proposed Rule' })).toBe('checklist');
        // A trade-press or newsroom story carries no document type.
        expect(after('analysis', { sourceId: 'ttnews' })).toBe('checklist');
    });
});

describe('the capability an article about SafeHaul explains', () => {
    const features = availableFeatures();
    const ids = features.map((feature) => feature.id);
    const covered = (featureId, publicationDate) => ({ featureId, publicationDate });

    it('is one never covered first, in the package\'s order', () => {
        expect(chooseFeature({ features, coverage: [], publicationDate: '2026-12-04' })).toEqual({
            feature: features[0], timesCovered: 0, lastCovered: null,
        });
        expect(chooseFeature({ features, coverage: [covered(ids[0], '2026-11-27')], publicationDate: '2026-12-04' }).feature.id).toBe(ids[1]);
    });

    it('is the one covered least recently once every one has been, whatever the date', () => {
        // Newest first: every capability covered once, the third longest ago.
        const coverage = ids.map((id, index) => covered(id, `2026-0${index === 2 ? 1 : 9}-${String(28 - index).padStart(2, '0')}`))
            .sort((a, b) => (a.publicationDate < b.publicationDate ? 1 : -1));
        expect(chooseFeature({ features, coverage, publicationDate: '2026-12-04' })).toMatchObject({
            feature: { id: ids[2] }, timesCovered: 1, lastCovered: '2026-01-26',
        });
    });

    it('counts a capability\'s earlier articles, and its latest is what dates it', () => {
        const coverage = [covered(ids[0], '2026-08-07'), covered(ids[1], '2026-07-31'), covered(ids[0], '2026-05-01')];
        const others = features.slice(0, 2);
        expect(chooseFeature({ features: others, coverage, publicationDate: '2026-12-04' })).toMatchObject({
            feature: { id: ids[1] }, timesCovered: 1, lastCovered: '2026-07-31',
        });
    });

    it('is never one covered in the last 30 days: with none left, nothing, and why', () => {
        expect(FEATURE_REPEAT_DAYS).toBe(30);
        const two = features.slice(0, 2);
        const recent = [covered(ids[0], '2026-11-27'), covered(ids[1], '2026-11-06')];
        expect(chooseFeature({ features: two, coverage: recent, publicationDate: '2026-12-04' })).toEqual({
            feature: null, reason: 'every capability was covered in the last 30 days',
        });
        // Thirty days on, the older one is free again.
        expect(chooseFeature({ features: two, coverage: recent, publicationDate: '2026-12-06' }).feature.id).toBe(ids[1]);
    });

    it('ignores an article with no capability or one the package no longer lists', () => {
        const coverage = [covered('overview', '2026-11-27'), { publicationDate: '2026-11-20' }, covered('telegram-intake', '2026-11-13')];
        expect(chooseFeature({ features, coverage, publicationDate: '2026-12-04' }).feature.id).toBe(ids[0]);
    });

    it('is given as a subject and an angle, never a headline, and a different angle each time it comes round', () => {
        const feature = features[0];
        const topics = [0, 1, 2, 3, 4].map((times) => capabilityTopic(feature, times));
        expect(topics[0].title).toBe(`The SafeHaul capability "${feature.name}"`);
        expect(new Set(topics.slice(0, ANGLES.length).map((topic) => topic.angle)).size).toBe(ANGLES.length);
        expect(topics[4].angle).toBe(topics[0].angle);
        for (const topic of topics) {
            expect(topic.title).not.toMatch(/:|what it does|where it stops|limits/i);
            expect(topic.angle).toMatch(/state its limitations plainly\.$/);
        }
        expect(topics[0].angle).toContain('recruiters, hiring managers and safety teams');
    });
});

describe('an excerpt and a meta description', () => {
    const LONG = 'States may keep letting a third party give the skills test to school bus drivers. Carriers outside '
        + 'school transport should check what applies to them, and how the compliance changes ahead reach their own '
        + 'drivers, before the next renewal season begins in the spring and the deadlines start to bite for every fleet.';

    it('are kept whole when they fit', () => {
        expect(clipToSentence('One sentence that fits.', 320)).toBe('One sentence that fits.');
        expect(clipToSentence('  Spaces   collapse.\n', 320)).toBe('Spaces collapse.');
    });

    it('are cut after the last whole sentence that fits', () => {
        expect(clipToSentence(LONG, 200, { minChars: 60 }))
            .toBe('States may keep letting a third party give the skills test to school bus drivers.');
        expect(clipToSentence('He said "done." Then the yard went quiet for the whole of the night.', 30, { minChars: 5 }))
            .toBe('He said "done."');
    });

    it('do not take an abbreviation or an initial for the end of a sentence', () => {
        const meta = 'FMCSA proposes that U.S. carriers verify every drug and alcohol clearinghouse query before hiring, '
            + 'under Docket No. FMCSA-2026-0101, and keep the results on file for three years from the hire date.';
        const cut = clipToSentence(meta, 165, { minChars: 60 });
        expect(cut).not.toMatch(/(?:U\.S\.|No\.)$/);
        expect(cut.endsWith('…')).toBe(true);
        expect(meta.startsWith(cut.slice(0, -1))).toBe(true);
        expect(clipToSentence('Drivers in the U.S. face a new rule on Jan. 5 this year. The rest is long enough to cut off here.', 70, { minChars: 10 }))
            .toBe('Drivers in the U.S. face a new rule on Jan. 5 this year.');
        expect(clipToSentence('Ask J. Smith first, then file it. More words follow here to pass the limit.', 40, { minChars: 5 }))
            .toBe('Ask J. Smith first, then file it.');
    });

    it('take "No." for an abbreviation only before a number or a code, and a sentence-final "no." for an end', () => {
        const next = ' Carriers should still check their own state rules before renewal.';
        const said = 'Asked whether the rule reaches intrastate carriers, the agency said no.';
        expect(clipToSentence(`${said}${next}`, 90, { minChars: 20 })).toBe(said);
        expect(sentenceCount(`${said}${next}`)).toBe(2);
        expect(sentenceCount('The answer is No. Carriers file as before.')).toBe(2);
        const docket = 'Comments go to Docket No. FMCSA-2026-0101 by March.';
        expect(clipToSentence(`${docket}${next}`, 90, { minChars: 20 })).toBe(docket);
        expect(sentenceCount(docket)).toBe(1);
        expect(sentenceCount('The fee is set in Form No. 5 for this year.')).toBe(1);
    });

    it('are cut after a whole word, with an ellipsis, when no sentence that fits is long enough', () => {
        // The only sentence that fits in 70 is "Short.", under the 60 a summary needs.
        expect(clipToSentence(`Short. ${LONG}`, 70, { minChars: 60 }))
            .toBe('Short. States may keep letting a third party give the skills test to…');
        const noStop = LONG.replace(/\./g, ',');
        const words = clipToSentence(noStop, 165, { minChars: 60 });
        expect(words.endsWith('…')).toBe(true);
        expect(words.length).toBeLessThanOrEqual(165);
        // Never mid-word: what is left before the ellipsis is whole words of the original.
        expect(noStop.startsWith(words.slice(0, -1))).toBe(true);
        expect(noStop[words.length - 1]).toMatch(/[\s,]/);
    });

    it('are never cut mid-word by validation, as "compliance ch" and "the tool\'s li" were', () => {
        const meta = 'The tool keeps a driver qualification file in one place, shows which documents are missing and which '
            + 'expire soon, and states the tool\'s limits plainly for every carrier that reads it today.';
        const validated = validateDraft(draftArticle({ excerpt: `${LONG} ${LONG}`, metaDescription: meta }));
        // 627 characters: the two whole sentences that fit in 320 (313 of them).
        expect(validated.excerpt).toBe(LONG);
        // 189 characters, one sentence: cut after a word, with an ellipsis.
        expect(validated.metaDescription.length).toBeLessThanOrEqual(165);
        expect(validated.metaDescription).toMatch(/(?:[.!?]|\w…)$/);
        expect(meta.startsWith(validated.metaDescription.replace(/…$/, ''))).toBe(true);
        expect(meta[validated.metaDescription.length - 1]).toMatch(/[\s,]/);
        expect(validated.ok).toBe(true);
    });

    it('still refuse a summary too short to use', () => {
        expect(validateDraft(draftArticle({ excerpt: 'Too short.' })).problems).toContain('excerpt too short');
        expect(validateDraft(draftArticle({ metaDescription: 'Too short.' })).problems).toContain('meta description too short');
    });
});
