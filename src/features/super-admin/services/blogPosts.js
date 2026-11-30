import { httpsCallable } from 'firebase/functions';
import { functions } from '@lib/firebase';
import { callableErrorText } from './callableErrorText';

/**
 * Client for the Super Admin Blog Posts callables.
 *
 * Few operations, because the blog publishes automatically and there is nothing
 * to approve, schedule or edit: the article list and its deletion, the run
 * ledger, the manual publication check, and the keys of the image sources the
 * articles take their pictures from. Re-authentication handling is shared with
 * the environment vault for the same reason as `./aiIntegrations.js`.
 */

export { isReauthCancelled } from './environmentVault';

export function describeBlogError(error, fallback = 'That operation could not be completed.') {
    return callableErrorText(error, fallback, {
        'not-found': 'That article no longer exists. Refresh the list.',
    });
}

export async function listBlogPosts() {
    const call = httpsCallable(functions, 'listBlogPosts');
    const result = await call({});
    return result.data;
}

/**
 * The publication run ledger.
 *
 * `listBlogPosts` can only ever show the runs that succeeded, so a refused slot
 * used to be indistinguishable from a slot nobody attempted. This is the read
 * that says which stage refused, and which AI transactions the run made.
 */
export async function listBlogRuns(limit) {
    const call = httpsCallable(functions, 'listBlogRuns');
    const result = await call(limit ? { limit } : {});
    return result.data;
}

export async function deleteBlogPost(postId) {
    const call = httpsCallable(functions, 'deleteBlogPost');
    const result = await call({ postId });
    return result.data;
}

/**
 * Runs the publication pass immediately.
 *
 * The same idempotent path the hourly schedule uses, so it cannot double-publish
 * a slot. Useful for filling a slot missed during a provider outage.
 */
export async function runBlogPublicationNow() {
    const call = httpsCallable(functions, 'runBlogPublicationNow');
    const result = await call({});
    return result.data;
}

// --- Image sources --------------------------------------------------------
//
// Pexels, Unsplash and Openverse, and their keys. The callables keep their
// `Media` names: the backend is shared with the Production release, whose
// screens call them by those names.

export function describeImageSourceError(error, fallback = 'That operation could not be completed.') {
    return callableErrorText(error, fallback, {
        'not-found': 'That image source or key is not recognised.',
    });
}

/** Every image source, in the order articles try them, with keys masked. */
export async function listMediaProviders() {
    const call = httpsCallable(functions, 'listMediaProviders');
    const result = await call({});
    return result.data;
}

/** Adds or replaces one image source's key. */
export async function saveMediaCredential(providerId, field, value) {
    const call = httpsCallable(functions, 'saveMediaCredential');
    const result = await call({ providerId, field, value });
    return result.data;
}

/** Destroys every stored version of one image source's key. */
export async function deleteMediaCredential(providerId, field) {
    const call = httpsCallable(functions, 'deleteMediaCredential');
    const result = await call({ providerId, field });
    return result.data;
}
