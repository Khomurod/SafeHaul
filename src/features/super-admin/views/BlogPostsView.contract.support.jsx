/**
 * Contract proof for the Super Admin Blog Posts screen.
 *
 * The screen is deliberately minimal — titles and a Delete action — so the
 * properties worth pinning are mostly about what it does *not* do, and about
 * deletion being properly guarded:
 *
 *  - it lists titles and stays a list, not a content-management screen;
 *  - deletion asks for confirmation and names the article;
 *  - deletion requires recent authentication, and a dismissed prompt reports
 *    nothing;
 *  - focus is restored somewhere meaningful after the row disappears;
 *  - a removed article is labelled and offers no further actions;
 *  - loading, empty and error states are all reachable;
 *  - the image sources' keys are masked, never revealed, and added, replaced
 *    and deleted through the same guards (`.contract.imageSources`);
 *  - older articles' pictures are counted, replaced round after round behind a
 *    confirmation and a recent sign-in, stoppable, and summarised
 *    (`.contract.olderPictures`);
 *  - each article's editor's score, the bar and the average above the list, the
 *    standing notes, and the editor's outcomes in the run ledger
 *    (`.contract.quality`).
 */

// =====================================================================
// Shared harness for the BlogPostsView contract suites.
//
// `vi.mock` is hoisted per file, so each suite keeps its own registrations,
// whose factories delegate to the `*Mock()` functions below; the module
// registry hands every caller this same instance, so the spies a suite
// imports are the ones the view talks to. This module does NOT import the
// view statically — static imports run before the suite's mocks exist — so
// `renderView` loads it lazily; a suite that renders the view raw imports
// it itself, after its own hoisted mocks.
// =====================================================================

/* eslint-disable react-refresh/only-export-components -- a test harness, not
   an HMR module; nothing here renders outside vitest. */

import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { expect, vi } from 'vitest';

export const callables = {};
export const httpsCallable = vi.fn((_functions, name) => {
    if (!callables[name]) throw new Error(`Unexpected callable: ${name}`);
    return callables[name];
});

export const showSuccess = vi.fn();
export const showError = vi.fn();
export const showInfo = vi.fn();
export const reauthenticateWithCredential = vi.fn();

export function firebaseFunctionsMock() {
    return { httpsCallable: (...args) => httpsCallable(...args) };
}

export function libFirebaseMock() {
    return {
        functions: { __functions: true },
        auth: { currentUser: { email: 'ops@example.test', getIdToken: vi.fn().mockResolvedValue('token') } },
        db: {},
    };
}

export function firebaseAuthMock() {
    return {
        EmailAuthProvider: { credential: vi.fn(() => ({ __credential: true })) },
        reauthenticateWithCredential: (...args) => reauthenticateWithCredential(...args),
    };
}

export function feedbackMock() {
    return {
        useToast: () => ({ showSuccess, showError, showInfo }),
    };
}

/**
 * As `listBlogPosts` returns them: the editor's score, the bar it met and
 * whether it was revised, and none for an article from before the editor.
 */
const POSTS = [
    {
        id: '2026-08-02_industry-news',
        title: 'FMCSA Updates Hours-of-Service Documentation Requirements',
        slug: 'fmcsa-updates-hours-of-service-documentation',
        publicationDate: '2026-08-02',
        status: 'published',
        score: 8.2,
        scoreBar: 7.4,
        revised: true,
    },
    {
        id: '2026-08-02_recruitment',
        title: 'Cutting Driver Turnover in the First Ninety Days',
        slug: 'cutting-driver-turnover-first-ninety-days',
        publicationDate: '2026-08-02',
        status: 'published',
        score: 7.5,
        scoreBar: 7.2,
        revised: false,
    },
    {
        id: '2026-08-01_safehaul-education',
        title: 'Electronic Signatures for Driver Qualification Paperwork',
        slug: 'electronic-signatures-driver-qualification',
        publicationDate: '2026-08-01',
        status: 'deleted',
        score: null,
        scoreBar: null,
        revised: false,
    },
];

/** `listBlogPosts`' `quality`: the bar, the average it comes from and how it moved, and the standing notes. */
const QUALITY = Object.freeze({
    bar: 7.6,
    floor: 7,
    cap: 8.5,
    window: 10,
    average: 7.6,
    count: 10,
    previousAverage: 7.4,
    lessons: ['Don’t open with a definition.', 'Cite the rule number.'],
    maxLessons: 20,
});

/**
 * Ledger rows, covering the three cases the screen exists to separate: an
 * article that published, a run refused by a named stage, and a slot held for
 * the next run — which looks like a failure in a list of outcomes and is the
 * pipeline working as designed.
 */
const RUNS = [
    {
        id: 'run-1',
        outcome: 'published',
        stage: 'publication',
        slotKey: '2026-08-02_industry-news',
        themeId: 'industry-news',
        publicationDate: '2026-08-02',
        detail: null,
        trigger: 'scheduled',
        generationTransactionId: 'txn-gen-1',
        verificationTransactionId: 'txn-ver-1',
        verificationSupported: true,
        unsupportedClaimCount: 0,
        at: '2026-08-02T12:15:00Z',
    },
    {
        id: 'run-2',
        outcome: 'skipped_unsupported_claims',
        stage: 'verification',
        slotKey: '2026-08-02_recruitment',
        themeId: 'recruitment',
        publicationDate: '2026-08-02',
        detail: 'The rule takes effect in January 2027.',
        trigger: 'scheduled',
        generationTransactionId: 'txn-gen-2',
        verificationTransactionId: 'txn-ver-2',
        verificationSupported: false,
        unsupportedClaimCount: 1,
        at: '2026-08-02T13:15:00Z',
    },
    {
        id: 'run-3',
        outcome: 'deferred_to_next_run',
        stage: 'scheduling',
        slotKey: '2026-08-02_safehaul-education',
        themeId: 'safehaul-education',
        publicationDate: '2026-08-02',
        detail: null,
        trigger: 'manual',
        generationTransactionId: null,
        verificationTransactionId: null,
        verificationSupported: null,
        unsupportedClaimCount: null,
        at: '2026-08-02T13:15:00Z',
    },
];

/**
 * The image sources as `listMediaProviders` returns them, in the order articles
 * try them. No key is stored by default, so the page's only Delete controls are
 * the articles'; a suite that needs a stored key passes `IMAGE_SOURCES_WITH_KEY`.
 * Openverse is available without its optional token, as the server reports it.
 */
const IMAGE_SOURCES = [
    {
        id: 'pexels', displayName: 'Pexels', priority: 1, licenceName: 'Pexels License',
        licenceUrl: 'https://www.pexels.com/license/', allowsHosting: true,
        attributionRequired: false, requiresCredential: true, configured: false,
        credentialFields: [{ name: 'apiKey', label: 'API key', description: 'Pexels API key from pexels.com/api.', configured: false, maskedValue: '********' }],
    },
    {
        id: 'unsplash', displayName: 'Unsplash', priority: 2, licenceName: 'Unsplash License',
        licenceUrl: 'https://unsplash.com/license', allowsHosting: false,
        attributionRequired: true, requiresCredential: true, configured: false,
        credentialFields: [{ name: 'accessKey', label: 'Access key', description: 'Unsplash application access key.', configured: false, maskedValue: '********' }],
    },
    {
        id: 'openverse', displayName: 'Openverse', priority: 3, licenceName: null,
        licenceUrl: null, allowsHosting: false, attributionRequired: true,
        requiresCredential: false, configured: true,
        credentialFields: [{ name: 'accessToken', label: 'Access token (optional)', description: 'Openverse API token; raises the anonymous rate limit.', configured: false, maskedValue: '********' }],
    },
];

/** The same list with a Pexels key and an Openverse token stored. */
const IMAGE_SOURCES_WITH_KEY = IMAGE_SOURCES.map((source) => (source.id === 'unsplash' ? source : {
    ...source,
    configured: true,
    credentialFields: source.credentialFields.map((field) => ({ ...field, configured: true })),
}));

/**
 * `replaceArticleImages({ mode: 'check' })` as the server answers it: older
 * articles still to do, the SafeHaul ones apart, and which keys are set.
 * Nothing is left by default, so the page's other suites see no Replace button.
 */
const OLD_PICTURES_CHECK = Object.freeze({
    mode: 'check', done: true, remaining: 0, covers: 0, photos: 0, total: 3,
    libraries: { pexels: true, unsplash: false },
});

function stubCallables(overrides = {}) {
    callables.listBlogPosts = vi.fn().mockResolvedValue({
        data: { posts: POSTS, quality: QUALITY, generatedAt: '2026-08-02T18:00:00Z' },
    });
    callables.deleteBlogPost = vi.fn().mockResolvedValue({ data: { deleted: true } });
    callables.runBlogPublicationNow = vi.fn().mockResolvedValue({
        data: { dueCount: 1, attempted: 0, published: 0, results: [] },
    });
    callables.listBlogRuns = vi.fn().mockResolvedValue({
        data: { runs: RUNS, truncated: false, unavailable: false, retentionDays: 30 },
    });
    callables.listMediaProviders = vi.fn().mockResolvedValue({ data: { providers: IMAGE_SOURCES } });
    callables.saveMediaCredential = vi.fn().mockResolvedValue({ data: { saved: true } });
    callables.deleteMediaCredential = vi.fn().mockResolvedValue({ data: { deleted: true } });
    callables.replaceArticleImages = vi.fn(async () => ({ data: OLD_PICTURES_CHECK }));
    Object.assign(callables, overrides);
}


async function renderView() {
    const { BlogPostsView } = await import('./BlogPostsView');
    const utils = render(<BlogPostsView />);
    await waitFor(() => expect(screen.getByText(POSTS[0].title)).toBeTruthy());
    return utils;
}

/** The original suite's `beforeEach` body, verbatim, for each suite to call. */
export function resetHarness() {
    vi.clearAllMocks();
    stubCallables();
}

export {
    POSTS,
    QUALITY,
    RUNS,
    IMAGE_SOURCES,
    IMAGE_SOURCES_WITH_KEY,
    OLD_PICTURES_CHECK,
    stubCallables,
    renderView,
};
