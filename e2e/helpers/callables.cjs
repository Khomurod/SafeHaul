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
 * removed, and an empty run ledger as `listBlogRuns` returns it. Made up.
 */
const BLOG_POSTS = Object.freeze({
  posts: [
    {
      id: '2026-10-23_industry-news', slug: 'hours-of-service-changes-before-the-winter-peak',
      title: 'Hours-of-service changes every dispatcher should know before the winter peak',
      publicationDate: '2026-10-23', status: 'published',
    },
    {
      id: '2026-10-22_recruitment', slug: 'why-drivers-stay', title: 'Why drivers stay: five retention habits',
      publicationDate: '2026-10-22', status: 'published',
    },
    {
      id: '2026-10-20_safehaul-education', slug: 'removed-article', title: 'An article that was removed',
      publicationDate: '2026-10-20', status: 'deleted',
    },
  ],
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
 * Three AI transactions as `listAiTelemetry` returns them: a CDL read that
 * needed two fallbacks, an E-Doc analysis the vendor refused (the longest
 * outcome label), and a fact-check that refused an article. Made up.
 */
const AI_TELEMETRY = Object.freeze({
  truncated: false,
  windowSize: 3,
  entries: [
    {
      id: 't1', transactionId: 'txn-cdl', taskType: 'cdl_extraction', providerId: 'groq', model: 'qwen/qwen3.6-27b',
      outcome: 'success', latencyMs: 2992, fallbackCount: 2, timestamp: '2026-10-21T15:14:00.000Z', attempts: [],
    },
    {
      id: 't2', transactionId: 'txn-edoc', taskType: 'edoc_field_placement', providerId: 'gemini', model: 'gemini-3.7-flash',
      outcome: 'failure', category: 'provider_request_rejected', latencyMs: 812, fallbackCount: 3,
      timestamp: '2026-10-21T14:02:00.000Z', attempts: [],
    },
    {
      id: 't3', transactionId: 'txn-check', taskType: 'article_fact_check', providerId: 'mistral', model: 'mistral-large-latest',
      outcome: 'success', verdict: 'unsupported', latencyMs: 15400, fallbackCount: 0,
      timestamp: '2026-10-21T12:00:00.000Z', attempts: [],
    },
  ],
});

/**
 * Nine AI services as `listAiProviders` returns them, with the routing beside
 * them (`functions/ai/callables/list.js`): Anthropic Claude, Groq and Mistral
 * working, Google Gemini resting, OpenRouter's key unreadable, four without a
 * key; the default order puts Claude first; the licence photo and the blog have
 * their own orders. Made up; no key is ever sent, only `********`.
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
const AI_SERVICES = [
  aiService('anthropic', 'Anthropic Claude', PHOTOS),
  aiService('gemini', 'Google Gemini', PHOTOS, {
    health: 'quota', cooldown: { active: true, until: Date.parse('2026-11-30T16:52:00Z'), reason: 'quota' },
  }),
  aiService('groq', 'Groq', PHOTOS),
  aiService('mistral', 'Mistral', PHOTOS),
  aiService('openrouter', 'OpenRouter', PHOTOS, {
    configured: false, credentialAccess: 'unreadable', unreadableCredentials: ['apiKey'], health: 'credential_error',
  }),
  aiService('cloudflare', 'Cloudflare Workers AI', ['text', 'structured_json']),
  aiService('cerebras', 'Cerebras', LONG_TEXT),
  aiService('sambanova', 'SambaNova', LONG_TEXT),
  aiService('huggingface', 'Hugging Face', ['text', 'structured_json', 'vision', 'long_context']),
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
      aiJob('blog', 'Write daily blog articles', 'Writing and fact-checking News & Insights articles.',
        ['article_generation', 'article_fact_check', 'capability_claim_check', 'topic_selection'], 'text',
        ['article_writing', 'structured_json', 'long_context', 'text']),
    ],
  },
  telemetry: [],
  generatedAt: '2026-11-30T16:41:00.000Z',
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
  AI_JOB_ORDER_SAVED, AI_PROVIDERS, AI_TELEMETRY, API_KEYS, BLOG_IMAGE_SOURCES, BLOG_POSTS, BLOG_RUNS, ENVIRONMENT_INVENTORY,
  SMS_OPT_OUTS, TEAM_ROSTER, WEBSITE_LEADS, serveCallables,
};
