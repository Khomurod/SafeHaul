import { describe, expect, it } from 'vitest';

import {
    describeKeyAccess,
    describeKeyAccessRun,
    describeModelNames,
    describeModelNamesRun,
    describeModelUse,
    describeReadFailure,
    missingModelNames,
} from './aiChecksPresentation';

const FORBIDDEN = /provider|vendor|credential|capabilit|telemetry/i;

const generation = (name, report) => ({ generation: name, ok: true, report });
const report = (over = {}) => ({
    runtime: { serviceAccount: 'proj@appspot.gserviceaccount.com', source: 'metadata' },
    providers: [],
    unreadableCount: 0,
    permissionDeniedCount: 0,
    summary: 'Every configured AI credential is readable by this runtime.',
    ...over,
});
const refusedSecret = (reason) => ({
    providerId: 'gemini',
    displayName: 'Google Gemini',
    secrets: [{ field: 'apiKey', label: 'API key', secretId: 'SAFEHAUL_AI_GEMINI_APIKEY', exists: null, readable: false, reason }],
});

describe('Check model names', () => {
    it('says each service\'s answer, and that one it could not ask is no pass', () => {
        const stale = { status: 'stale', pins: [{ model: 'a', present: false }, { model: 'b', present: false }, { model: 'c', present: true }] };
        expect(describeModelNames({ status: 'ok' })).toEqual({ tone: 'success', label: 'All names exist' });
        expect(describeModelNames(stale)).toEqual({ tone: 'danger', label: '2 names missing' });
        expect(describeModelNames({ status: 'stale', pins: [{ model: 'a', present: false }] }).label).toBe('1 name missing');
        expect(describeModelNames({ status: 'unreachable' })).toEqual({ tone: 'warning', label: "Couldn't be reached" });
        expect(describeModelNames({ status: 'unsupported' })).toEqual({ tone: 'neutral', label: 'No list to check' });
        expect(describeModelNames({ status: 'unconfigured' })).toEqual({ tone: 'neutral', label: 'Not set up' });
        expect(describeModelNames({ status: 'credential_error' })).toEqual({ tone: 'danger', label: "Key can't be read" });
        expect(describeModelNames({})).toEqual({ tone: 'neutral', label: 'Unknown' });
    });

    it('names each missing model with what it is used for', () => {
        expect(describeModelUse(['vision', 'multi_image'])).toBe('photos');
        expect(describeModelUse(['text', 'structured_json'])).toBe('text');
        expect(describeModelUse(['vision', 'structured_json'])).toBe('photos and text');
        expect(describeModelUse(undefined)).toBe('');
        expect(missingModelNames({
            pins: [
                { model: 'gemini-old', capabilities: ['vision', 'structured_json'], present: false },
                { model: 'gemini-new', capabilities: ['text'], present: true },
            ],
        })).toEqual([{ model: 'gemini-old', use: 'photos and text' }]);
    });

    it('sums the run up without calling a partial check an all-clear', () => {
        expect(describeModelNamesRun({ stalePins: 1 })).toEqual({ tone: 'danger', text: '1 model name no longer exists at its service.' });
        expect(describeModelNamesRun({ stalePins: 3 }).text).toBe('3 model names no longer exist at their services.');
        expect(describeModelNamesRun({ stalePins: 0, complete: false, checkedCount: 2, uncheckedCount: 7 })).toEqual({
            tone: 'info',
            text: '2 services answered; 7 services could not be checked. No name is missing among those that answered.',
        });
        expect(describeModelNamesRun({ stalePins: 0, complete: true, checkedCount: 9, uncheckedCount: 0 }))
            .toEqual({ tone: 'success', text: 'Every model name SafeHaul uses still exists.' });
    });
});

describe('Check key access', () => {
    it('says a generation reads every saved key, and the account it runs as', () => {
        expect(describeKeyAccess(generation('v1', report()))).toEqual({
            label: '1st generation',
            tone: 'success',
            badge: 'All keys readable',
            summary: 'Every saved key can be read.',
            account: 'proj@appspot.gserviceaccount.com',
            unreadable: [],
        });
    });

    it('names a refused key, the account refused and the grant to make', () => {
        const state = describeKeyAccess(generation('v2', report({
            runtime: { serviceAccount: 'proj-number-compute@developer.gserviceaccount.com' },
            providers: [refusedSecret('permission_denied')],
            unreadableCount: 1,
            permissionDeniedCount: 1,
        })));
        expect(state).toMatchObject({ label: '2nd generation', tone: 'danger', badge: "1 can't be read" });
        expect(state.summary).toBe("1 key can't be read: proj-number-compute@developer.gserviceaccount.com is not allowed to. "
            + 'Give that account the Secret Manager Secret Accessor role (roles/secretmanager.secretAccessor) on the secrets named below.');
        expect(state.unreadable).toEqual([{
            key: 'v2-SAFEHAUL_AI_GEMINI_APIKEY',
            name: 'Google Gemini',
            secretId: 'SAFEHAUL_AI_GEMINI_APIKEY',
            reason: 'not allowed (permission_denied)',
        }]);
    });

    it('says a key could not be read for another reason, with what Secret Manager answered', () => {
        const state = describeKeyAccess(generation('v1', report({
            providers: [refusedSecret('unavailable')],
            unreadableCount: 1,
        })));
        expect(state.summary).toBe("1 key can't be read right now. Each reason below is what Secret Manager answered.");
        expect(state.unreadable[0].reason).toBe('Secret Manager unavailable (unavailable)');
        expect(describeReadFailure('brand_new')).toBe('brand_new');
        expect(describeReadFailure(null)).toBe('reason unknown');
    });

    it('asks for a grant only for the keys refused for permission, and gives the others their reasons', () => {
        const state = describeKeyAccess(generation('v1', report({
            providers: [
                refusedSecret('permission_denied'),
                { ...refusedSecret('unavailable'), providerId: 'groq', displayName: 'Groq' },
            ],
            unreadableCount: 2,
            permissionDeniedCount: 1,
        })));
        expect(state.summary).toBe(
            "1 key can't be read: proj@appspot.gserviceaccount.com is not allowed to. "
            + 'Give that account the Secret Manager Secret Accessor role (roles/secretmanager.secretAccessor) '
            + 'on the secrets marked "not allowed" below. '
            + "1 other key can't be read right now, for the reason given below.",
        );
        expect(state.badge).toBe("2 can't be read");
        expect(state.unreadable.map((entry) => entry.reason))
            .toEqual(['not allowed (permission_denied)', 'Secret Manager unavailable (unavailable)']);
    });

    it('says a generation that could not answer did not run, never that it passed', () => {
        expect(describeKeyAccess({ generation: 'v1', ok: false, error: 'This check could not be run.' })).toEqual({
            label: '1st generation',
            tone: 'warning',
            badge: 'Check did not run',
            summary: 'This check could not be run.',
            account: null,
            unreadable: [],
        });
    });

    it('sums both generations up, and half an answer is not an all-clear', () => {
        const fine = generation('v2', report());
        const refused = generation('v1', report({ providers: [refusedSecret('permission_denied')], unreadableCount: 1, permissionDeniedCount: 1 }));
        const failed = { generation: 'v1', ok: false, error: 'nope' };
        expect(describeKeyAccessRun({ generations: [fine, generation('v1', report())] }))
            .toEqual({ tone: 'success', text: 'Both generations can read every saved key.' });
        expect(describeKeyAccessRun({ generations: [fine, refused] }))
            .toEqual({ tone: 'danger', text: "1 key can't be read. The grant to make is named below." });
        // A key Secret Manager could not answer for needs no grant.
        const busy = generation('v1', report({ providers: [refusedSecret('unavailable')], unreadableCount: 1 }));
        expect(describeKeyAccessRun({ generations: [fine, busy] }))
            .toEqual({ tone: 'danger', text: "1 key can't be read right now. The reason is below." });
        expect(describeKeyAccessRun({ generations: [fine, failed] }))
            .toEqual({ tone: 'info', text: 'One generation can read every saved key; the other could not be checked.' });
        expect(describeKeyAccessRun({ generations: [failed, { ...failed, generation: 'v2' }] }))
            .toEqual({ tone: 'danger', text: 'Neither generation could run the check.' });
    });
});

describe('the words', () => {
    it('never say provider, vendor, credential, capability or telemetry, though the server\'s summary does', () => {
        const refused = generation('v1', report({ providers: [refusedSecret('permission_denied')], unreadableCount: 1, permissionDeniedCount: 1 }));
        const texts = [
            describeKeyAccess(refused).summary,
            describeKeyAccess(generation('v2', report())).summary,
            describeKeyAccessRun({ generations: [refused] }).text,
            describeModelNamesRun({ stalePins: 2 }).text,
            ...['ok', 'stale', 'unreachable', 'unsupported', 'unconfigured', 'credential_error']
                .map((status) => describeModelNames({ status, pins: [] }).label),
        ];
        for (const text of texts) expect(text).not.toMatch(FORBIDDEN);
    });
});
