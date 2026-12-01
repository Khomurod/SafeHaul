/**
 * The AI jobs table (`ai/registry/jobs.js`): what an operator orders providers
 * for.
 *
 * Three things are pinned here. Every task type except `health_check` belongs
 * to exactly one job, so no AI request falls outside the per-job orders by
 * accident. What each task type needs is what its task module actually sends,
 * read off the task by calling the module with the router replaced, so a task
 * that starts asking for more cannot leave its job's needs behind. And which
 * providers can do each job, which decides what a job's own order may list.
 */

const fs = require('fs');
const path = require('path');

const mockRunAiTask = jest.fn();
jest.mock('../../ai/router/router', () => ({ runAiTask: (...args) => mockRunAiTask(...args) }));

const {
    JOBS, TASK_NEEDS, PHOTO_JOB_MAX_PAGES, getJob, jobForTaskType, missingJobCapabilities, canDoJob,
    readsLargestRequest, coversJob,
} = require('../../ai/registry/jobs');
const { TASK_TYPES } = require('../../ai/tasks/contract');
const { CAPABILITIES } = require('../../ai/registry/capabilities');
const { PROVIDERS, DEFAULT_FALLBACK_ORDER } = require('../../ai/registry/providers');
const { extractCdlFields } = require('../../ai/tasks/cdlExtraction');
const { extractReportSuggestions } = require('../../ai/tasks/reportExtraction');
const { extractApplicationDocuments } = require('../../ai/tasks/applicationDocumentExtraction');
const { extractMedicalCardFields } = require('../../ai/tasks/medicalCardExtraction');
const { analyzeDocumentPages } = require('../../ai/tasks/edocFieldPlacement');
const { generateArticle, verifyArticleClaims } = require('../../ai/tasks/articleGeneration');
const { chooseArticlePhoto, MAX_PHOTOS_PER_REQUEST } = require('../../ai/tasks/articleImageSelection');
const { writePhotoSearches } = require('../../ai/tasks/articleImageQueries');
const { chooseCoverFeature } = require('../../ai/tasks/articleCoverChoice');
const { reviewArticle } = require('../../ai/tasks/articleEditorReview');

const PAGE = 'data:image/jpeg;base64,AAAA';
const THEME = { name: 'Compliance', description: 'Rules.', editorialAngle: 'Plain.' };
const sorted = (list) => [...list].sort();

/**
 * Every task type a module sends, as its smallest request and, where it can
 * take more, a bigger one (several pages or documents).
 */
const SENDERS = [
    [TASK_TYPES.CDL_EXTRACTION,
        () => extractCdlFields({ imageDataUrl: PAGE }),
        () => extractCdlFields({ imageDataUrls: [PAGE, PAGE] })],
    [TASK_TYPES.PSP_REPORT_EXTRACTION,
        () => extractReportSuggestions({ kind: 'psp', imageDataUrls: [PAGE] }),
        () => extractReportSuggestions({ kind: 'psp', imageDataUrls: [PAGE, PAGE] })],
    [TASK_TYPES.MVR_EXTRACTION,
        () => extractReportSuggestions({ kind: 'mvr', imageDataUrls: [PAGE] }),
        () => extractReportSuggestions({ kind: 'mvr', imageDataUrls: [PAGE, PAGE] })],
    [TASK_TYPES.APPLICATION_DOCUMENT_EXTRACTION,
        () => extractApplicationDocuments({ documents: { cdl: 'DRIVER LICENSE TX 1234567' } }),
        () => extractApplicationDocuments({ documents: { cdl: 'DRIVER LICENSE', medical: 'MEDICAL EXAMINER' } })],
    [TASK_TYPES.MEDICAL_CARD_EXTRACTION,
        () => extractMedicalCardFields({ imageDataUrls: [PAGE] }),
        () => extractMedicalCardFields({ imageDataUrls: [PAGE, PAGE] })],
    [TASK_TYPES.EDOC_FIELD_PLACEMENT,
        () => analyzeDocumentPages({ pages: [{ pageNumber: 1, imageDataUrl: PAGE }] }),
        () => analyzeDocumentPages({
            pages: [{ pageNumber: 1, imageDataUrl: PAGE }, { pageNumber: 2, imageDataUrl: PAGE }],
        })],
    [TASK_TYPES.ARTICLE_GENERATION,
        () => generateArticle({ theme: THEME, topic: { title: 'A rule' }, sources: [], knowledge: null }),
        null],
    [TASK_TYPES.ARTICLE_FACT_CHECK,
        () => verifyArticleClaims({ articleText: 'A draft.', sources: [], knowledge: null }),
        null],
    [TASK_TYPES.ARTICLE_EDITOR_REVIEW,
        // The stand-in answer carries no scores, which the task refuses to
        // read; only the request it sent matters here.
        () => reviewArticle({ article: { title: 'A rule' }, theme: THEME, bar: 7 })
            .catch((error) => expect(error.message).toMatch(/no usefulness score/)),
        null],
    [TASK_TYPES.ARTICLE_IMAGE_SELECTION,
        () => chooseArticlePhoto({ article: { title: 'A rule' }, photos: [{ id: 'p1', dataUrl: PAGE }] }),
        () => chooseArticlePhoto({
            article: { title: 'A rule' },
            photos: [{ id: 'p1', dataUrl: PAGE }, { id: 'p2', dataUrl: PAGE }, { id: 'p3', dataUrl: PAGE }],
        })],
    [TASK_TYPES.ARTICLE_IMAGE_QUERIES,
        () => writePhotoSearches({ article: { title: 'A rule' } }),
        null],
    [TASK_TYPES.ARTICLE_COVER_CHOICE,
        () => chooseCoverFeature({ article: { title: 'A rule' }, features: [{ id: 'lead-intake', name: 'Leads', description: 'x' }] }),
        null],
];

async function taskSentBy(send) {
    mockRunAiTask.mockReset();
    mockRunAiTask.mockResolvedValue({ output: {}, providerId: 'gemini', model: 'test/model' });
    await send();
    expect(mockRunAiTask).toHaveBeenCalledTimes(1);
    return mockRunAiTask.mock.calls[0][0];
}

const NON_HEALTH_TASK_TYPES = Object.values(TASK_TYPES).filter((type) => type !== TASK_TYPES.HEALTH_CHECK);

describe('which job each task type belongs to', () => {
    it('puts every task type except the health check in exactly one job', () => {
        for (const taskType of NON_HEALTH_TASK_TYPES) {
            const owners = JOBS.filter((job) => job.taskTypes.includes(taskType));
            expect({ taskType, owners: owners.map((job) => job.id) })
                .toEqual({ taskType, owners: [jobForTaskType(taskType).id] });
        }
    });

    it('leaves the health check outside every job', () => {
        expect(JOBS.some((job) => job.taskTypes.includes(TASK_TYPES.HEALTH_CHECK))).toBe(false);
        expect(jobForTaskType(TASK_TYPES.HEALTH_CHECK)).toBeNull();
    });

    it('names only task types the platform knows', () => {
        const known = new Set(Object.values(TASK_TYPES));
        for (const job of JOBS) {
            for (const taskType of job.taskTypes) expect(known.has(taskType)).toBe(true);
        }
    });

    it('is the six jobs the owner approved, with these task types', () => {
        expect(JOBS.map((job) => [job.id, [...job.taskTypes]])).toEqual([
            ['licence_photo', ['cdl_extraction']],
            ['reports', ['psp_report_extraction', 'mvr_extraction']],
            ['company_documents', ['application_document_extraction', 'medical_card_extraction']],
            ['edoc_fields', ['edoc_field_placement']],
            // The editor scores each article in the blog's own job, after the fact-check.
            ['blog', ['article_generation', 'article_fact_check', 'article_editor_review', 'capability_claim_check', 'topic_selection']],
            // Its own job, so the blog's writing keeps its text-only services.
            // Replacing an older article's picture asks its two text questions here.
            ['article_photos', ['article_image_selection', 'article_image_queries', 'article_cover_choice']],
        ]);
        expect(getJob('article_photos')).toMatchObject({
            label: 'Choose article photos',
            description: 'Picking a photo that fits each News & Insights article.',
        });
    });

    it('gives every job a label and a description for the console', () => {
        for (const job of JOBS) {
            expect(job.label).toEqual(expect.any(String));
            expect(job.label.length).toBeGreaterThan(5);
            expect(job.description).toEqual(expect.any(String));
            expect(job.description.length).toBeGreaterThan(10);
        }
        expect(new Set(JOBS.map((job) => job.id)).size).toBe(JOBS.length);
    });

    it('is frozen, so nothing at run time can move a task type between jobs', () => {
        expect(Object.isFrozen(JOBS)).toBe(true);
        for (const job of JOBS) {
            expect(Object.isFrozen(job)).toBe(true);
            expect(Object.isFrozen(job.taskTypes)).toBe(true);
            expect(Object.isFrozen(job.capabilities)).toBe(true);
        }
        expect(Object.isFrozen(TASK_NEEDS)).toBe(true);
    });
});

describe('what each task type needs, as its module sends it', () => {
    it('declares needs for every task type but the health check, and no other', () => {
        expect(sorted(Object.keys(TASK_NEEDS))).toEqual(sorted(NON_HEALTH_TASK_TYPES));
    });

    it('has a sender below for every task type that needs anything', () => {
        const needing = Object.entries(TASK_NEEDS).filter(([, needs]) => needs.length > 0).map(([type]) => type);
        expect(sorted(SENDERS.map(([taskType]) => taskType))).toEqual(sorted(needing));
    });

    it.each(SENDERS)('%s asks for exactly its needs on its smallest request', async (taskType, smallest) => {
        const task = await taskSentBy(smallest);
        expect(task.taskType).toBe(taskType);
        expect(sorted(task.capabilities)).toEqual(sorted(TASK_NEEDS[taskType]));
    });

    it.each(SENDERS.filter(([, , bigger]) => bigger))(
        '%s adds nothing but multiple images to a bigger request',
        async (taskType, _smallest, bigger) => {
            const task = await taskSentBy(bigger);
            expect(task.taskType).toBe(taskType);
            const extra = task.capabilities.filter((capability) => !TASK_NEEDS[taskType].includes(capability));
            expect(task.capabilities).toEqual(expect.arrayContaining([...TASK_NEEDS[taskType]]));
            expect(extra.every((capability) => capability === CAPABILITIES.MULTI_IMAGE)).toBe(true);
        },
    );

    it('needs nothing only for task types that nothing in the functions sends', () => {
        // Scanned rather than trusted: a module that starts sending one of these
        // must give it its needs here, or its job could list a provider unable
        // to do it.
        const functionsRoot = path.join(__dirname, '..', '..');
        const declaring = new Set(['ai/tasks/contract.js', 'ai/registry/jobs.js'].map((file) => path.join(functionsRoot, file)));
        const sources = [];
        const walk = (dir) => {
            for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
                if (entry.name === 'node_modules' || entry.name === 'test' || entry.name.startsWith('.')) continue;
                const full = path.join(dir, entry.name);
                if (entry.isDirectory()) walk(full);
                else if (entry.name.endsWith('.js') && !declaring.has(full)) sources.push(fs.readFileSync(full, 'utf8'));
            }
        };
        walk(functionsRoot);
        expect(sources.length).toBeGreaterThan(100);

        const needless = Object.entries(TASK_NEEDS).filter(([, needs]) => needs.length === 0).map(([type]) => type);
        expect(needless.length).toBeGreaterThan(0);
        for (const taskType of needless) {
            const constant = Object.keys(TASK_TYPES).find((key) => TASK_TYPES[key] === taskType);
            const used = new RegExp(`TASK_TYPES\\.${constant}\\b|['"\`]${taskType}['"\`]`);
            expect({ taskType, sentBy: sources.filter((source) => used.test(source)).length })
                .toEqual({ taskType, sentBy: 0 });
        }
    });
});

describe("what a job needs", () => {
    it('is every capability its task types need, and nothing more', () => {
        for (const job of JOBS) {
            const union = new Set(job.taskTypes.flatMap((taskType) => TASK_NEEDS[taskType]));
            expect(sorted(job.capabilities)).toEqual(sorted(union));
        }
    });

    it('says photos for a job that reads any page, and text otherwise', () => {
        expect(Object.fromEntries(JOBS.map((job) => [job.id, job.needs]))).toEqual({
            licence_photo: 'photos',
            reports: 'photos',
            company_documents: 'photos',
            edoc_fields: 'photos',
            blog: 'text',
            article_photos: 'photos',
        });
        // The photo check looks at photos; the blog's writing does not. An older
        // article's searches and capability are written as text.
        expect(getJob('article_photos').capabilities)
            .toEqual([CAPABILITIES.VISION, CAPABILITIES.STRUCTURED_JSON, CAPABILITIES.TEXT]);
        expect(getJob('blog').capabilities).not.toContain(CAPABILITIES.VISION);
    });

    it('lets the same services do the photo job now that it writes text too', () => {
        // Every service that sees also writes text, so the text questions
        // neither add a service to the photo job nor take one away.
        const photoJob = getJob('article_photos');
        const seeing = PROVIDERS.filter((provider) => provider.capabilities.includes(CAPABILITIES.VISION)
            && provider.capabilities.includes(CAPABILITIES.STRUCTURED_JSON));
        expect(PROVIDERS.filter((provider) => canDoJob(provider, photoJob)).map((provider) => provider.id))
            .toEqual(seeing.map((provider) => provider.id));
    });
});

describe('which providers can do each job', () => {
    const capable = (job) => PROVIDERS.filter((provider) => canDoJob(provider, job)).map((provider) => provider.id);

    it('keeps text-only providers out of every photo job', () => {
        for (const job of JOBS.filter((entry) => entry.needs === 'photos')) {
            for (const textOnly of ['cloudflare', 'cerebras', 'sambanova']) {
                expect(capable(job)).not.toContain(textOnly);
            }
        }
    });

    it('keeps a provider without long context out of the blog, which it cannot serve today either', () => {
        // Article generation and the fact check both need long context, which
        // Cloudflare does not declare, so the router already skips it for them.
        expect(missingJobCapabilities(PROVIDERS.find((provider) => provider.id === 'cloudflare'), getJob('blog')))
            .toEqual([CAPABILITIES.LONG_CONTEXT]);
        expect(capable(getJob('blog'))).toEqual(DEFAULT_FALLBACK_ORDER.filter((id) => id !== 'cloudflare'));
    });

    it('leaves every job at least two providers, so an own order can fail over', () => {
        for (const job of JOBS) expect(capable(job).length).toBeGreaterThanOrEqual(2);
    });

    it('names what a provider lacks, in the job\'s order', () => {
        const cerebras = PROVIDERS.find((provider) => provider.id === 'cerebras');
        expect(missingJobCapabilities(cerebras, getJob('licence_photo'))).toEqual([CAPABILITIES.VISION]);
        expect(missingJobCapabilities(cerebras, getJob('blog'))).toEqual([]);
        expect(missingJobCapabilities({ id: 'bare' }, getJob('blog'))).toEqual([...getJob('blog').capabilities]);
    });
});

describe("a job's largest request", () => {
    // Read from the callers' source rather than by loading them: each is a
    // deployed function with its own SDK and Firestore wiring. A renamed
    // constant fails here, loudly, rather than drifting.
    const constantIn = (file, name) => {
        const source = fs.readFileSync(path.join(__dirname, '..', '..', file), 'utf8');
        const match = source.match(new RegExp(`const ${name} = (\\d+);`));
        expect({ file, name, found: Boolean(match) }).toEqual({ file, name, found: true });
        return Number(match[1]);
    };

    it('is the page limit every photo caller enforces', () => {
        // The licence and the medical card reach these jobs from the carrier's
        // reader too, which takes up to its own limit per document.
        const limits = [
            constantIn('companyApplications/aiExtract.js', 'MAX_PAGES_PER_DOCUMENT'),
            constantIn('applicationReportImport.js', 'MAX_PAGES'),
            constantIn('edocFieldPlacement.js', 'MAX_PAGES_PER_REQUEST'),
            // The article photo check sends its candidates three at a time.
            constantIn('ai/tasks/articleImageSelection.js', 'MAX_PHOTOS_PER_REQUEST'),
        ];
        expect(MAX_PHOTOS_PER_REQUEST).toBeLessThanOrEqual(PHOTO_JOB_MAX_PAGES);
        expect(Math.max(...limits)).toBe(PHOTO_JOB_MAX_PAGES);
        for (const job of JOBS.filter((entry) => entry.needs === 'photos' && entry.id !== 'article_photos')) {
            expect(job.maxPages).toBe(PHOTO_JOB_MAX_PAGES);
        }
        // The article photo job sends no more than its own requests carry, so
        // a service that reads three photos serves it.
        expect(getJob('article_photos').maxPages).toBe(MAX_PHOTOS_PER_REQUEST);
        expect(getJob('blog').maxPages).toBe(0);
    });

    it('is read by providers that take several images and as many as it holds', () => {
        const reads = (id, jobId) => readsLargestRequest(PROVIDERS.find((provider) => provider.id === id), getJob(jobId));
        // Groq takes three images at once, Hugging Face one.
        expect(reads('groq', 'edoc_fields')).toBe(false);
        // The article photo check sends three at most, which Groq reads.
        expect(reads('groq', 'article_photos')).toBe(true);
        expect(reads('huggingface', 'reports')).toBe(false);
        for (const id of ['gemini', 'mistral', 'openrouter']) expect(reads(id, 'licence_photo')).toBe(true);
        // A job that reads no pages asks nothing of the kind.
        expect(reads('cerebras', 'blog')).toBe(true);
    });

    it('leaves every photo job at least two providers that read it, so a list can fail over', () => {
        for (const job of JOBS) {
            const full = PROVIDERS.filter((provider) => canDoJob(provider, job) && readsLargestRequest(provider, job));
            expect({ job: job.id, count: full.length >= 2 }).toEqual({ job: job.id, count: true });
        }
    });

    it('is covered by a list holding one provider that does the whole job', () => {
        const rows = (...providerIds) => providerIds.map((id) => PROVIDERS.find((provider) => provider.id === id));
        expect(coversJob(rows('groq', 'huggingface'), getJob('edoc_fields'))).toBe(false);
        expect(coversJob(rows('groq', 'gemini'), getJob('edoc_fields'))).toBe(true);
        expect(coversJob(rows('cerebras'), getJob('licence_photo'))).toBe(false);
        expect(coversJob(rows('cerebras'), getJob('blog'))).toBe(true);
        expect(coversJob([], getJob('blog'))).toBe(false);
    });
});

describe('looking a job up', () => {
    it('finds a job by its id, and nothing else', () => {
        expect(getJob('licence_photo')).toBe(JOBS[0]);
        for (const unknown of ['', 'licence', 'LICENCE_PHOTO', '__proto__', 'constructor', 'toString', null, 5, {}, ['blog']]) {
            expect(getJob(unknown)).toBeNull();
        }
    });

    it('finds a task type\'s job, and nothing for an unknown one', () => {
        expect(jobForTaskType(TASK_TYPES.MVR_EXTRACTION).id).toBe('reports');
        for (const unknown of ['', 'cdl', '__proto__', null, undefined, 3]) {
            expect(jobForTaskType(unknown)).toBeNull();
        }
    });
});
