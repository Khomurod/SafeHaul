import { describe, expect, it } from 'vitest';

import {
    describeCannotDoWork,
    describeProviderState,
    describeTestRun,
    formatTestedAt,
    hasSavedKey,
    keyWord,
    orderServices,
    savedKeyFields,
    serviceAbilities,
} from './aiProviderPresentation';

const NOW = new Date(2026, 10, 30, 16, 0).getTime();
const LATER_TODAY = new Date(2026, 10, 30, 16, 52).getTime();
const TOMORROW = new Date(2026, 11, 1, 9, 5).getTime();

const KEY = Object.freeze({ name: 'apiKey', label: 'API key', configured: true });
const PHOTOS = [{ id: 'text' }, { id: 'structured_json' }, { id: 'long_context' }, { id: 'vision' }];
const LONG_TEXT = [{ id: 'text' }, { id: 'structured_json' }, { id: 'long_context' }];

const service = (id, displayName, over = {}) => ({
    id,
    displayName,
    configured: true,
    enabled: true,
    credentialAccess: 'ok',
    unreadableCredentials: [],
    missingCredentials: [],
    missingConfig: [],
    credentialFields: [KEY],
    configFields: [],
    cooldown: { active: false, until: null, reason: null },
    laneHealth: { text: 'unknown', vision: 'unknown' },
    laneFailures: { text: 0, vision: 0 },
    lastSuccessAt: null,
    capabilities: PHOTOS,
    ...over,
});
const noKey = (over = {}) => ({
    configured: false, missingCredentials: ['apiKey'], credentialFields: [{ ...KEY, configured: false }], ...over,
});

const PHOTO_JOB = {
    id: 'licence_photo', needs: 'photos', capabilities: ['vision', 'structured_json'],
    capableProviderIds: ['gemini', 'groq', 'openrouter'],
};
const TEXT_JOB = {
    id: 'blog', needs: 'text', capabilities: ['article_writing', 'structured_json', 'long_context', 'text'],
    capableProviderIds: ['gemini', 'groq', 'cerebras', 'openrouter'],
};
const JOBS = [PHOTO_JOB, TEXT_JOB];

describe('a service\'s key', () => {
    it('counts a key that is saved, readable or not, and nothing else', () => {
        expect(hasSavedKey(service('groq', 'Groq'))).toBe(true);
        expect(hasSavedKey(service('cerebras', 'Cerebras', noKey()))).toBe(false);
        // The server lists a key it cannot read as not configured, by name.
        const unreadable = service('openrouter', 'OpenRouter', {
            configured: false, credentialAccess: 'unreadable', unreadableCredentials: ['apiKey'],
            credentialFields: [{ ...KEY, configured: false }],
        });
        expect(hasSavedKey(unreadable)).toBe(true);
        expect(savedKeyFields(unreadable).map((field) => field.name)).toEqual(['apiKey']);
    });

    it('is called "key", unless a service has several', () => {
        expect(keyWord(service('groq', 'Groq'), KEY)).toBe('key');
        const two = service('x', 'X', { credentialFields: [KEY, { name: 'apiToken', label: 'API token', configured: false }] });
        expect(keyWord(two, two.credentialFields[1])).toBe('API token');
    });
});

describe('what a service can do', () => {
    it('reads the chips from the jobs each service can do', () => {
        expect(serviceAbilities(service('groq', 'Groq'), JOBS)).toEqual({ photos: true, text: true });
        expect(serviceAbilities(service('cerebras', 'Cerebras', { capabilities: LONG_TEXT }), JOBS))
            .toEqual({ photos: false, text: true });
        expect(serviceAbilities(service('cloudflare', 'Cloudflare'), JOBS)).toEqual({ photos: false, text: false });
    });

    it('falls back on what a service declares when the jobs are not known', () => {
        expect(serviceAbilities(service('cerebras', 'Cerebras', { capabilities: LONG_TEXT }), []))
            .toEqual({ photos: false, text: true });
    });

    it('says, in one line, why a service can do none of the jobs', () => {
        const cloudflare = service('cloudflare', 'Cloudflare Workers AI', {
            capabilities: [{ id: 'text' }, { id: 'structured_json' }, { id: 'article_writing' }],
        });
        expect(describeCannotDoWork(cloudflare, JOBS)).toBe("It can't read photos or long texts.");
        expect(describeCannotDoWork(service('groq', 'Groq'), JOBS)).toBeNull();
        // Without the jobs nothing can be said, so nothing is.
        expect(describeCannotDoWork(cloudflare, [])).toBeNull();
    });
});

describe('a service\'s status', () => {
    const state = (provider, options = {}) => describeProviderState(provider, { jobs: JOBS, now: NOW, ...options });

    it.each([
        ['testing', service('groq', 'Groq'), { testing: true }, 'info', 'Testing…'],
        ['unreadable', service('openrouter', 'OpenRouter', { configured: false, credentialAccess: 'unreadable' }), {}, 'danger', "Key can't be read"],
        ['not_set_up', service('gemini', 'Google Gemini', noKey()), {}, 'neutral', 'Not set up'],
        ['off', service('groq', 'Groq', { enabled: false }), {}, 'neutral', 'Off'],
        ['resting', service('gemini', 'Google Gemini', { cooldown: { active: true, until: LATER_TODAY, reason: 'quota' } }), {}, 'warning', 'Resting until 4:52 PM'],
        ['working', service('groq', 'Groq'), {}, 'success', 'Working'],
        ['cannot', service('cloudflare', 'Cloudflare Workers AI'), {}, 'neutral', "Can't do SafeHaul's work"],
    ])('says %s in its own words', (key, provider, options, tone, label) => {
        expect(state(provider, options)).toMatchObject({ key, tone, label });
    });

    it('names a resting service\'s day when it rests past today, and why it rests', () => {
        const quota = state(service('gemini', 'Google Gemini', { cooldown: { active: true, until: TOMORROW, reason: 'quota' } }));
        expect(quota.label).toBe('Resting until Dec 1, 9:05 AM');
        expect(quota.detail).toBe('It reached its usage limit. Jobs skip it until then.');
        const failures = state(service('groq', 'Groq', { cooldown: { active: true, until: LATER_TODAY, reason: 'failures' } }));
        expect(failures.detail).toBe('It failed several times in a row. Jobs skip it until then.');
    });

    it('sends a key that cannot be read to the access check, not to a new key', () => {
        const unreadable = state(service('openrouter', 'OpenRouter', { configured: false, credentialAccess: 'unreadable' }));
        expect(unreadable.detail).toMatch(/Its key is saved, but SafeHaul can't read it here\. Run Check key access on the More tab\./);
        expect(unreadable.detail).not.toMatch(/Add a key/);
        expect(unreadable.alert).toBe(true);
    });

    it('says what a service without a key, or without a setting, needs', () => {
        expect(state(service('gemini', 'Google Gemini', noKey())).detail).toBe('Add a key to use it.');
        // Text-only, so it can do the blog and the line is about its key.
        const settings = [{ name: 'accountId', label: 'Account ID' }];
        const both = service('cerebras', 'Cerebras', noKey({ capabilities: LONG_TEXT, missingConfig: ['accountId'], configFields: settings }));
        expect(state(both).detail).toBe('Add a key and its Account ID to use it.');
        const setting = service('cerebras', 'Cerebras', {
            capabilities: LONG_TEXT, configured: false, missingConfig: ['accountId'], configFields: settings,
        });
        expect(state(setting).detail).toBe('Add its Account ID in Settings to use it.');
    });

    it('says when a working service last answered, or that it has not yet', () => {
        expect(state(service('groq', 'Groq', { lastSuccessAt: new Date(2026, 10, 30, 15, 40).toISOString() })).detail)
            .toBe('Last answered 3:40 PM.');
        expect(state(service('groq', 'Groq')).detail).toBe('Not used yet.');
        expect(state(service('groq', 'Groq', { enabled: false })).detail).toBe('Turned off. Jobs skip it.');
    });

    it('says a kind of work is failing while the other works, which one badge cannot', () => {
        const photos = state(service('groq', 'Groq', {
            laneHealth: { text: 'healthy', vision: 'degraded' }, laneFailures: { text: 0, vision: 3 },
        }));
        expect(photos).toMatchObject({ label: 'Working', detail: 'Photos failed the last 3 tries. Text works.', alert: true });
        const text = state(service('groq', 'Groq', {
            laneHealth: { text: 'degraded', vision: 'unknown' }, laneFailures: { text: 1, vision: 0 },
        }));
        expect(text.detail).toBe('Text failed the last try.');
        const both = state(service('groq', 'Groq', { laneHealth: { text: 'degraded', vision: 'degraded' } }));
        expect(both.detail).toBe('Photos and text both failed their last tries.');
    });

    it('puts a test under way and a service that can do no job before everything else', () => {
        const restingCloudflare = service('cloudflare', 'Cloudflare Workers AI', {
            cooldown: { active: true, until: LATER_TODAY, reason: 'quota' },
        });
        expect(state(restingCloudflare).key).toBe('cannot');
        expect(state(restingCloudflare, { testing: true }).key).toBe('testing');
    });
});

describe('the list\'s order', () => {
    it('lists services with a key first, then without, then those that can do no job, each in the default order', () => {
        const providers = [
            service('cloudflare', 'Cloudflare Workers AI', noKey()),
            service('cerebras', 'Cerebras', noKey({ capabilities: LONG_TEXT })),
            service('groq', 'Groq'),
            service('openrouter', 'OpenRouter', { configured: false, credentialAccess: 'unreadable', credentialFields: [{ ...KEY, configured: false }], unreadableCredentials: ['apiKey'] }),
            service('gemini', 'Google Gemini'),
        ];
        const routing = { order: ['gemini', 'cloudflare', 'cerebras', 'openrouter', 'groq'], jobs: JOBS };
        expect(orderServices(providers, routing).map((provider) => provider.id))
            .toEqual(['gemini', 'openrouter', 'groq', 'cerebras', 'cloudflare']);
    });
});

describe('a test\'s result', () => {
    it('says each kind of work in plain words, leaving out what a service does not offer', () => {
        const run = describeTestRun([
            { id: 'text', label: 'Basic text', status: 'passed' },
            { id: 'structured_json', label: 'Structured JSON', status: 'failed', httpStatus: 400, vendorCode: 'invalid_request_error' },
            { id: 'vision_single', label: 'Single-image vision', status: 'skipped' },
        ]);
        expect(run.tone).toBe('danger');
        expect(run.lines).toEqual([
            expect.objectContaining({ name: 'short text', word: 'passed', detail: '' }),
            expect.objectContaining({ name: "SafeHaul's answer format", word: 'failed', detail: 'HTTP 400 · invalid_request_error' }),
        ]);
    });

    it('never calls a check the vendor throttled, or one there was no time for, a failure', () => {
        const run = describeTestRun([
            { id: 'text', status: 'passed' },
            { id: 'vision_multi', status: 'rate_limited' },
            { id: 'article_generation', status: 'not_run' },
            { id: 'vision_single', status: 'inconclusive' },
        ]);
        expect(run.tone).toBe('warning');
        expect(run.lines.map((line) => `${line.name} ${line.word}`)).toEqual([
            'short text passed',
            'several photos not checked, the service was busy',
            'writing an article not reached, the test ran out of time',
            'one photo not checked, no clear answer',
        ]);
    });

    it('is quiet when everything passed, and nothing when nothing ran', () => {
        expect(describeTestRun([{ id: 'text', status: 'passed' }]).tone).toBe('neutral');
        expect(describeTestRun([{ id: 'vision_single', status: 'skipped' }])).toBeNull();
        expect(describeTestRun(undefined)).toBeNull();
    });

    it('dates a stored test in the app\'s one style, and refuses a time that is not one', () => {
        expect(formatTestedAt('2026-03-07T12:00:00.000Z')).toMatch(/^Mar 7, 2026, \d{2}:\d{2} (AM|PM)$/);
        expect(formatTestedAt('not a date')).toBeNull();
        expect(formatTestedAt(null)).toBeNull();
    });
});
