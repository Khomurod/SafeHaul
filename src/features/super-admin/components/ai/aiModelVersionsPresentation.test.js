import { describe, expect, it } from 'vitest';

import {
    describeCheckReason,
    describeLaneStatus,
    describeServiceState,
    describeVersionResult,
    formatCheckedAt,
} from './aiModelVersionsPresentation';

describe('the Models section\'s words', () => {
    it.each([
        ['ok', 'success', 'Working'],
        ['failing', 'danger', 'Failing'],
        ['unknown', 'warning', 'Not confirmed'],
        ['skipped', 'neutral', 'Chosen by hand'],
        [null, 'neutral', 'Not checked yet'],
        ['something new', 'neutral', 'Not checked yet'],
    ])('names a lane that is %s', (status, tone, label) => {
        expect(describeLaneStatus(status)).toEqual({ tone, label });
    });

    it('notes every check result that is not a pass, and nothing for one that is', () => {
        expect(describeVersionResult('passed')).toBeNull();
        expect(describeVersionResult(null)).toBeNull();
        for (const result of ['misread', 'gone', 'refused', 'busy', 'key', 'quota', 'error']) {
            expect(describeVersionResult(result)).toEqual(expect.any(String));
        }
    });

    it('says why a service is not checked before what its account answered', () => {
        expect(describeServiceState({ state: 'off', account: 'key' })).toMatchObject({ label: 'Off' });
        expect(describeServiceState({ state: 'not_set_up', account: null })).toMatchObject({ label: 'Not set up' });
        expect(describeServiceState({ state: 'key_unreadable', account: 'key' })).toMatchObject({ tone: 'danger', label: "Key can't be read" });
        expect(describeServiceState({ state: 'ready', account: 'key' })).toMatchObject({ tone: 'danger', label: 'Key refused' });
        expect(describeServiceState({ state: 'ready', account: 'quota' })).toMatchObject({ tone: 'danger', label: 'Allowance used up' });
    });

    it('has nothing to say about a service the check looks at without a problem', () => {
        // The services list above already says it works; a second "Working" here is noise.
        expect(describeServiceState({ state: 'ready', account: null })).toBeNull();
    });

    it('names why the last check ran, and refuses a time that is not one', () => {
        expect(describeCheckReason('requested')).toBe('Check now');
        expect(describeCheckReason('whenever')).toBeNull();
        expect(formatCheckedAt('not a date')).toBeNull();
        expect(formatCheckedAt(null)).toBeNull();
        expect(formatCheckedAt('2026-10-08T08:25:00.000Z')).toEqual(expect.any(String));
    });

    it('shows a check time in the app\'s one date style, with its time (K3)', () => {
        expect(formatCheckedAt('2026-03-07T12:00:00.000Z')).toMatch(/^Mar 7, 2026, \d{2}:\d{2} (AM|PM)$/);
    });
});
