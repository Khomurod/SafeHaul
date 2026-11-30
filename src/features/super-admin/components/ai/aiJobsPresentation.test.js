import { describe, expect, it } from 'vitest';

import {
    addOptionLabel,
    addableForJob,
    buildJobsView,
    checkOwnOrder,
    defaultChain,
    defaultOrderPayload,
    describeCannotDo,
    describeDefaultForJob,
    describeJobStatus,
    describeService,
    describeServiceForJob,
    formatRestingUntil,
    indexServices,
    jobChain,
    joinNames,
} from './aiJobsPresentation';

const NOW = new Date(2026, 10, 30, 16, 0).getTime();
const LATER_TODAY = new Date(2026, 10, 30, 16, 52).getTime();
const TOMORROW = new Date(2026, 11, 1, 9, 5).getTime();

const service = (id, displayName, over = {}) => ({
    id,
    displayName,
    configured: true,
    enabled: true,
    credentialAccess: 'ok',
    cooldown: { active: false, until: null, reason: null },
    capabilities: [{ id: 'text' }, { id: 'structured_json' }, { id: 'long_context' }, { id: 'vision' }],
    ...over,
});
const TEXT_ONLY = [{ id: 'text' }, { id: 'structured_json' }, { id: 'long_context' }];

const PROVIDERS = [
    service('gemini', 'Google Gemini', { cooldown: { active: true, until: LATER_TODAY, reason: 'quota' } }),
    service('groq', 'Groq'),
    service('cloudflare', 'Cloudflare Workers AI', { capabilities: [{ id: 'text' }, { id: 'structured_json' }] }),
    service('mistral', 'Mistral', { enabled: false }),
    service('cerebras', 'Cerebras', { configured: false, capabilities: TEXT_ONLY }),
    service('sambanova', 'SambaNova', { capabilities: TEXT_ONLY }),
    service('openrouter', 'OpenRouter', { configured: false, credentialAccess: 'unreadable' }),
];
const ORDER = PROVIDERS.map((row) => row.id);

const PHOTO_JOB = {
    id: 'licence_photo',
    label: "Read a driver's licence photo",
    needs: 'photos',
    capabilities: ['vision', 'structured_json'],
    maxPages: 5,
    capableProviderIds: ['gemini', 'groq', 'mistral', 'openrouter'],
    maxPagesProviderIds: ['gemini', 'mistral', 'openrouter'],
    ownOrder: null,
    effectiveOrder: ORDER,
};
const TEXT_JOB = {
    id: 'blog',
    label: 'Write daily blog articles',
    needs: 'text',
    capabilities: ['article_writing', 'structured_json', 'long_context', 'text'],
    maxPages: 0,
    capableProviderIds: ['gemini', 'groq', 'mistral', 'cerebras', 'sambanova', 'openrouter'],
    maxPagesProviderIds: ['gemini', 'groq', 'mistral', 'cerebras', 'sambanova', 'openrouter'],
    ownOrder: null,
    effectiveOrder: ORDER,
};

/** The router's verdict per service and lane, as `describeRouting` would give it. */
function lanesFor(providers, photoCapable) {
    const row = (provider, capable) => {
        let reason = null;
        if (!capable) reason = 'incapable';
        else if (provider.credentialAccess === 'unreadable') reason = 'credential_error';
        else if (!provider.configured) reason = 'unconfigured';
        else if (!provider.enabled) reason = 'disabled';
        else if (provider.cooldown.active) reason = 'cooldown';
        return { providerId: provider.id, eligible: reason === null, reason, model: reason ? null : 'm' };
    };
    return [
        { id: 'text', providers: providers.map((provider) => row(provider, true)) },
        { id: 'vision', providers: providers.map((provider) => row(provider, photoCapable.includes(provider.id))) },
    ];
}

const ROUTING = { order: ORDER, lanes: lanesFor(PROVIDERS, PHOTO_JOB.capableProviderIds), jobs: [PHOTO_JOB, TEXT_JOB] };
const INDEX = indexServices(PROVIDERS, ROUTING);

describe('words', () => {
    it('joins names as a sentence does', () => {
        expect(joinNames([])).toBe('');
        expect(joinNames(['Groq'])).toBe('Groq');
        expect(joinNames(['Groq', 'Mistral'])).toBe('Groq and Mistral');
        expect(joinNames(['A', 'B', 'C'], 'or')).toBe('A, B or C');
    });

    it('says when a service rests until, with the day only when it is not today', () => {
        expect(formatRestingUntil(LATER_TODAY, NOW)).toBe(
            new Date(LATER_TODAY).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }),
        );
        expect(formatRestingUntil(LATER_TODAY, NOW)).toMatch(/^4:52\s?PM$/);
        expect(formatRestingUntil(TOMORROW, NOW)).toMatch(/^Dec 1, 9:05\s?AM$/);
        expect(formatRestingUntil(null, NOW)).toBeNull();
        expect(formatRestingUntil('not a time', NOW)).toBeNull();
    });
});

describe('a service as a whole', () => {
    it('uses the owner\'s words, a key that cannot be read before one that is missing', () => {
        const byId = (id) => PROVIDERS.find((row) => row.id === id);
        expect(describeService(byId('groq'), NOW)).toMatchObject({ key: 'working', label: 'Working', tone: 'success', note: null });
        expect(describeService(byId('gemini'), NOW)).toMatchObject({ key: 'resting', tone: 'warning', note: 'Resting' });
        expect(describeService(byId('gemini'), NOW).label).toMatch(/^Resting until 4:52\s?PM$/);
        expect(describeService(byId('mistral'), NOW)).toMatchObject({ key: 'off', label: 'Off', tone: 'neutral' });
        expect(describeService(byId('cerebras'), NOW)).toMatchObject({ key: 'not_set_up', label: 'Not set up', tone: 'neutral' });
        expect(describeService(byId('openrouter'), NOW)).toMatchObject({ key: 'unreadable', label: "Key can't be read", tone: 'danger' });
    });

    it('says "Resting" alone when the time is unknown', () => {
        expect(describeService(service('x', 'X', { cooldown: { active: true, until: null } }), NOW).label).toBe('Resting');
    });
});

describe('a service for one job', () => {
    it('takes the router\'s verdict for the job\'s kind of work', () => {
        const groq = PROVIDERS.find((row) => row.id === 'groq');
        const verdict = (reason, eligible = false) => ({ providerId: 'groq', eligible, reason });
        expect(describeServiceForJob(PHOTO_JOB, groq, verdict(null, true), NOW)).toMatchObject({ key: 'working', ready: true });
        expect(describeServiceForJob(PHOTO_JOB, groq, verdict('cooldown'), NOW)).toMatchObject({ key: 'resting', ready: false });
        expect(describeServiceForJob(PHOTO_JOB, groq, verdict('disabled'), NOW).label).toBe('Off');
        expect(describeServiceForJob(PHOTO_JOB, groq, verdict('unconfigured'), NOW).label).toBe('Not set up');
        expect(describeServiceForJob(PHOTO_JOB, groq, verdict('credential_error'), NOW).label).toBe("Key can't be read");
        expect(describeServiceForJob(PHOTO_JOB, groq, verdict('no_model'), NOW).label).toBe('No model to use');
        expect(describeServiceForJob(PHOTO_JOB, groq, verdict('config_unavailable'), NOW).label).toBe("Settings can't be read");
        expect(describeServiceForJob(PHOTO_JOB, groq, verdict('incapable'), NOW).label).toBe("Can't do this job");
    });

    it('never lets a service the job cannot use answer it, whatever its lane says', () => {
        const sambanova = PROVIDERS.find((row) => row.id === 'sambanova');
        expect(describeServiceForJob(PHOTO_JOB, sambanova, { eligible: true }, NOW))
            .toMatchObject({ key: 'cannot', ready: false });
    });

    it('falls back to the service as a whole without a lane verdict', () => {
        const mistral = PROVIDERS.find((row) => row.id === 'mistral');
        expect(describeServiceForJob(PHOTO_JOB, mistral, undefined, NOW).label).toBe('Off');
    });
});

describe('the default order', () => {
    it('shows the services with a key, in order, each with what keeps it from answering', () => {
        expect(defaultChain(INDEX, NOW).map((entry) => [entry.name, entry.state.note])).toEqual([
            ['Google Gemini', 'Resting'],
            ['Groq', null],
            ['Cloudflare Workers AI', null],
            ['Mistral', 'Off'],
            ['SambaNova', null],
            ['OpenRouter', "Key can't be read"],
        ]);
    });

    it('saves what was reordered, then every other service where it is now', () => {
        const reordered = ['groq', 'gemini', 'cloudflare', 'mistral', 'sambanova', 'openrouter'];
        expect(defaultOrderPayload(reordered, INDEX)).toEqual([...reordered, 'cerebras']);
    });

    it('names every service in the order it saves, even one the server left out', () => {
        const index = indexServices(PROVIDERS, { order: ['groq', 'gemini'] });
        expect(index.order).toEqual(['groq', 'gemini', 'cloudflare', 'mistral', 'cerebras', 'sambanova', 'openrouter']);
    });
});

describe('a job', () => {
    it('on the default order shows the services that can do it and have a key', () => {
        expect(jobChain(PHOTO_JOB, INDEX, NOW).map((entry) => entry.id)).toEqual(['gemini', 'groq', 'mistral', 'openrouter']);
        expect(jobChain(TEXT_JOB, INDEX, NOW).map((entry) => entry.id))
            .toEqual(['gemini', 'groq', 'mistral', 'sambanova', 'openrouter']);
    });

    it('with its own order shows every service in it, a missing key included', () => {
        const job = { ...TEXT_JOB, ownOrder: ['cerebras', 'groq'], effectiveOrder: ['cerebras', 'groq'] };
        expect(jobChain(job, INDEX, NOW).map((entry) => [entry.id, entry.state.label])).toEqual([
            ['cerebras', 'Not set up'],
            ['groq', 'Working'],
        ]);
    });

    it('names the first service that can answer, past one that rests', () => {
        expect(describeJobStatus(jobChain(PHOTO_JOB, INDEX, NOW))).toEqual({
            kind: 'working', tone: 'success', label: 'Working', detail: 'Groq answers first.',
        });
    });

    it('waits when its only able services rest, and stops when none can answer', () => {
        const resting = jobChain({ ...PHOTO_JOB, ownOrder: ['gemini'] }, INDEX, NOW);
        const waiting = describeJobStatus(resting);
        expect(waiting).toMatchObject({ kind: 'waiting', tone: 'warning', label: 'No working service' });
        expect(waiting.detail).toMatch(/^Google Gemini is resting until 4:52\s?PM, and no other service in its order can answer\.$/);

        expect(describeJobStatus(jobChain({ ...PHOTO_JOB, ownOrder: ['mistral', 'openrouter'] }, INDEX, NOW)))
            .toMatchObject({ kind: 'stopped', tone: 'danger', label: 'No working service' });
        expect(describeJobStatus([]).detail).toBe('No service with a key can do this job. Add a key in Services.');
    });

    it('says which services cannot do it, and why, in plain words', () => {
        expect(describeCannotDo(PHOTO_JOB, PROVIDERS))
            .toBe("Cloudflare Workers AI, Cerebras and SambaNova can't read photos.");
        expect(describeCannotDo(TEXT_JOB, PROVIDERS)).toBe("Cloudflare Workers AI can't read long texts.");
        expect(describeCannotDo({ ...PHOTO_JOB, capableProviderIds: ORDER }, PROVIDERS)).toBe('');
    });

    it('offers to add only services that can do it, have a key and are not in the order', () => {
        const options = addableForJob(PHOTO_JOB, ['groq'], INDEX, NOW);
        expect(options.map((option) => option.id)).toEqual(['gemini', 'mistral', 'openrouter']);
        expect(options.map(addOptionLabel)).toEqual([
            expect.stringMatching(/^Google Gemini \(resting until 4:52\s?PM\)$/),
            'Mistral (off)',
            "OpenRouter (key can't be read)",
        ]);
    });

    it('describes what the default order would do for it', () => {
        expect(describeDefaultForJob(PHOTO_JOB, INDEX))
            .toBe('Tries Google Gemini, Groq, Mistral and OpenRouter, in that order.');
        expect(describeDefaultForJob({ ...PHOTO_JOB, capableProviderIds: ['groq'] }, INDEX)).toBe('Tries Groq.');
        expect(describeDefaultForJob({ ...PHOTO_JOB, capableProviderIds: [] }, INDEX))
            .toBe('No service in it has a key and can do this job.');
    });

    it('refuses an own order with nobody in it, or none that reads its largest request', () => {
        expect(checkOwnOrder(PHOTO_JOB, [], INDEX)).toBe('Add at least one service, or choose the default order.');
        expect(checkOwnOrder(PHOTO_JOB, ['groq'], INDEX)).toBe(
            'This job can send up to 5 pages at once, and none of these services reads that many.'
            + ' Add one that does: Google Gemini, Mistral or OpenRouter.',
        );
        expect(checkOwnOrder(PHOTO_JOB, ['groq', 'mistral'], INDEX)).toBeNull();
        expect(checkOwnOrder(TEXT_JOB, ['cerebras'], INDEX)).toBeNull();
    });
});

describe('the notice over the jobs', () => {
    it('says every job works, and names a resting or unreadable service its backups cover', () => {
        const { notice } = buildJobsView(PROVIDERS, ROUTING, NOW);
        expect(notice.tone).toBe('success');
        expect(notice.title).toBe('All 2 jobs are working.');
        expect(notice.lines).toHaveLength(1);
        expect(notice.lines[0]).toMatch(
            /^Google Gemini is resting until 4:52\s?PM and OpenRouter's key can't be read; backups cover them\.$/,
        );
    });

    it('names the jobs with no working service, in danger when nothing can answer one', () => {
        const routing = {
            ...ROUTING,
            jobs: [
                { ...PHOTO_JOB, ownOrder: ['mistral'], effectiveOrder: ['mistral'] },
                { ...TEXT_JOB, ownOrder: ['gemini'], effectiveOrder: ['gemini'] },
            ],
        };
        const { notice, jobs } = buildJobsView(PROVIDERS, routing, NOW);
        expect(jobs.map((job) => job.status.kind)).toEqual(['stopped', 'waiting']);
        expect(notice.tone).toBe('danger');
        expect(notice.title).toBe(
            "2 jobs have no working service: Read a driver's licence photo, Write daily blog articles.",
        );
        expect(notice.lines[0]).toBe('Add a key or change their order.');
        expect(notice.lines[1]).toMatch(/^Google Gemini is resting until 4:52\s?PM\.$/);
    });

    it('is a warning when the only job without a service is waiting for one that rests', () => {
        const routing = { ...ROUTING, jobs: [{ ...TEXT_JOB, ownOrder: ['gemini'], effectiveOrder: ['gemini'] }] };
        const { notice } = buildJobsView(PROVIDERS, routing, NOW);
        expect(notice.tone).toBe('warning');
        expect(notice.title).toBe('1 job has no working service: Write daily blog articles.');
        expect(notice.lines[0]).toBe('Add a key or change its order.');
    });

    it('is absent when the server sent no jobs', () => {
        expect(buildJobsView(PROVIDERS, { order: ORDER }, NOW)).toMatchObject({ jobs: [], notice: null });
    });
});
