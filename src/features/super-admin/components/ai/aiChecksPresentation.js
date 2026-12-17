/**
 * What AI Integrations → More says about its two checks, worked out from what
 * they return:
 *
 *  - **Check model names** (`diagnoseAiModelPins`): whether each service still
 *    offers every model name SafeHaul would ask it for. A name is only a string
 *    until a request is made with it, so nothing in CI can notice a service
 *    retiring a model.
 *  - **Check key access** (`diagnoseAiCredentialAccess`, both generations of
 *    SafeHaul's server functions): whether each can read every saved key. The
 *    two generations run as different Google accounts, so a grant can fix one
 *    and leave the other refused, which reads from outside as "AI works
 *    sometimes".
 *
 * Pure functions (`aiChecksPresentation.test.js`). A check that could not look
 * says so, and is never counted as a pass or as a failure. The server's own
 * summary sentence is not shown: it speaks of credentials, and these words are
 * the screen's.
 */

import { joinNames } from './aiJobsPresentation';

const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** One service's answer to Check model names. */
export function describeModelNames(entry) {
    switch (entry?.status) {
        case 'ok':
            return { tone: 'success', label: 'All names exist' };
        case 'stale': {
            const missing = (entry.pins || []).filter((pin) => !pin.present).length;
            return { tone: 'danger', label: `${plural(missing, 'name')} missing` };
        }
        case 'unreachable':
            return { tone: 'warning', label: "Couldn't be reached" };
        case 'unsupported':
            // The service publishes no list of its models to check against.
            return { tone: 'neutral', label: 'No list to check' };
        case 'unconfigured':
            return { tone: 'neutral', label: 'Not set up' };
        case 'credential_error':
            return { tone: 'danger', label: "Key can't be read" };
        default:
            return { tone: 'neutral', label: 'Unknown' };
    }
}

const PHOTO_WORK = new Set(['vision', 'multi_image']);

/** What a model name is used for: "photos", "text", or "photos and text". */
export function describeModelUse(capabilities = []) {
    const list = Array.isArray(capabilities) ? capabilities : [];
    const uses = [];
    if (list.some((need) => PHOTO_WORK.has(need))) uses.push('photos');
    if (list.some((need) => !PHOTO_WORK.has(need))) uses.push('text');
    return joinNames(uses);
}

/** The model names a service no longer offers, each with what it is used for. */
export function missingModelNames(entry) {
    return (entry?.pins || [])
        .filter((pin) => !pin.present)
        .map((pin) => ({ model: pin.model, use: describeModelUse(pin.capabilities) }));
}

/**
 * Check model names as a whole. Zero missing names is not an all-clear when
 * services could not be checked: one without a key or out of reach contributes
 * no names at all.
 *
 * @returns {{ tone: 'success'|'info'|'danger', text: string }}
 */
export function describeModelNamesRun(result) {
    const missing = Number(result?.stalePins) || 0;
    if (missing > 0) {
        return {
            tone: 'danger',
            text: missing === 1
                ? '1 model name no longer exists at its service.'
                : `${missing} model names no longer exist at their services.`,
        };
    }
    if (!result?.complete) {
        const checked = Number(result?.checkedCount) || 0;
        const unchecked = Number(result?.uncheckedCount) || 0;
        return {
            tone: 'info',
            text: `${plural(checked, 'service')} answered; ${plural(unchecked, 'service')} could not be checked. `
                + 'No name is missing among those that answered.',
        };
    }
    return { tone: 'success', text: 'Every model name SafeHaul uses still exists.' };
}

const GENERATIONS = Object.freeze({ v1: '1st generation', v2: '2nd generation' });

/** What Secret Manager answered for a key that could not be read, with its own code. */
const READ_FAILURES = Object.freeze({
    permission_denied: 'not allowed',
    resource_exhausted: 'too many requests',
    unavailable: 'Secret Manager unavailable',
    unauthenticated: 'not signed in',
    error: 'unexpected error',
});

export function describeReadFailure(reason) {
    if (!reason) return 'reason unknown';
    return READ_FAILURES[reason] ? `${READ_FAILURES[reason]} (${reason})` : reason;
}

/**
 * One generation's answer to Check key access: its badge, a line saying what
 * it found and what to do, the account it runs as, and each key it could not
 * read.
 */
export function describeKeyAccess(entry) {
    const label = GENERATIONS[entry?.generation] || entry?.generation || 'Unknown generation';
    if (!entry?.ok) {
        return {
            label,
            tone: 'warning',
            badge: 'Check did not run',
            summary: entry?.error || 'This check could not be run.',
            account: null,
            unreadable: [],
        };
    }
    const report = entry.report || {};
    const unreadable = (report.providers || []).flatMap((row) => (row.secrets || [])
        .filter((secret) => !secret.readable)
        .map((secret) => ({
            key: `${entry.generation}-${secret.secretId}`,
            name: row.displayName,
            secretId: secret.secretId,
            reason: describeReadFailure(secret.reason),
        })));
    const count = Number(report.unreadableCount) || unreadable.length;
    // Only a key refused for permission needs a grant; one Secret Manager could
    // not answer for (unavailable, too many requests) needs none.
    const denied = Math.min(Number(report.permissionDeniedCount) || 0, count);
    const others = count - denied;
    const account = report.runtime?.serviceAccount || null;
    let summary = 'Every saved key can be read.';
    if (denied > 0) {
        summary = `${plural(denied, 'key')} can't be read: ${account || 'its Google account'} is not allowed to. `
            + 'Give that account the Secret Manager Secret Accessor role (roles/secretmanager.secretAccessor) '
            + (others > 0 ? 'on the secrets marked "not allowed" below.' : 'on the secrets named below.');
        if (others > 0) {
            summary += ` ${plural(others, 'other key')} can't be read right now, for the `
                + `${others === 1 ? 'reason' : 'reasons'} given below.`;
        }
    } else if (count > 0) {
        summary = `${plural(count, 'key')} can't be read right now. Each reason below is what Secret Manager answered.`;
    }
    return {
        label,
        tone: count > 0 ? 'danger' : 'success',
        badge: count > 0 ? `${count} can't be read` : 'All keys readable',
        summary,
        account,
        unreadable,
    };
}

/**
 * Check key access as a whole. Half an answer is not an all-clear: the
 * generation that could not answer is the one most likely to be set up wrong.
 *
 * @returns {{ tone: 'success'|'info'|'danger', text: string }}
 */
export function describeKeyAccessRun(result) {
    const generations = Array.isArray(result?.generations) ? result.generations : [];
    const ran = generations.filter((entry) => entry.ok);
    const refused = ran.reduce((total, entry) => total + (Number(entry.report?.unreadableCount) || 0), 0);
    const denied = ran.reduce((total, entry) => total + (Number(entry.report?.permissionDeniedCount) || 0), 0);
    if (ran.length === 0) return { tone: 'danger', text: 'Neither generation could run the check.' };
    if (refused > 0 && denied > 0) {
        return { tone: 'danger', text: `${plural(refused, 'key')} can't be read. The grant to make is named below.` };
    }
    if (refused > 0) {
        return {
            tone: 'danger',
            text: `${plural(refused, 'key')} can't be read right now. ${refused === 1 ? 'The reason is' : 'The reasons are'} below.`,
        };
    }
    if (ran.length < generations.length) {
        return { tone: 'info', text: 'One generation can read every saved key; the other could not be checked.' };
    }
    return { tone: 'success', text: 'Both generations can read every saved key.' };
}
