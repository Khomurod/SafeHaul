/**
 * Contract and security proof for the Super Admin AI Integrations screen.
 *
 * The properties pinned here are the ones the page exists to provide, and each
 * is a real regression risk:
 *
 *  - every service is listed, those with a key first, each group in the
 *    router's own default order, with what it can do and whether it works;
 *  - keys are masked as `********` and no plaintext exists in the initial DOM;
 *  - Show is one request for one key, and showing one never leaves another
 *    shown;
 *  - a shown key clears after 30 seconds, on a second press, when the tab is
 *    hidden, and on unmount;
 *  - nothing is written to localStorage, sessionStorage or a data attribute;
 *  - a stale session is answered with re-authentication and the action retried;
 *  - deleting a key needs the service's name typed back;
 *  - a cancelled re-authentication never reports success.
 *
 * Every provider name here is a real vendor because the page's whole purpose is
 * naming them; no real credential appears anywhere.
 */

// =====================================================================
// Shared harness for the AiIntegrationsView contract suites.
//
// `vi.mock` is hoisted per file and cannot be registered from here, so each
// suite keeps its own registrations, whose factories delegate to the
// `*Mock()` functions below; the module registry hands every caller this
// same instance, so the spies a suite imports are the ones the view talks
// to. This module deliberately does NOT import the view statically —
// static imports run before the suite's mocks exist — so `renderView`
// loads it lazily; a suite that calls `render(<AiIntegrationsView />)`
// directly imports the view itself, after its own hoisted mocks.
//
// Fixtures, stubs and helpers are the original file's, verbatim.
// =====================================================================

/* eslint-disable react-refresh/only-export-components -- a test harness, not
   an HMR module; nothing here renders outside vitest. */

import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, vi } from 'vitest';

export const callables = {};
export const httpsCallable = vi.fn((_functions, name) => {
    if (!callables[name]) throw new Error(`Unexpected callable: ${name}`);
    return callables[name];
});

export const showSuccess = vi.fn();
export const showError = vi.fn();
export const showInfo = vi.fn();
export const showWarning = vi.fn();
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
        useToast: () => ({ showSuccess, showError, showInfo, showWarning }),
    };
}

// --- fixtures --------------------------------------------------------------

const CAPABILITIES = [
    { id: 'text', label: 'Text generation' },
    { id: 'structured_json', label: 'Structured JSON output' },
];

function provider(id, displayName, priority, overrides = {}) {
    return {
        id,
        displayName,
        priority,
        // The registry default and the effective rank agree until an operator
        // reorders; the tests that exercise a reorder override `rank`.
        rank: priority,
        docsUrl: `https://example.test/${id}`,
        capabilities: CAPABILITIES,
        credentialFields: [{
            name: 'apiKey',
            label: 'API key',
            description: `${displayName} API key.`,
            required: true,
            configured: true,
            maskedValue: '********',
        }],
        configFields: [],
        defaultModels: { text: 'model-a' },
        resolvedModels: { text: 'model-a' },
        configured: true,
        missingCredentials: [],
        missingConfig: [],
        credentialSource: 'secret-manager',
        credentialAccess: 'ok',
        unreadableCredentials: [],
        enabled: true,
        health: 'healthy',
        // Per lane, because a provider's text and image lanes fail independently
        // and one scalar could describe neither.
        laneHealth: { text: 'healthy', vision: 'healthy' },
        laneFailures: { text: 0, vision: 0 },
        consecutiveFailures: 0,
        cooldown: { active: false, until: null, reason: null },
        lastTest: null,
        lastSuccessAt: null,
        ...overrides,
    };
}

/** The eight registry rows, in the documented fallback order. */
const PROVIDERS = [
    provider('groq', 'Groq', 1),
    provider('gemini', 'Google Gemini', 2),
    provider('cloudflare', 'Cloudflare Workers AI', 3, {
        credentialFields: [{
            name: 'apiToken', label: 'API token', description: 'Workers AI token.',
            required: true, configured: true, maskedValue: '********',
        }],
        configFields: [{
            name: 'accountId', label: 'Account ID', description: 'Cloudflare account ID.',
            required: true, placeholder: '32 hex characters', value: 'a'.repeat(32),
        }],
    }),
    provider('mistral', 'Mistral', 4),
    provider('cerebras', 'Cerebras', 5, {
        configured: false,
        missingCredentials: ['apiKey'],
        credentialFields: [{
            name: 'apiKey', label: 'API key', description: 'Cerebras API key.',
            required: true, configured: false, maskedValue: '********',
        }],
    }),
    provider('sambanova', 'SambaNova', 6, { enabled: false }),
    provider('openrouter', 'OpenRouter', 7, {
        cooldown: { active: true, until: Date.now() + 60000, reason: 'quota' },
        health: 'quota',
    }),
    provider('huggingface', 'Hugging Face', 8),
];

const REAL_SECRET = 'gsk-do-not-render-this-value';

/** Those the registry gives image understanding, in the fixture's order. */
const PHOTO_SERVICES = ['groq', 'gemini', 'mistral', 'openrouter', 'huggingface'];
/** Of those, the ones that read five pages at once. */
const FIVE_PAGE_SERVICES = ['gemini', 'mistral', 'openrouter'];

/**
 * The five AI jobs as `listAiProviders` describes them in `routing.jobs`
 * (`functions/ai/registry/jobs.js`), without their orders.
 */
const JOBS = Object.freeze([
    {
        id: 'licence_photo',
        label: "Read a driver's licence photo",
        description: "CDL auto-fill in a driver's application, and a licence a carrier sends as photos.",
        taskTypes: ['cdl_extraction'],
        needs: 'photos',
        capabilities: ['vision', 'structured_json'],
        maxPages: 5,
    },
    {
        id: 'reports',
        label: 'Import PSP and MVR reports',
        description: "An applicant's own PSP report or MVR, and one a carrier sends as photos.",
        taskTypes: ['psp_report_extraction', 'mvr_extraction'],
        needs: 'photos',
        capabilities: ['vision', 'structured_json'],
        maxPages: 5,
    },
    {
        id: 'company_documents',
        label: 'Read company documents',
        description: "A carrier's attached paperwork read as text, and medical cards sent as photos.",
        taskTypes: ['application_document_extraction', 'medical_card_extraction'],
        needs: 'photos',
        capabilities: ['text', 'structured_json', 'long_context', 'vision'],
        maxPages: 5,
    },
    {
        id: 'edoc_fields',
        label: 'Place fields in E-Docs',
        description: "The AI Field Assistant's signer-field placement on E-Doc pages.",
        taskTypes: ['edoc_field_placement'],
        needs: 'photos',
        capabilities: ['vision', 'structured_json'],
        maxPages: 5,
    },
    {
        id: 'blog',
        label: 'Write daily blog articles',
        description: 'Writing, fact-checking and scoring News & Insights articles.',
        taskTypes: ['article_generation', 'article_fact_check', 'article_editor_review', 'capability_claim_check', 'topic_selection'],
        needs: 'text',
        capabilities: ['article_writing', 'structured_json', 'long_context', 'text'],
        maxPages: 0,
    },
]);

/**
 * `routing.jobs` for an order: each job with the services that can do it, its
 * own order from `own` (`null` without one) and the walk its tasks take.
 */
function jobsFor(order, own = {}) {
    return JOBS.map((job) => {
        const capable = job.needs === 'photos'
            ? PHOTO_SERVICES
            : order.filter((id) => id !== 'cloudflare');
        return {
            ...job,
            capableProviderIds: capable,
            maxPagesProviderIds: job.maxPages > 1 ? FIVE_PAGE_SERVICES : capable,
            ownOrder: own[job.id] || null,
            effectiveOrder: own[job.id] || order,
        };
    });
}

/**
 * The routing summary the server returns alongside the rows: the effective
 * order, whether it is the shipped default, per kind of task which providers
 * would actually be reached, and each job's order.
 */
function routingFor(providers, { usingDefaultOrder = true, own = {} } = {}) {
    const laneRow = (row, capable) => ({
        providerId: row.id,
        eligible: capable && row.configured && row.enabled && !row.cooldown.active,
        reason: (() => {
            if (!capable) return 'incapable';
            if (!row.configured) return 'unconfigured';
            if (!row.enabled) return 'disabled';
            if (row.cooldown.active) return 'cooldown';
            return null;
        })(),
        model: 'model-a',
    });

    const order = providers.map((row) => row.id);
    return {
        order,
        usingDefaultOrder,
        lanes: [
            {
                id: 'text',
                label: 'Text and structured output',
                description: 'Article generation, topic selection, summarisation and classification.',
                providers: providers.map((row) => laneRow(row, true)),
            },
            {
                id: 'vision',
                label: 'Document images',
                description: 'CDL auto-fill and e-document field placement.',
                providers: providers.map((row) => laneRow(row, PHOTO_SERVICES.includes(row.id))),
            },
        ],
        jobs: jobsFor(order, own),
    };
}

/** The model versions table as `getAiModelVersions` returns it. */
function versionsFor(providers, { autoSelect = true, running = false, lastRunAt = '2026-10-08T08:25:00.000Z' } = {}) {
    return { autoSelect, running, lastRunAt, providers, generatedAt: '2026-10-08T12:00:00.000Z' };
}

function stubCallables(overrides = {}) {
    callables.listAiProviders = vi.fn().mockResolvedValue({
        data: {
            providers: PROVIDERS,
            routing: routingFor(PROVIDERS),
            telemetry: [],
            generatedAt: '2026-08-02T12:00:00Z',
        },
    });
    callables.revealAiCredential = vi.fn().mockResolvedValue({
        data: { providerId: 'groq', field: 'apiKey', value: REAL_SECRET, unavailableReason: null },
    });
    callables.saveAiCredential = vi.fn().mockResolvedValue({ data: { saved: true } });
    callables.deleteAiCredential = vi.fn().mockResolvedValue({ data: { deleted: true } });
    callables.setAiProviderEnabled = vi.fn().mockResolvedValue({ data: { enabled: false } });
    callables.setAiProviderPriority = vi.fn().mockResolvedValue({
        data: { saved: true, order: PROVIDERS.map((row) => row.id) },
    });
    callables.setAiJobProviderOrder = vi.fn(async ({ jobId, providerIds }) => ({
        data: { jobId, ownOrder: providerIds, effectiveOrder: providerIds || PROVIDERS.map((row) => row.id), saved: true },
    }));
    callables.updateAiProviderConfig = vi.fn().mockResolvedValue({ data: { settings: {} } });
    callables.testAiProvider = vi.fn().mockResolvedValue({
        // Mirrors the real callable's response, `capabilities` included. A stub
        // that invents a field the server does not send is how the
        // per-capability UI passed every test while rendering nothing in
        // production — `aiHealthCheck.test.js` asserts the callable's own shape
        // so the two cannot drift again.
        data: {
            success: true,
            message: 'Connected. 2 capabilities verified in 120ms.',
            model: 'model-a',
            latencyMs: 120,
            capabilities: [
                { id: 'text', label: 'Basic text', status: 'passed', message: 'Passed.' },
                { id: 'structured_json', label: 'Structured JSON', status: 'failed', category: 'provider_request_rejected', message: 'Rejected.' },
                { id: 'vision_single', label: 'Single-image vision', status: 'skipped', message: 'Not offered by this provider.' },
            ],
        },
    });
    callables.listAiTelemetry = vi.fn().mockResolvedValue({
        data: { entries: [], truncated: false, windowSize: 0 },
    });
    callables.diagnoseAiModelPins = vi.fn().mockResolvedValue({
        data: { providers: [], stalePins: 0 },
    });
    // Both generations, because that is the whole point of the check: 1st and
    // 2nd generation functions default to different service accounts, so a
    // Secret Manager grant can fix one AI entry point and leave another refused.
    callables.diagnoseAiCredentialAccess = vi.fn().mockResolvedValue({
        data: {
            generation: 'v2',
            runtime: { serviceAccount: 'proj-number-compute@developer.gserviceaccount.com', source: 'metadata' },
            providers: [],
            unreadableCount: 0,
            permissionDeniedCount: 0,
            summary: 'Every configured AI credential is readable by this runtime.',
        },
    });
    // Empty by default, so the provider names the other suites look for appear
    // only where they always did; `.contract.versions` supplies real rows.
    callables.getAiModelVersions = vi.fn().mockResolvedValue({ data: versionsFor([]) });
    callables.checkAiModelVersionsNow = vi.fn().mockResolvedValue({ data: { ...versionsFor([]), skipped: null, checkedCount: 0 } });
    callables.setAiModelAutoSelect = vi.fn().mockResolvedValue({ data: versionsFor([]) });
    callables.resetAiModelLists = vi.fn().mockResolvedValue({ data: { ...versionsFor([]), skipped: null } });
    callables.diagnoseAiCredentialAccessV1 = vi.fn().mockResolvedValue({
        data: {
            generation: 'v1',
            runtime: { serviceAccount: 'proj@appspot.gserviceaccount.com', source: 'metadata' },
            providers: [],
            unreadableCount: 0,
            permissionDeniedCount: 0,
            summary: 'Every configured AI credential is readable by this runtime.',
        },
    });
    Object.assign(callables, overrides);
}

/**
 * The view inside a router, as the panel renders it: the More tab links to
 * Blog Posts with the panel's own link (`ScreenLink`), which needs one.
 */
function renderInRouter(ui) {
    return render(<MemoryRouter initialEntries={['/super-admin/ai-integrations']}>{ui}</MemoryRouter>);
}

/**
 * Renders the page, waits for the list to arrive (the Jobs tab, first, draws
 * the default order from it), then opens `tab` when one is named: "Services"
 * holds the services list and their models, "Log" the transactions and "More"
 * the checks.
 */
async function renderView({ tab } = {}) {
    const { AiIntegrationsView } = await import('./AiIntegrationsView');
    const utils = renderInRouter(<AiIntegrationsView />);
    await waitFor(() => expect(screen.getAllByText('Groq').length).toBeGreaterThan(0));
    if (tab) fireEvent.click(screen.getByRole('tab', { name: tab }));
    return utils;
}

/** The Show control of one service's key. */
function revealButton(serviceName) {
    return screen.getByRole('button', { name: `Show ${serviceName} key` });
}

/** The services list on the Services tab. */
function servicesTable() {
    return screen.getByRole('table', { name: 'AI services' });
}

/** One service's row in the services list, found by its row header. */
function serviceRow(serviceName) {
    const escaped = serviceName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return within(servicesTable()).getByRole('rowheader', { name: new RegExp(`^${escaped}`) }).closest('tr');
}

/** Opens a service's "More" menu with a press and returns the menu. */
function openMoreMenu(serviceName) {
    fireEvent.click(screen.getByRole('button', { name: `More actions for ${serviceName}` }));
    return screen.getByRole('menu', { name: `More actions for ${serviceName}` });
}

/** The original suite's `beforeEach` body, verbatim, for each suite to call. */
export function resetHarness() {
    vi.clearAllMocks();
    vi.useRealTimers();
    localStorage.clear();
    sessionStorage.clear();
    stubCallables();
}

export {
    CAPABILITIES,
    versionsFor,
    provider,
    PROVIDERS,
    REAL_SECRET,
    routingFor,
    stubCallables,
    renderInRouter,
    renderView,
    revealButton,
    servicesTable,
    serviceRow,
    openMoreMenu,
};
