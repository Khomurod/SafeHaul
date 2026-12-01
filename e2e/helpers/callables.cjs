// Answers a page's Cloud Functions callables at the network edge, as the
// Functions endpoint would, so a screen whose records come from a callable
// shows them in a build that cannot reach the server.
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'POST, OPTIONS',
};

/** Answers each named callable with `result`. */
async function serveCallables(page, callables) {
  for (const [name, result] of Object.entries(callables)) {
    await page.route(`**/${name}`, (route) => (route.request().method() === 'OPTIONS'
      ? route.fulfill({ status: 204, headers: CORS })
      : route.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify({ result }) })));
  }
}

/**
 * Two API keys as `listCompanyApiKeys` returns them: one on, with every
 * permission, and one turned off. Made up; the ids are not keys.
 */
const API_KEYS = Object.freeze({
  maxActiveKeys: 5,
  keys: [
    {
      keyId: '0123456789abcdef', name: 'Artificial TMS', prefix: 'shk_0123456789abcdef_…',
      scopes: ['applications:read', 'documents:read', 'ssn:read'], createdAt: '2026-10-01T15:00:00.000Z',
      createdByName: 'Artificial Admin', lastUsedAt: '2026-10-09T13:20:00.000Z', revokedAt: null,
    },
    {
      keyId: 'fedcba9876543210', name: 'Old payroll', prefix: 'shk_fedcba9876543210_…',
      scopes: ['applications:read'], createdAt: '2026-09-01T15:00:00.000Z',
      createdByName: 'Artificial Admin', lastUsedAt: null, revokedAt: '2026-10-05T12:00:00.000Z',
    },
  ],
});

/**
 * A company team as `listCompanyTeam` returns it: an admin, a recruiter with a
 * long name, and a membership whose sign-in account is gone. Made up.
 */
const teamMember = (over) => ({
  role: 'hr_user', status: 'active', profileMissing: false, repaired: false,
  duplicateMembershipCount: 0, ...over,
});
const TEAM_ROSTER = Object.freeze({
  companyId: 'e2e-company',
  members: [
    teamMember({ id: 'e2e-admin', name: 'Artificial Admin', email: 'admin@example.test', role: 'company_admin', membershipIds: ['m1'] }),
    teamMember({ id: 'e2e-recruiter', name: 'Maria-Annunziata Delacroix-Whitfield', email: 'maria.delacroix-whitfield@example.test', membershipIds: ['m2'] }),
    teamMember({ id: 'e2e-gone', name: 'Former Recruiter', email: 'former@example.test', status: 'auth_missing', membershipIds: ['m3'] }),
  ],
  invalidMemberships: [],
  repairedCount: 0,
});

/**
 * A company's opted-out numbers as `listSmsOptOuts` returns them: one a
 * recruiter added with a long reason, one from a STOP reply. Made up, in the
 * 555-01xx range kept for fiction.
 */
const SMS_OPT_OUTS = Object.freeze({
  entries: [
    {
      phone: '+15555550142', reason: 'Asked on a call not to be texted again, and to be called after 5 pm instead',
      source: 'team', addedBy: 'e2e-recruiter', addedByName: 'Maria-Annunziata Delacroix-Whitfield',
      addedAt: '2026-10-05T15:00:00.000Z',
    },
    {
      phone: '+15555550199', reason: 'STOP keyword', source: 'reply', addedBy: null, addedByName: null,
      addedAt: '2026-10-01T12:00:00.000Z',
    },
  ],
  total: 2,
  limit: 300,
  hasMore: false,
});

/**
 * The website leads as `listLandingLeads` returns them: a qualified lead with
 * long names and a message, a contact-only lead whose delivery failed, and one
 * from the Testing public site never sent. Every person, company and address is
 * made up.
 */
const WEBSITE_LEADS = Object.freeze({
  leads: [
    {
      id: 'lead-1', createdAt: '2026-10-21T15:05:00.000Z', fullName: 'Marisol Quintero-Abernathy',
      workEmail: 'marisol.quintero-abernathy@artificial-freight.example', phone: '(555) 010-2211',
      companyName: 'Artificial Freight Lines of the Southwest', companySize: '51-200', stage: 'qualified',
      message: 'We hire about ten drivers a month. Most start the paper application and never finish it. Can you show us the phone version?',
      sourceSite: 'safehaul.io', delivery: { status: 'delivered' },
    },
    {
      id: 'lead-2', createdAt: '2026-10-19T09:40:00.000Z', fullName: 'Dev Patel', workEmail: 'dev@example.test',
      stage: 'contact', delivery: { status: 'failed' },
    },
    {
      id: 'lead-3', createdAt: '2026-10-02T20:15:00.000Z', fullName: 'Ola Nordmann', workEmail: 'ola@example.test',
      companyName: 'Fjord Haulage', companySize: '1-10', stage: 'qualified', sourceSite: 'testing',
      delivery: { status: 'disabled' },
    },
  ],
});

/**
 * Three articles as `listBlogPosts` returns them, one with a long title and one
 * removed, with the editor's scores (the newest revised once, the removed one
 * from before the editor) and its figures and standing notes; and an empty run
 * ledger as `listBlogRuns` returns it. Made up.
 */
const BLOG_POSTS = Object.freeze({
  posts: [
    {
      id: '2026-10-23_industry-news', slug: 'hours-of-service-changes-before-the-winter-peak',
      title: 'Hours-of-service changes every dispatcher should know before the winter peak',
      publicationDate: '2026-10-23', status: 'published', score: 8.2, scoreBar: 7.5, revised: true,
    },
    {
      id: '2026-10-22_recruitment', slug: 'why-drivers-stay', title: 'Why drivers stay: five retention habits',
      publicationDate: '2026-10-22', status: 'published', score: 7.5, scoreBar: 7, revised: false,
    },
    {
      id: '2026-10-20_safehaul-education', slug: 'removed-article', title: 'An article that was removed',
      publicationDate: '2026-10-20', status: 'deleted', score: null, scoreBar: null, revised: false,
    },
  ],
  quality: {
    bar: 7.9, floor: 7, cap: 8.5, window: 10, average: 7.9, count: 2, previousAverage: 7.5,
    lessons: ["Don't open with a definition.", 'Cite the rule number and its effective date.', 'Put the deadline in the first paragraph.'],
    maxLessons: 20,
  },
});
const BLOG_RUNS = Object.freeze({ runs: [], truncated: false, unavailable: false, retentionDays: 30 });

/**
 * The blog's image sources as `listMediaProviders` returns them: Pexels with a
 * stored key (masked), Unsplash without one, and Openverse, which answers
 * without its optional token. Keys are never sent, only `********`.
 */
const imageSource = (id, displayName, priority, field, over) => ({
  id, displayName, priority, licenceName: null, licenceUrl: null, allowsHosting: false,
  attributionRequired: true, requiresCredential: true, configured: false,
  credentialFields: [{ description: `${displayName} key.`, configured: false, maskedValue: '********', ...field }],
  ...over,
});
const BLOG_IMAGE_SOURCES = Object.freeze({
  providers: [
    imageSource('pexels', 'Pexels', 1, { name: 'apiKey', label: 'API key', configured: true }, {
      licenceName: 'Pexels License', licenceUrl: 'https://www.pexels.com/license/', allowsHosting: true,
      attributionRequired: false, configured: true,
    }),
    imageSource('unsplash', 'Unsplash', 2, { name: 'accessKey', label: 'Access key' }, {
      licenceName: 'Unsplash License', licenceUrl: 'https://unsplash.com/license',
    }),
    imageSource('openverse', 'Openverse', 3, { name: 'accessToken', label: 'Access token (optional)' }, {
      requiresCredential: false, configured: true,
    }),
  ],
});

/**
 * `replaceArticleImages({ mode: 'check' })` as the server answers it: the older
 * articles whose picture was chosen the old way, the SafeHaul ones apart, and
 * which photo libraries have a key (Pexels, as `BLOG_IMAGE_SOURCES` says). Made up.
 */
const BLOG_OLD_PICTURES = Object.freeze({
  mode: 'check', done: false, remaining: 42, covers: 12, photos: 30, total: 120,
  libraries: { pexels: true, unsplash: false },
});

/**
 * Seven AI requests as `listAiTelemetry` returns them, for AI_PROVIDERS'
 * services and jobs: a licence read the first service answered; an article
 * Groq wrote while Google Gemini rested, and a PSP report it read after
 * Anthropic Claude was busy (both done by backup); an E-Doc page Mistral
 * refused; company paperwork three services failed (the longest service list);
 * a fact-check that refused its article; and a connection test from the Test
 * button. Made up.
 */
const aiRequest = (id, taskType, minute, over) => ({
  id, transactionId: `txn-${id}`, taskType, outcome: 'success', fallbackCount: 0, cooldownSkipped: 0,
  timestamp: `2026-11-30T${minute}:00.000Z`, attempts: [], ...over,
});
const turn = (providerId, attemptNumber, over = {}) => ({
  providerId, attemptNumber, status: 'attempted', success: true, model: 'model-a', latencyMs: 900, ...over,
});
const AI_TELEMETRY = Object.freeze({
  truncated: false,
  windowSize: 7,
  entries: [
    aiRequest('t1', 'cdl_extraction', '16:41', {
      providerId: 'anthropic', model: 'model-a', latencyMs: 3200, attemptedProviders: ['anthropic'],
      requiredCapabilities: ['vision', 'structured_json'], inputSummary: '1 image (image/jpeg), 6 structured fields requested',
      attempts: [turn('anthropic', 1, { latencyMs: 3100, schemaValid: true })],
    }),
    aiRequest('t2', 'article_generation', '16:38', {
      providerId: 'groq', latencyMs: 18400, cooldownSkipped: 1, attemptedProviders: ['groq'],
      attempts: [{ providerId: 'gemini', attemptNumber: 1, status: 'skipped', skipReason: 'cooldown', success: false }, turn('groq', 2)],
    }),
    aiRequest('t3', 'psp_report_extraction', '16:20', {
      providerId: 'groq', latencyMs: 6100, fallbackCount: 1, attemptedProviders: ['anthropic', 'groq'],
      requiredCapabilities: ['vision', 'structured_json'], inputSummary: '2 images (image/jpeg), 14 structured fields requested',
      attempts: [
        turn('anthropic', 1, { success: false, category: 'rate_limited', httpStatus: 429, nextProviderId: 'groq' }),
        turn('groq', 2),
      ],
    }),
    aiRequest('t4', 'edoc_field_placement', '15:55', {
      outcome: 'failure', category: 'provider_request_rejected', latencyMs: 812, attemptedProviders: ['mistral'],
      attempts: [turn('mistral', 1, { success: false, category: 'provider_request_rejected', httpStatus: 400, vendorCode: 'invalid_request_error' })],
    }),
    aiRequest('t5', 'application_document_extraction', '15:12', {
      outcome: 'failure', category: 'all_providers_failed', latencyMs: 70000, fallbackCount: 2,
      attemptedProviders: ['anthropic', 'mistral', 'groq'],
      attempts: [
        turn('anthropic', 1, { success: false, category: 'timeout', nextProviderId: 'mistral' }),
        turn('mistral', 2, { success: false, category: 'timeout', nextProviderId: 'groq' }),
        turn('groq', 3, { success: false, category: 'timeout' }),
      ],
    }),
    aiRequest('t6', 'article_fact_check', '12:00', {
      providerId: 'mistral', latencyMs: 15400, verdict: 'unsupported', attemptedProviders: ['mistral'],
      attempts: [turn('mistral', 1)],
    }),
    aiRequest('t7', 'health_check', '11:05', {
      trigger: 'manual', providerId: 'anthropic', latencyMs: 4200, inputSummary: '2 capability probes',
      attempts: [turn('anthropic', 1, { probe: 'Basic text' }), turn('anthropic', 2, { probe: 'Single image' })],
    }),
  ],
});

/**
 * What the More tab's two checks answer: `diagnoseAiModelPins` with one model
 * name Groq no longer offers and services it could not check; and both
 * generations of `diagnoseAiCredentialAccess`, the 1st refused OpenRouter's
 * key. Made up; no key, only the name of the secret that holds it.
 */
const modelNames = (providerId, displayName, status, pins = []) => ({ providerId, displayName, status, pins });
const AI_MODEL_NAMES = Object.freeze({
  providers: [
    modelNames('anthropic', 'Anthropic Claude', 'ok', [{ model: 'model-a', capabilities: ['text', 'structured_json', 'vision'], present: true }]),
    modelNames('groq', 'Groq', 'stale', [
      { model: 'made-up/photo-model-17b-16e-instruct', capabilities: ['vision', 'multi_image'], present: false },
      { model: 'made-up/text-model-20b', capabilities: ['text', 'structured_json'], present: true },
    ]),
    modelNames('mistral', 'Mistral', 'ok', [{ model: 'model-b', capabilities: ['text', 'vision'], present: true }]),
    modelNames('gemini', 'Google Gemini', 'unreachable'),
    modelNames('openrouter', 'OpenRouter', 'credential_error'),
    modelNames('cloudflare', 'Cloudflare Workers AI', 'unsupported'),
    modelNames('cerebras', 'Cerebras', 'unconfigured'),
  ],
  stalePins: 1,
  checkedCount: 3,
  uncheckedCount: 4,
  complete: false,
  generatedAt: '2026-11-30T16:45:00.000Z',
});
const keyAccess = (generation, serviceAccount, providers = [], counts = {}) => ({
  generation, runtime: { serviceAccount, source: 'metadata' }, providers, unreadableCount: 0, permissionDeniedCount: 0,
  summary: 'Made up.', checkedAt: '2026-11-30T16:45:00.000Z', ...counts,
});
const AI_KEY_ACCESS_V2 = Object.freeze(keyAccess('v2', 'artificial-compute@developer.gserviceaccount.com'));
const AI_KEY_ACCESS_V1 = Object.freeze(keyAccess('v1', 'artificial-project@appspot.gserviceaccount.com', [{
  providerId: 'openrouter',
  displayName: 'OpenRouter',
  secrets: [{
    field: 'apiKey', label: 'API key', secretId: 'SAFEHAUL_AI_OPENROUTER_APIKEY', exists: null, readable: false,
    reason: 'permission_denied',
  }],
}], { unreadableCount: 1, permissionDeniedCount: 1 }));

/**
 * Nine AI services as `listAiProviders` returns them, with the routing beside
 * them (`functions/ai/callables/list.js`): Anthropic Claude, Groq and Mistral
 * working (Groq's photos failing its last three tries, Mistral's last test
 * refused), Google Gemini resting, OpenRouter's key unreadable, four without a
 * key, Cloudflare unable to do any job; the default order puts Claude first;
 * the licence photo and the blog have their own orders. The services with
 * settings have them, as the registry declares. Made up; no key is ever sent,
 * only `********`.
 */
const PHOTOS = ['text', 'structured_json', 'vision', 'multi_image', 'long_context'];
const LONG_TEXT = ['text', 'structured_json', 'long_context'];
const CAPABILITY_LABELS = {
  text: 'Text generation', structured_json: 'Structured JSON output', vision: 'Image understanding',
  multi_image: 'Multiple images', long_context: 'Long context',
};
/** Where the registry lists each service, before any order is saved. */
const REGISTRY_PRIORITY = {
  gemini: 1, groq: 2, cloudflare: 3, mistral: 4, cerebras: 5, sambanova: 6, openrouter: 7, huggingface: 8, anthropic: 9,
};
const aiService = (id, displayName, capabilities, over = {}) => ({
  id, displayName, priority: REGISTRY_PRIORITY[id], rank: REGISTRY_PRIORITY[id], docsUrl: `https://example.test/${id}`,
  capabilities: capabilities.map((capability) => ({ id: capability, label: CAPABILITY_LABELS[capability] })),
  credentialFields: [{
    name: 'apiKey', label: 'API key', description: `${displayName} key.`, required: true, configured: true,
    maskedValue: '********',
  }],
  configFields: [], defaultModels: {}, resolvedModels: {}, configured: true, missingCredentials: [],
  unreadableCredentials: [], credentialAccess: 'ok', missingConfig: [], credentialSource: 'secret-manager',
  enabled: true, health: 'healthy', laneHealth: { text: 'healthy', vision: 'healthy' },
  laneFailures: { text: 0, vision: 0 }, consecutiveFailures: 0,
  cooldown: { active: false, until: null, reason: null }, lastTest: null, lastSuccessAt: null,
  ...over,
});
const noKey = (field) => ({
  configured: false, missingCredentials: ['apiKey'], credentialSource: null, health: 'unconfigured',
  credentialFields: [{ ...field, configured: false }],
});
const setting = (name, label, description, placeholder, value = '') => ({
  name, label, description, required: false, placeholder, value,
});
const MODEL_SETTINGS = [
  setting('textModel', 'Text model override', 'Model slug used for text tasks.', 'e.g. meta-llama/llama-3.3-70b-instruct'),
  setting('visionModel', 'Vision model override', 'Model slug used for image tasks.', 'e.g. meta-llama/llama-4-scout'),
];
const AI_SERVICES = [
  aiService('anthropic', 'Anthropic Claude', PHOTOS, { lastSuccessAt: '2026-11-30T16:40:00.000Z' }),
  aiService('gemini', 'Google Gemini', PHOTOS, {
    health: 'quota', cooldown: { active: true, until: Date.parse('2026-11-30T16:52:00Z'), reason: 'quota' },
  }),
  aiService('groq', 'Groq', PHOTOS, {
    health: 'degraded', laneHealth: { text: 'healthy', vision: 'degraded' }, laneFailures: { text: 0, vision: 3 },
    consecutiveFailures: 3,
  }),
  aiService('mistral', 'Mistral', PHOTOS, {
    lastTest: {
      at: '2026-11-30T15:10:00.000Z', success: false, category: 'provider_request_rejected',
      capabilities: [
        { id: 'text', label: 'Basic text', status: 'passed', message: 'Passed.' },
        {
          id: 'structured_json', label: 'Structured JSON', status: 'failed', category: 'provider_request_rejected',
          httpStatus: 400, vendorCode: 'invalid_request_error', message: 'The AI service rejected the request SafeHaul sent.',
        },
      ],
    },
  }),
  aiService('openrouter', 'OpenRouter', PHOTOS, {
    configured: false, credentialAccess: 'unreadable', unreadableCredentials: ['apiKey'], health: 'credential_error',
    configFields: MODEL_SETTINGS,
    // A key this runtime cannot read is not one it holds: the server lists it unconfigured.
    credentialFields: [{
      name: 'apiKey', label: 'API key', description: 'OpenRouter key.', required: true, configured: false,
      maskedValue: '********',
    }],
  }),
  aiService('cloudflare', 'Cloudflare Workers AI', ['text', 'structured_json'], {
    configFields: [setting('accountId', 'Account ID', 'Cloudflare account ID that owns the Workers AI binding.',
      '32-character hexadecimal account id')],
    missingConfig: ['accountId'],
  }),
  aiService('cerebras', 'Cerebras', LONG_TEXT),
  aiService('sambanova', 'SambaNova', LONG_TEXT),
  aiService('huggingface', 'Hugging Face', ['text', 'structured_json', 'vision', 'long_context'], {
    configFields: MODEL_SETTINGS,
  }),
].map((row, index) => ({
  ...row,
  ...(['cloudflare', 'cerebras', 'sambanova', 'huggingface'].includes(row.id) ? noKey(row.credentialFields[0]) : {}),
  rank: index + 1,
}));
const AI_ORDER = AI_SERVICES.map((row) => row.id);
const laneRow = (row, capable) => {
  let reason = null;
  if (!capable) reason = 'incapable';
  else if (row.credentialAccess === 'unreadable') reason = 'credential_error';
  else if (!row.configured) reason = 'unconfigured';
  else if (!row.enabled) reason = 'disabled';
  else if (row.cooldown.active) reason = 'cooldown';
  return { providerId: row.id, eligible: reason === null, reason, model: reason ? null : 'model-a' };
};
const SEES = AI_SERVICES.filter((row) => row.capabilities.some((capability) => capability.id === 'vision')).map((row) => row.id);
const READS_LONG = AI_SERVICES.filter((row) => row.capabilities.some((capability) => capability.id === 'long_context'))
  .map((row) => row.id);
const FIVE_PAGES = ['anthropic', 'gemini', 'mistral', 'openrouter'];
const OWN_ORDERS = { licence_photo: ['anthropic', 'mistral'], blog: ['gemini', 'groq', 'anthropic'] };
const aiJob = (id, label, description, taskTypes, needs, capabilities) => {
  const capable = needs === 'photos' ? SEES : READS_LONG;
  return {
    id, label, description, taskTypes, needs, capabilities, maxPages: needs === 'photos' ? 5 : 0,
    capableProviderIds: capable, maxPagesProviderIds: needs === 'photos' ? FIVE_PAGES : capable,
    ownOrder: OWN_ORDERS[id] || null, effectiveOrder: OWN_ORDERS[id] || AI_ORDER,
  };
};
const AI_PROVIDERS = Object.freeze({
  providers: AI_SERVICES,
  routing: {
    order: AI_ORDER,
    usingDefaultOrder: false,
    lanes: [
      { id: 'text', label: 'Text and structured output', description: '', providers: AI_SERVICES.map((row) => laneRow(row, true)) },
      { id: 'vision', label: 'Document images', description: '', providers: AI_SERVICES.map((row) => laneRow(row, SEES.includes(row.id))) },
    ],
    jobs: [
      aiJob('licence_photo', "Read a driver's licence photo",
        "CDL auto-fill in a driver's application, and a licence a carrier sends as photos.",
        ['cdl_extraction'], 'photos', ['vision', 'structured_json']),
      aiJob('reports', 'Import PSP and MVR reports',
        "An applicant's own PSP report or MVR, and one a carrier sends as photos.",
        ['psp_report_extraction', 'mvr_extraction'], 'photos', ['vision', 'structured_json']),
      aiJob('company_documents', 'Read company documents',
        "A carrier's attached paperwork read as text, and medical cards sent as photos.",
        ['application_document_extraction', 'medical_card_extraction'], 'photos',
        ['text', 'structured_json', 'long_context', 'vision']),
      aiJob('edoc_fields', 'Place fields in E-Docs', "The AI Field Assistant's signer-field placement on E-Doc pages.",
        ['edoc_field_placement'], 'photos', ['vision', 'structured_json']),
      aiJob('blog', 'Write daily blog articles', 'Writing, fact-checking and scoring News & Insights articles.',
        ['article_generation', 'article_fact_check', 'article_editor_review', 'capability_claim_check', 'topic_selection'], 'text',
        ['article_writing', 'structured_json', 'long_context', 'text']),
    ],
  },
  telemetry: [],
  generatedAt: '2026-11-30T16:41:00.000Z',
});

/**
 * The models of AI_PROVIDERS' services as `getAiModelVersions` returns them
 * (`functions/ai/callables/versions.js`): the services with a key checked this
 * morning, one with a text version that read the test licence wrong, and one
 * whose key cannot be read; the rest not set up. Made up.
 */
const versionLane = (id, models, extra = {}) => ({
  id, status: 'ok', suggested: null,
  models: models.map((model) => (typeof model === 'string' ? { id: model, result: 'passed' } : model)),
  ...extra,
});
const checkedRow = (id, displayName, lanes, extra = {}) => ({
  id, displayName, state: 'ready', account: null, checkedAt: '2026-11-30T09:25:00.000Z', reason: 'daily', lanes, ...extra,
});
const uncheckedRow = (id, displayName, state, lanes) => ({
  id, displayName, state, account: null, checkedAt: null, reason: null, lanes,
});
const AI_MODEL_VERSIONS = Object.freeze({
  autoSelect: true,
  running: false,
  lastRunAt: '2026-11-30T09:25:00.000Z',
  generatedAt: '2026-11-30T16:41:00.000Z',
  providers: [
    checkedRow('anthropic', 'Anthropic Claude', [
      versionLane('vision', ['claude-sonnet-5-5', 'claude-haiku-5-5']),
      versionLane('text', ['claude-sonnet-5-5', 'claude-haiku-5-5']),
    ], { reason: 'first' }),
    checkedRow('gemini', 'Google Gemini', [
      versionLane('vision', ['gemini-3.7-flash', { id: 'gemini-3.6-flash', result: 'busy' }]),
      versionLane('text', [{ id: 'gemini-3.5-flash-lite', result: 'misread' }], { status: 'failing' }),
    ]),
    checkedRow('groq', 'Groq', [
      versionLane('vision', ['qwen/qwen3.8-27b'], { status: 'unknown' }),
      versionLane('text', ['openai/gpt-oss-20b', 'openai/gpt-oss-120b']),
    ], { reason: 'failing' }),
    checkedRow('mistral', 'Mistral', [
      versionLane('vision', ['ministral-14b-2512', 'ministral-8b-2512']),
      versionLane('text', ['ministral-14b-2512', 'ministral-8b-2512', 'mistral-medium-latest']),
    ]),
    uncheckedRow('openrouter', 'OpenRouter', 'key_unreadable', [
      versionLane('vision', ['meta-llama/llama-4-scout'], { status: null }),
      versionLane('text', ['meta-llama/llama-3.3-70b-instruct'], { status: null }),
    ]),
    uncheckedRow('cloudflare', 'Cloudflare Workers AI', 'not_set_up', [
      versionLane('text', ['@cf/meta/llama-3.3-70b-instruct-fp8-fast'], { status: null }),
    ]),
    uncheckedRow('cerebras', 'Cerebras', 'not_set_up', [versionLane('text', ['gpt-oss-120b'], { status: null })]),
    uncheckedRow('sambanova', 'SambaNova', 'not_set_up', [versionLane('text', ['Meta-Llama-3.3-70B-Instruct'], { status: null })]),
    uncheckedRow('huggingface', 'Hugging Face', 'not_set_up', [
      versionLane('vision', ['meta-llama/Llama-4-Scout-17B-16E-Instruct'], { status: null }),
      versionLane('text', ['openai/gpt-oss-120b:fastest'], { status: null }),
    ]),
  ],
});

/**
 * What `testAiProvider` answers for a service whose every kind of work passes,
 * but for the several-photos read, which the vendor throttled. Made up.
 */
const AI_TEST_RESULT = Object.freeze({
  providerId: 'anthropic', success: false, model: 'claude-sonnet-5-5', latencyMs: 4200,
  message: 'Not verified: Multi-image vision. The vendor throttled the check rather than refusing the capability.',
  capabilities: [
    { id: 'text', label: 'Basic text', status: 'passed', message: 'Passed.' },
    { id: 'structured_json', label: 'Structured JSON', status: 'passed', message: 'Passed.' },
    { id: 'vision_single', label: 'Single-image vision', status: 'passed', message: 'Passed.' },
    {
      id: 'vision_multi', label: 'Multi-image vision', status: 'rate_limited', category: 'rate_limited',
      httpStatus: 429, message: 'The vendor throttled this check, so the capability was not tested.',
    },
  ],
});

/** What `setAiJobProviderOrder` answers once a job's order is saved. */
const AI_JOB_ORDER_SAVED = Object.freeze({
  jobId: 'reports', ownOrder: ['mistral', 'anthropic'], effectiveOrder: ['mistral', 'anthropic'], saved: true,
});

/**
 * Four rows as `listEnvironmentAndIntegrations` returns them: a configured
 * secret that needs a deployment (two status badges), a company credential
 * that can be edited, a missing optional value, and a CI secret that cannot be
 * read back. Every key and company is made up; values are always masked.
 */
const envEntry = (over) => ({
  category: 'infrastructure-security', integration: 'SafeHaul platform', scope: 'global',
  source: 'secret-manager', sensitivity: 'critical', description: 'A made-up configuration entry.',
  availability: 'server-runtime', requiresDeployment: false, optional: false,
  permissions: { revealable: true, editable: false, replaceable: false, addable: false, deletable: false, testable: false },
  restrictions: {
    edit: 'Managed by deployment', replace: 'Managed by deployment',
    add: 'Source does not support adding keys here', delete: 'Source does not support deletion',
  },
  maskedValue: '********', status: 'configured', statusResolvedBy: 'server', unavailableReason: null,
  companyId: null, companyName: null, lastUpdated: null, updatedBy: null,
  ...over,
});
const ENVIRONMENT_INVENTORY = Object.freeze({
  generatedAt: 1, companyError: null, recentActivity: [],
  entries: [
    envEntry({
      id: 'secret-manager:ARTIFICIAL_ENCRYPTION_MASTER_KEY', key: 'ARTIFICIAL_ENCRYPTION_MASTER_KEY',
      displayName: 'Artificial encryption master key', requiresDeployment: true,
    }),
    envEntry({
      id: 'company:co-north:sms_provider:clientSecret', key: 'clientSecret', displayName: 'SMS provider client secret',
      category: 'company-integration', integration: 'SMS provider', scope: 'company', companyId: 'co-north',
      companyName: 'Northern Plains Refrigerated Transport', source: 'firestore-encrypted', availability: 'firestore-encrypted',
      permissions: { revealable: true, editable: true, replaceable: true, addable: false, deletable: true, testable: false },
      restrictions: { edit: null, replace: null, add: 'Source does not support adding keys here', delete: null },
      lastUpdated: Date.parse('2026-10-20T15:00:00Z'), updatedBy: 'artificial.admin@example.test',
    }),
    envEntry({
      id: 'functions-env:ARTIFICIAL_OPTIONAL_WEBHOOK_URL', key: 'ARTIFICIAL_OPTIONAL_WEBHOOK_URL',
      displayName: 'Artificial optional webhook URL', category: 'functions-env', source: 'functions-env',
      sensitivity: 'internal', status: 'missing', optional: true,
      permissions: { revealable: false, editable: false, replaceable: false, addable: false, deletable: false, testable: false },
    }),
    envEntry({
      id: 'github-actions-secret:ARTIFICIAL_CI_TOKEN', key: 'ARTIFICIAL_CI_TOKEN', displayName: 'Artificial CI token',
      category: 'github-actions', source: 'github-actions-secret', availability: 'not-retrievable', status: 'unknown',
      permissions: { revealable: false, editable: false, replaceable: false, addable: false, deletable: false, testable: false },
    }),
  ],
});

module.exports = {
  AI_JOB_ORDER_SAVED, AI_KEY_ACCESS_V1, AI_KEY_ACCESS_V2, AI_MODEL_NAMES, AI_MODEL_VERSIONS, AI_PROVIDERS, AI_TELEMETRY,
  AI_TEST_RESULT, API_KEYS, BLOG_IMAGE_SOURCES, BLOG_OLD_PICTURES, BLOG_POSTS, BLOG_RUNS, ENVIRONMENT_INVENTORY,
  SMS_OPT_OUTS, TEAM_ROSTER, WEBSITE_LEADS, serveCallables,
};
