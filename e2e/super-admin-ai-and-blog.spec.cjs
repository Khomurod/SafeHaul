// Browser coverage for the two new Super Admin views: "AI Integrations" and
// "Blog Posts".
//
// Under `VITE_E2E_TEST_MODE=1` the app is pointed at a placeholder Firebase
// project and Firestore is deliberately unreachable, so the list callables
// cannot succeed unless a test answers them. What is reachable without that —
// and what the first tests assert — is the pages themselves: navigation,
// headings, the security notice, the announced load failure with a working
// retry, keyboard operability, axe, and the absence of horizontal overflow at
// four widths.
//
// AI Integrations' four tabs are seen with their lists answered at the network
// edge (`helpers/callables.cjs`: `AI_PROVIDERS`, with `routing.jobs`,
// `AI_MODEL_VERSIONS`, `AI_TELEMETRY` and the More checks' answers), so the
// jobs, the default order, a job's own order, every service's row or card, its
// More menu and its Test, the log's requests, its filters and a request's
// details, and both checks' answers are seen at real widths, by axe and from
// the keyboard, and a change is sent as a person would send it; the request is
// checked, not the server. So are the blog's articles with the editor's scores,
// bar and standing notes (`BLOG_POSTS`), its image sources and its older
// articles' count (`BLOG_OLD_PICTURES`), up to the confirmation. Everything else
// row-level (masking, one-at-a-time Show, the 30-second auto-hide,
// typed-confirmation delete, re-authentication, every editor rule, blog
// deletion and focus restoration) is proven by the
// `AiIntegrationsView.contract.*` and `BlogPostsView.contract.*` suites, which
// can supply rows deterministically.
const { test, expect } = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;
const {
  AI_JOB_ORDER_SAVED, AI_KEY_ACCESS_V1, AI_KEY_ACCESS_V2, AI_MODEL_NAMES, AI_MODEL_VERSIONS, AI_PROVIDERS,
  AI_TELEMETRY, AI_TEST_RESULT, BLOG_IMAGE_SOURCES, BLOG_OLD_PICTURES, BLOG_POSTS, BLOG_RUNS, serveCallables,
} = require('./helpers/callables.cjs');

const SUPER_ADMIN_URL = '/super-admin?e2eAuth=super_admin';

async function openView(page, navLabel, heading) {
  await page.goto(SUPER_ADMIN_URL);
  await expect(page.getByRole('heading', { name: 'Super Admin', level: 1 })).toBeVisible({ timeout: 20_000 });
  await page
    .getByRole('navigation', { name: 'Super Admin sections' })
    .getByRole('button', { name: navLabel })
    .click();
  await expect(page.getByRole('heading', { name: heading, level: 2 })).toBeVisible({ timeout: 20_000 });
}

const openAi = (page) => openView(page, 'AI Integrations', 'AI Integrations');
const openBlog = (page) => openView(page, 'Blog Posts', 'Blog Posts');

async function expectNoHorizontalOverflow(page, label) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(scrollWidth, `${label}: horizontal overflow`).toBeLessThanOrEqual(clientWidth + 1);
}

const WIDTHS = [
  { width: 1440, height: 900, label: '1440' },
  { width: 1024, height: 768, label: '1024' },
  { width: 768, height: 1024, label: '768' },
  { width: 412, height: 915, label: '412' },
];

test.describe('Super Admin AI Integrations', () => {
  test.describe.configure({ timeout: 120_000 });

  test('is reachable from the Super Admin navigation', async ({ page }) => {
    await openAi(page);
    await expect(page.getByRole('heading', { name: 'AI Integrations', level: 2 })).toBeVisible();
  });

  test('does not introduce a second page-level h1', async ({ page }) => {
    await openAi(page);
    // The Super Admin masthead owns the single h1.
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  });

  test('says how keys are protected on More, beside the key check', async ({ page }) => {
    await openAi(page);
    await page.getByRole('tab', { name: 'More' }).click();
    await expect(page.getByRole('heading', { name: 'How keys are protected' })).toBeVisible();
    await expect(page.getByText(/Show reveals one key at a time, after a recent sign-in/)).toBeVisible();
    await expect(page.getByText(/hides again after 30 seconds/)).toBeVisible();
    await expect(page.getByText(/work without a deployment/)).toBeVisible();
  });

  test('opens on Jobs, under a title that says what the page is for', async ({ page }) => {
    await openAi(page);
    await expect(page.getByText('Choose which AI service does each job, and in what order.', { exact: false })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Jobs' })).toHaveAttribute('aria-selected', 'true');
    // Counters for an unloaded list would read as facts; there are none.
    await expect(page.getByLabel('AI provider summary')).toHaveCount(0);
  });

  test('leaves the blog image sources to Blog Posts, and links there', async ({ page }) => {
    await openAi(page);
    await page.getByRole('tab', { name: 'Services' }).click();
    // The section used to sit under the services.
    await expect(page.getByRole('table', { name: 'AI services' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Research & Media' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Image sources' })).toHaveCount(0);

    await page.getByRole('tab', { name: 'More' }).click();
    await expect(page.getByText('Image sources for the blog are now in Blog Posts.')).toBeVisible();
    await page.getByRole('link', { name: 'Open Blog Posts' }).click();
    await expect(page.getByRole('heading', { name: 'Blog Posts', level: 2 })).toBeVisible({ timeout: 20_000 });
    await expect(page).toHaveURL(/\/super-admin\/blog-posts\?e2eAuth=super_admin$/);
  });

  test('announces the load failure and offers a retry when the backend is unreachable', async ({ page }) => {
    await openAi(page);
    const retry = page.getByRole('button', { name: /Try again/i });
    await expect(retry.first()).toBeVisible({ timeout: 60_000 });
    await retry.first().click();
    // Retrying must not blank the page or throw.
    await expect(page.getByRole('heading', { name: 'AI Integrations', level: 2 })).toBeVisible();
  });

  test('offers no order to change when the list could not load', async ({ page }) => {
    await openAi(page);
    await expect(page.getByRole('button', { name: /Try again/i }).first())
      .toBeVisible({ timeout: 60_000 });

    // The order editors are what write routing configuration. With no list
    // there is nothing to order, and a live Save would let an operator store
    // an order they were never shown. They must be absent, not empty.
    await expect(page.getByRole('list', { name: 'Default order' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Edit default order|Change order/ })).toHaveCount(0);
    await expect(page.getByText(/jobs are working/)).toHaveCount(0);
  });

  test('never renders anything resembling a credential', async ({ page }) => {
    await openAi(page);
    const body = await page.locator('body').innerText();
    // No provider token prefixes, and no bearer header, may appear on a page
    // that has not performed an audited reveal.
    expect(body).not.toMatch(/\b(gsk_|sk-|hf_|csk-|ghp_)/);
    expect(body).not.toMatch(/Bearer\s+\S/);
  });

  test('splits Jobs, Services, Log and More into a keyboard-operable tablist', async ({ page }) => {
    await openAi(page);

    const tablist = page.getByRole('tablist', { name: 'AI Integrations sections' });
    await expect(tablist).toBeVisible();
    await expect(tablist.getByRole('tab')).toHaveText(['Jobs', 'Services', 'Log', 'More']);

    const jobs = page.getByRole('tab', { name: 'Jobs' });
    const services = page.getByRole('tab', { name: 'Services' });
    await expect(jobs).toHaveAttribute('aria-selected', 'true');

    // Roving focus: a tablist must answer arrow keys, not only clicks. jsdom
    // cannot prove this — focus and key handling are browser behaviour.
    await jobs.focus();
    await page.keyboard.press('ArrowRight');
    await expect(services).toHaveAttribute('aria-selected', 'true');
    await expect(services).toBeFocused();
    await page.keyboard.press('End');
    await expect(page.getByRole('tab', { name: 'More' })).toBeFocused();
  });

  test('offers the log filters an operator actually reaches for', async ({ page }) => {
    await openAi(page);
    await page.getByRole('tab', { name: 'Log' }).click();

    const results = page.getByRole('group', { name: 'Result' });
    for (const label of ['All', 'Done', 'Done by backup', 'Failed']) {
      await expect(results.getByRole('button', { name: label, exact: true })).toBeVisible();
    }
    await expect(page.getByRole('searchbox', { name: 'Search the log' })).toBeVisible();
    await page.getByRole('button', { name: 'Filters' }).click();
    await expect(page.getByRole('combobox', { name: 'Job' })).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Service' })).toBeVisible();
    await expect(page.getByLabel('From')).toBeVisible();
    // Exactly: the table's region says "Scroll horizontally to view…".
    await expect(page.getByLabel('To', { exact: true })).toBeVisible();
    // Nothing answers here: the read's failure, with Retry, never "no requests".
    await expect(page.getByText('The AI log could not be loaded.')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(/No AI requests/)).toHaveCount(0);
  });

  for (const { width, height, label } of WIDTHS) {
    test(`shows the logs table without horizontal overflow at ${label}px`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openAi(page);
      await page.getByRole('tab', { name: 'Log' }).click();
      await expect(page.getByRole('tab', { name: 'Log' })).toHaveAttribute('aria-selected', 'true');
      await expectNoHorizontalOverflow(page, `AI Logs @ ${label}`);
    });
  }

  test('@a11y the Log tab has no serious or critical axe violations', async ({ page }) => {
    await openAi(page);
    await page.getByRole('tab', { name: 'Log' }).click();
    const results = await new AxeBuilder({ page }).analyze();
    const blocking = results.violations.filter((violation) => ['serious', 'critical'].includes(violation.impact));
    expect(blocking.map((violation) => `${violation.id}: ${violation.help}`)).toEqual([]);
  });

  test('is operable by keyboard from the navigation', async ({ page }) => {
    await page.goto(SUPER_ADMIN_URL);
    await expect(page.getByRole('heading', { name: 'Super Admin', level: 1 })).toBeVisible({ timeout: 20_000 });

    const navButton = page
      .getByRole('navigation', { name: 'Super Admin sections' })
      .getByRole('button', { name: 'AI Integrations' });
    await navButton.focus();
    await expect(navButton).toBeFocused();
    await page.keyboard.press('Enter');

    await expect(page.getByRole('heading', { name: 'AI Integrations', level: 2 })).toBeVisible({ timeout: 20_000 });
  });

  for (const { width, height, label } of WIDTHS) {
    test(`has no horizontal overflow at ${label}px`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openAi(page);
      await expectNoHorizontalOverflow(page, `AI Integrations @ ${label}`);
    });
  }

  test('@a11y has no serious or critical axe violations', async ({ page }) => {
    await openAi(page);
    const results = await new AxeBuilder({ page }).analyze();
    const blocking = results.violations.filter((violation) => ['serious', 'critical'].includes(violation.impact));
    expect(blocking.map((violation) => `${violation.id}: ${violation.help}`)).toEqual([]);
  });
});

test.describe('Super Admin AI Integrations: the Jobs tab', () => {
  test.describe.configure({ timeout: 120_000 });

  async function openJobs(page) {
    await serveCallables(page, { listAiProviders: AI_PROVIDERS, setAiJobProviderOrder: AI_JOB_ORDER_SAVED });
    await openAi(page);
    await expect(page.getByRole('list', { name: 'Default order' })).toBeVisible({ timeout: 30_000 });
  }

  test('shows each job, its order and who answers first @mobile', async ({ page }) => {
    await openJobs(page);
    await expect(page.getByText('All 5 jobs are working.')).toBeVisible();
    await expect(page.getByRole('list', { name: 'Default order' }).getByRole('listitem')).toHaveCount(5);
    await expect(page.getByRole('article')).toHaveCount(5);

    const licence = page.getByRole('article', { name: "Read a driver's licence photo" });
    await expect(licence.getByText('Own order')).toBeVisible();
    await expect(licence.getByText('Anthropic Claude answers first.')).toBeVisible();
    await expect(licence.getByRole('list', { name: "Order for Read a driver's licence photo" }).getByRole('listitem'))
      .toHaveCount(2);
    await expectNoHorizontalOverflow(page, 'AI Jobs');
  });

  test('gives a job its own order from the keyboard and saves it @mobile', async ({ page }) => {
    await openJobs(page);
    const card = page.getByRole('article', { name: 'Import PSP and MVR reports' });
    const change = card.getByRole('button', { name: 'Change order for Import PSP and MVR reports' });
    await change.focus();
    await page.keyboard.press('Enter');

    // Focus lands on the order the job follows; the arrow keys choose.
    const useDefault = card.getByRole('radio', { name: /Use the default order/ });
    await expect(useDefault).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(card.getByRole('radio', { name: /Give this job its own order/ })).toBeChecked();
    await expect(card.getByText('Only these services will be tried for this job.')).toBeVisible();

    // Every editor control is a real target on a phone as on a desktop.
    const moveUp = card.getByRole('button', { name: 'Move Groq up' });
    const box = await moveUp.boundingBox();
    expect(Math.round(box.height)).toBeGreaterThanOrEqual(page.viewportSize().width < 768 ? 44 : 36);

    await moveUp.focus();
    await page.keyboard.press('Enter');
    await expect(moveUp).toBeFocused();
    await card.getByRole('button', { name: 'Remove OpenRouter' }).click();

    const saved = page.waitForRequest('**/setAiJobProviderOrder');
    await card.getByRole('button', { name: 'Save', exact: true }).click();
    const request = await saved;
    expect(request.postDataJSON().data).toEqual({
      jobId: 'reports', providerIds: ['anthropic', 'groq', 'gemini', 'mistral'],
    });
    // Closed on the list read back, with focus back on "Change order".
    await expect(change).toBeFocused();
    await expectNoHorizontalOverflow(page, 'AI Jobs after a save');
  });

  test('reorders the default order without a pointer, and cancels back @mobile', async ({ page }) => {
    await openJobs(page);
    const edit = page.getByRole('button', { name: 'Edit default order' });
    await edit.focus();
    await page.keyboard.press('Enter');

    const rows = page.getByRole('list', { name: 'Default order, editing' }).getByRole('listitem');
    await expect(rows).toHaveCount(5);
    await expect(page.getByRole('button', { name: 'Move Anthropic Claude down' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(rows.first()).toContainText('Google Gemini');
    await expect(page.getByText('Unsaved changes')).toBeVisible();

    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(edit).toBeFocused();
    await expect(page.getByRole('list', { name: 'Default order' }).getByRole('listitem').first())
      .toContainText('Anthropic Claude');
  });

  for (const { width, height, label } of WIDTHS) {
    test(`shows the jobs and an open editor without horizontal overflow at ${label}px`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openJobs(page);
      await expectNoHorizontalOverflow(page, `AI Jobs @ ${label}`);
      await page.getByRole('button', { name: 'Change order for Write daily blog articles' }).click();
      await expect(page.getByRole('list', { name: 'Own order for Write daily blog articles, editing' })).toBeVisible();
      await expectNoHorizontalOverflow(page, `AI Jobs editor @ ${label}`);
    });
  }

  test('@a11y the jobs, with a job\'s editor open, have no serious or critical axe violations', async ({ page }) => {
    await openJobs(page);
    await page.getByRole('button', { name: 'Change order for Write daily blog articles' }).click();
    await expect(page.getByRole('combobox', { name: 'Add a service' })).toBeVisible();
    const results = await new AxeBuilder({ page }).analyze();
    const blocking = results.violations.filter((violation) => ['serious', 'critical'].includes(violation.impact));
    expect(blocking.map((violation) => `${violation.id}: ${violation.help}`)).toEqual([]);
  });
});

test.describe('Super Admin AI Integrations: the Services tab', () => {
  test.describe.configure({ timeout: 120_000 });

  async function openServices(page, extra = {}) {
    await serveCallables(page, { listAiProviders: AI_PROVIDERS, getAiModelVersions: AI_MODEL_VERSIONS, ...extra });
    await openAi(page);
    await page.getByRole('tab', { name: 'Services' }).click();
    await expect(page.getByRole('table', { name: 'AI services' }).getByText('Cloudflare Workers AI'))
      .toBeVisible({ timeout: 30_000 });
  }

  /** One service's row, or its card on a phone. */
  const serviceRow = (page, name) => page.getByRole('table', { name: 'AI services' }).getByRole('row')
    .filter({ has: page.getByRole('rowheader', { name: new RegExp(`^${name}`) }) });

  test('lists every service with what it can do, whether it works, and its controls @mobile', async ({ page }) => {
    await openServices(page);
    const phone = page.viewportSize().width < 768;
    await expect(page.getByRole('table', { name: 'AI services' }).getByRole('rowheader')).toHaveCount(9);

    const claude = serviceRow(page, 'Anthropic Claude');
    await expect(claude.getByText('Working', { exact: true })).toBeVisible();
    await expect(claude.getByText('********', { exact: true })).toBeVisible();
    await expect(claude.getByRole('switch', { name: 'Use Anthropic Claude' })).toHaveAttribute('aria-checked', 'true');
    // Every control is a real target: 44px on a phone, 36px in a desktop row.
    for (const name of ['Show Anthropic Claude key', 'Test Anthropic Claude', 'Replace key for Anthropic Claude', 'More actions for Anthropic Claude']) {
      const box = await claude.getByRole('button', { name }).boundingBox();
      expect(Math.round(box.height), name).toBeGreaterThanOrEqual(phone ? 44 : 36);
    }

    await expect(serviceRow(page, 'Google Gemini').getByText(/^Resting until/)).toBeVisible();
    await expect(serviceRow(page, 'Groq').getByText('Photos failed the last 3 tries. Text works.')).toBeVisible();
    await expect(serviceRow(page, 'OpenRouter').getByText("Key can't be read")).toBeVisible();
    // A stored failed test, under its service: a row of its own in a table, a line of the card on a phone.
    await expect(page.getByRole('table', { name: 'AI services' })
      .getByText(/^Last test, .*: short text passed; SafeHaul's answer format failed \(HTTP 400 · invalid_request_error\)\.$/))
      .toBeVisible();

    // A service without a key is calm, and has one thing to do.
    const cerebras = serviceRow(page, 'Cerebras');
    await expect(cerebras.getByText('Not set up')).toBeVisible();
    await expect(cerebras.getByRole('switch')).toHaveCount(0);
    await expect(cerebras.getByRole('button')).toHaveText(['Add key for Cerebras']);
    // One no job can use says why, and offers nothing.
    const cloudflare = serviceRow(page, 'Cloudflare Workers AI');
    await expect(cloudflare.getByText("Can't do SafeHaul's work")).toBeVisible();
    await expect(cloudflare.getByText("It can't read photos or long texts.")).toBeVisible();
    await expect(cloudflare.getByRole('button')).toHaveCount(0);

    // The models of the five services with a key, under one switch that is on.
    const models = page.getByRole('region', { name: 'Models' });
    await expect(models.getByRole('article')).toHaveCount(5);
    await expect(models.getByRole('switch', { name: 'Pick the newest version automatically' }))
      .toHaveAttribute('aria-checked', 'true');
    await expectNoHorizontalOverflow(page, 'AI Services');
  });

  test('opens a service\'s More menu from the keyboard and gives the focus back @mobile', async ({ page }) => {
    await openServices(page);
    const more = page.getByRole('button', { name: 'More actions for OpenRouter' });
    await more.focus();
    await page.keyboard.press('Enter');

    const menu = page.getByRole('menu', { name: 'More actions for OpenRouter' });
    await expect(menu.getByRole('menuitem', { name: 'Settings' })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    const remove = menu.getByRole('menuitem', { name: 'Delete key' });
    await expect(remove).toBeFocused();
    const box = await remove.boundingBox();
    expect(Math.round(box.height)).toBeGreaterThanOrEqual(page.viewportSize().width < 768 ? 44 : 36);
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(more).toBeFocused();

    // Delete key asks first, and the question gives the focus back to More.
    await page.keyboard.press('ArrowUp');
    await expect(remove).toBeFocused();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Delete the OpenRouter key?' });
    await expect(dialog.getByRole('button', { name: 'Keep key' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(more).toBeFocused();
  });

  test('leaves a More menu with Tab, on to what follows its trigger', async ({ page }) => {
    await openServices(page);
    await page.getByRole('button', { name: 'More actions for OpenRouter' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menu')).toBeVisible();

    await page.keyboard.press('Tab');

    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Add key for Cerebras' })).toBeFocused();
  });

  test('tests a service and says what each kind of work did @mobile', async ({ page }) => {
    await openServices(page, { testAiProvider: AI_TEST_RESULT });

    const sent = page.waitForRequest('**/testAiProvider');
    await page.getByRole('button', { name: 'Test Anthropic Claude' }).click();

    expect((await sent).postDataJSON().data).toEqual({ providerId: 'anthropic' });
    await expect(page.getByText(new RegExp(
      "^Tested at \\d{1,2}:\\d{2} (AM|PM): short text passed; SafeHaul's answer format passed; one photo passed; "
      + 'several photos not checked, the service was busy\\.$',
    ))).toBeVisible();
    await expectNoHorizontalOverflow(page, 'AI Services after a test');
  });

  test('turns a service off with its switch @mobile', async ({ page }) => {
    await openServices(page, { setAiProviderEnabled: { providerId: 'groq', enabled: false } });

    const sent = page.waitForRequest('**/setAiProviderEnabled');
    await page.getByRole('switch', { name: 'Use Groq' }).click();

    expect((await sent).postDataJSON().data).toEqual({ providerId: 'groq', enabled: false });
  });

  test('changes a service\'s settings from its More menu', async ({ page }) => {
    await openServices(page, { updateAiProviderConfig: { providerId: 'openrouter', settings: {} } });
    await page.getByRole('button', { name: 'More actions for OpenRouter' }).click();
    await page.getByRole('menuitem', { name: 'Settings' }).click();

    const dialog = page.getByRole('dialog', { name: 'OpenRouter settings' });
    const textModel = dialog.getByLabel('Text model override');
    await expect(textModel).toBeFocused();
    await textModel.fill('meta-llama/llama-3.3-70b-instruct');
    const sent = page.waitForRequest('**/updateAiProviderConfig');
    await dialog.getByRole('button', { name: 'Save settings' }).click();

    expect((await sent).postDataJSON().data).toEqual({
      providerId: 'openrouter', settings: { textModel: 'meta-llama/llama-3.3-70b-instruct' },
    });
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'More actions for OpenRouter' })).toBeFocused();
  });

  for (const { width, height, label } of WIDTHS) {
    test(`shows the services, a menu and a dialog without horizontal overflow at ${label}px`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openServices(page);
      await expectNoHorizontalOverflow(page, `AI Services @ ${label}`);
      await page.getByRole('button', { name: 'More actions for OpenRouter' }).click();
      await expect(page.getByRole('menu')).toBeVisible();
      await expectNoHorizontalOverflow(page, `AI Services menu @ ${label}`);
      await page.getByRole('menuitem', { name: 'Settings' }).click();
      await expect(page.getByRole('dialog', { name: 'OpenRouter settings' })).toBeVisible();
      await expectNoHorizontalOverflow(page, `AI Services settings @ ${label}`);
    });
  }

  test('@a11y the services, with a menu open, have no serious or critical axe violations', async ({ page }) => {
    await openServices(page);
    const blocking = async () => (await new AxeBuilder({ page }).analyze()).violations
      .filter((violation) => ['serious', 'critical'].includes(violation.impact))
      .map((violation) => `${violation.id}: ${violation.help}`);
    expect(await blocking()).toEqual([]);

    await page.getByRole('button', { name: 'More actions for OpenRouter' }).click();
    await expect(page.getByRole('menu')).toBeVisible();
    expect(await blocking()).toEqual([]);
  });
});

test.describe('Super Admin AI Integrations: the Log tab', () => {
  test.describe.configure({ timeout: 120_000 });

  const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const requests = (page) => page.getByRole('table', { name: 'AI requests' });
  /** A request's row, or its card on a phone, by the start of its name: its job, its step, its result. */
  const request = (page, name) => requests(page).getByRole('row', { name: new RegExp(`^${escape(name)}`) });

  /**
   * The next read of the log that asks for `matches`. The stand-in server
   * answers every read alike, so an earlier read still on its way must not be
   * mistaken for this one.
   */
  const readAsking = (page, matches) => page.waitForRequest((sent) => sent.url().endsWith('/listAiTelemetry')
    && sent.method() === 'POST' && matches(sent.postDataJSON()?.data || {}));

  async function openLog(page) {
    await serveCallables(page, { listAiProviders: AI_PROVIDERS, listAiTelemetry: AI_TELEMETRY });
    await openAi(page);
    await page.getByRole('tab', { name: 'Log' }).click();
    await expect(requests(page).getByText('Anthropic Claude, Mistral, then Groq')).toBeVisible({ timeout: 30_000 });
  }

  test('lists each request with its time, job, service, result and how long it took @mobile', async ({ page }) => {
    await openLog(page);
    await expect(requests(page).getByRole('rowheader')).toHaveCount(7);

    const licence = request(page, "Read a driver's licence photo, Done");
    await expect(licence.getByText(/^Nov 30, 2026, \d{2}:\d{2} (AM|PM)$/)).toBeVisible();
    await expect(licence.getByText('Anthropic Claude', { exact: true })).toBeVisible();
    await expect(licence.getByText('3.2s')).toBeVisible();

    const article = request(page, 'Write daily blog articles, Writing an article, Done by backup');
    await expect(article.getByText('Google Gemini: resting. Groq answered.')).toBeVisible();
    const report = request(page, 'Import PSP and MVR reports, Reading a PSP report, Done by backup');
    await expect(report.getByText('Anthropic Claude, then Groq')).toBeVisible();
    await expect(report.getByText('Anthropic Claude: too many requests. Groq answered.')).toBeVisible();

    await expect(request(page, 'Place fields in E-Docs, Failed').getByText('Refused by the service.')).toBeVisible();
    await expect(request(page, "Read company documents, Reading a driver's paperwork, Failed")
      .getByText('Every service failed.')).toBeVisible();
    await expect(request(page, 'Write daily blog articles, Fact-checking an article, Done')
      .getByText("Found claims it couldn't back up, so the article was not published.")).toBeVisible();
    await expect(request(page, 'Connection test, Test button, Done')).toBeVisible();
    await expectNoHorizontalOverflow(page, 'AI Log');
  });

  test('narrows by result, job and service, asking the server for what it can filter @mobile', async ({ page }) => {
    await openLog(page);

    let asked = readAsking(page, (data) => data.outcome === 'failure');
    await page.getByRole('group', { name: 'Result' }).getByRole('button', { name: 'Failed', exact: true }).click();
    expect((await asked).postDataJSON().data).toEqual({ outcome: 'failure' });
    await expect(requests(page).getByRole('rowheader')).toHaveCount(2);

    await page.getByRole('group', { name: 'Result' }).getByRole('button', { name: 'All', exact: true }).click();
    await page.getByRole('button', { name: 'Filters' }).click();
    // A job of several kinds of request is picked from the answer: the server takes one task type.
    await page.getByRole('combobox', { name: 'Job' }).selectOption({ label: 'Write daily blog articles' });
    await expect(requests(page).getByRole('rowheader')).toHaveCount(2);
    await expect(request(page, 'Write daily blog articles, Writing an article')).toBeVisible();
    await expect(request(page, 'Write daily blog articles, Fact-checking an article')).toBeVisible();

    asked = readAsking(page, (data) => data.providerId === 'groq');
    await page.getByRole('combobox', { name: 'Service' }).selectOption({ label: 'Groq' });
    expect((await asked).postDataJSON().data).toEqual({ providerId: 'groq' });
    // Only the article Groq wrote: Mistral checked the other one.
    await expect(requests(page).getByRole('rowheader')).toHaveCount(1);
    await expect(request(page, 'Write daily blog articles, Writing an article, Done by backup')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Filters 2 applied' })).toBeVisible();

    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect(page.getByRole('button', { name: 'Filters', exact: true })).toBeFocused();
    await expect(requests(page).getByRole('rowheader')).toHaveCount(7);
    await expectNoHorizontalOverflow(page, 'AI Log narrowed');
  });

  test('opens a request\'s details from the keyboard and gives the focus back @mobile', async ({ page }) => {
    await openLog(page);
    const report = request(page, 'Import PSP and MVR reports, Reading a PSP report, Done by backup');
    await report.focus();
    await page.keyboard.press('Enter');

    const dialog = page.getByRole('dialog', { name: 'Import PSP and MVR reports' });
    const tried = dialog.getByRole('region', { name: 'Services tried, in order' });
    await expect(tried.getByText('1. Anthropic Claude')).toBeVisible();
    await expect(tried.getByText('Too many requests')).toBeVisible();
    await expect(tried.getByText('Moved on to Groq')).toBeVisible();
    await expect(tried.getByText('2. Groq')).toBeVisible();
    await expect(dialog.getByText('Groq', { exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(page, 'AI Log details');

    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(report).toBeFocused();
  });

  for (const { width, height, label } of WIDTHS) {
    test(`shows the log, a narrowed log and a request's details without horizontal overflow at ${label}px`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openLog(page);
      await expectNoHorizontalOverflow(page, `AI Log @ ${label}`);
      await page.getByRole('button', { name: 'Filters' }).click();
      await page.getByRole('combobox', { name: 'Job' }).selectOption({ label: 'Read company documents' });
      await expect(requests(page).getByRole('rowheader')).toHaveCount(1);
      await expectNoHorizontalOverflow(page, `AI Log narrowed @ ${label}`);
      await request(page, 'Read company documents').click();
      await expect(page.getByRole('dialog', { name: 'Read company documents' })).toBeVisible();
      await expectNoHorizontalOverflow(page, `AI Log details @ ${label}`);
    });
  }

  test('@a11y the log, and a request\'s details, have no serious or critical axe violations', async ({ page }) => {
    await openLog(page);
    const blocking = async () => (await new AxeBuilder({ page }).analyze()).violations
      .filter((violation) => ['serious', 'critical'].includes(violation.impact))
      .map((violation) => `${violation.id}: ${violation.help}`);
    expect(await blocking()).toEqual([]);

    await request(page, "Read company documents").click();
    await expect(page.getByRole('dialog', { name: 'Read company documents' })).toBeVisible();
    expect(await blocking()).toEqual([]);
  });
});

test.describe('Super Admin AI Integrations: the More tab', () => {
  test.describe.configure({ timeout: 120_000 });

  async function openMore(page) {
    await serveCallables(page, {
      listAiProviders: AI_PROVIDERS,
      diagnoseAiModelPins: AI_MODEL_NAMES,
      diagnoseAiCredentialAccess: AI_KEY_ACCESS_V2,
      diagnoseAiCredentialAccessV1: AI_KEY_ACCESS_V1,
    });
    await openAi(page);
    await page.getByRole('tab', { name: 'More' }).click();
    await expect(page.getByRole('heading', { name: 'Check model names', level: 3 })).toBeVisible();
  }

  /** A check's card: a region named by its heading. */
  const card = (page, title) => page.getByRole('region', { name: title });

  test('runs both checks and says what they found @mobile', async ({ page }) => {
    await openMore(page);
    const phone = page.viewportSize().width < 768;

    const names = card(page, 'Check model names');
    const checkNames = names.getByRole('button', { name: 'Check model names' });
    expect(Math.round((await checkNames.boundingBox()).height)).toBeGreaterThanOrEqual(phone ? 44 : 36);
    await checkNames.click();
    await expect(names.getByText('1 name missing')).toBeVisible();
    await expect(names.getByText('made-up/photo-model-17b-16e-instruct')).toBeVisible();
    await expect(names.getByText("Couldn't be reached")).toBeVisible();
    await expect(names.getByText("Key can't be read")).toBeVisible();

    const access = card(page, 'Check key access');
    await access.getByRole('button', { name: 'Check key access' }).click();
    await expect(access.getByText('1st generation')).toBeVisible();
    await expect(access.getByText("1 can't be read")).toBeVisible();
    await expect(access.getByText('SAFEHAUL_AI_OPENROUTER_APIKEY')).toBeVisible();
    await expect(access.getByText(/roles\/secretmanager\.secretAccessor/)).toBeVisible();
    await expect(access.getByText('2nd generation')).toBeVisible();
    await expect(access.getByText('All keys readable')).toBeVisible();

    await expect(card(page, 'How keys are protected').getByText(/kept in Google Secret Manager/)).toBeVisible();
    await expect(page.getByRole('link', { name: 'Open Blog Posts' })).toBeVisible();
    await expect(page.getByRole('tabpanel')).not.toContainText(/provider|vendor|credential|capabilit|telemetry/i);
    await expectNoHorizontalOverflow(page, 'AI More');
  });

  test('keeps the focus on a check while it runs', async ({ page }) => {
    await openMore(page);
    const button = page.getByRole('button', { name: 'Check key access' });
    await button.focus();
    await page.keyboard.press('Enter');
    await expect(card(page, 'Check key access').getByText('1st generation')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Check key access' })).toBeFocused();
  });

  for (const { width, height, label } of WIDTHS) {
    test(`shows both checks' answers without horizontal overflow at ${label}px`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openMore(page);
      await page.getByRole('button', { name: 'Check model names' }).click();
      await page.getByRole('button', { name: 'Check key access' }).click();
      await expect(card(page, 'Check key access').getByText('SAFEHAUL_AI_OPENROUTER_APIKEY')).toBeVisible();
      await expect(card(page, 'Check model names').getByText('1 name missing')).toBeVisible();
      await expectNoHorizontalOverflow(page, `AI More @ ${label}`);
    });
  }

  test('@a11y the More tab, with both answers, has no serious or critical axe violations', async ({ page }) => {
    await openMore(page);
    await page.getByRole('button', { name: 'Check model names' }).click();
    await page.getByRole('button', { name: 'Check key access' }).click();
    await expect(card(page, 'Check key access').getByText('All keys readable')).toBeVisible();
    await expect(card(page, 'Check model names').getByText('1 name missing')).toBeVisible();
    const results = await new AxeBuilder({ page }).analyze();
    const blocking = results.violations.filter((violation) => ['serious', 'critical'].includes(violation.impact));
    expect(blocking.map((violation) => `${violation.id}: ${violation.help}`)).toEqual([]);
  });
});

test.describe('Super Admin Blog Posts', () => {
  test.describe.configure({ timeout: 120_000 });

  test('is reachable from the Super Admin navigation', async ({ page }) => {
    await openBlog(page);
    await expect(page.getByRole('heading', { name: 'Blog Posts', level: 2 })).toBeVisible();
  });

  test('does not introduce a second page-level h1', async ({ page }) => {
    await openBlog(page);
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  });

  test('explains the publication cadence and what deletion does', async ({ page }) => {
    await openBlog(page);
    await expect(page.getByText(/Three articles publish a week, on Monday/)).toBeVisible();
    await expect(page.getByText(/the feed and the sitemap immediately/)).toBeVisible();
  });

  test('stays a list rather than a content-management screen', async ({ page }) => {
    await openBlog(page);
    // No editor, no approval queue, no publish/unpublish workflow.
    await expect(page.getByRole('textbox')).toHaveCount(0);
    // A whole word: the editor's standing notes open behind a disclosure.
    await expect(page.getByRole('button', { name: /^Edit\b/i })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /approve/i })).toHaveCount(0);
  });

  test('shows each article\'s score, the bar, the average and the standing notes @mobile', async ({ page }) => {
    await serveCallables(page, { listBlogPosts: BLOG_POSTS, listBlogRuns: BLOG_RUNS });
    await openBlog(page);
    const articles = page.getByRole('table', { name: 'Published blog posts' });
    await expect(articles.getByText('8.2 / 10', { exact: true })).toBeVisible();
    await expect(articles.getByText('bar 7.5 · revised', { exact: true })).toBeVisible();
    await expect(page.getByText('Quality bar now', { exact: true })).toBeVisible();
    await expect(page.getByText('Average of the last 2 scored articles', { exact: true })).toBeVisible();
    await expect(page.getByText('Up 0.4 with the latest article.', { exact: true })).toBeVisible();

    const notes = page.getByRole('button', { name: /^Editor’s standing notes/ });
    await expect(notes).toHaveAttribute('aria-expanded', 'false');
    await notes.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('list', { name: 'Editor’s standing notes' }).getByRole('listitem')).toHaveCount(3);
    // Still no control that changes anything.
    await expect(page.getByRole('textbox')).toHaveCount(0);
    await expectNoHorizontalOverflow(page, 'Blog Posts with the editor\'s figures');
  });

  test('offers refresh and the manual publication check', async ({ page }) => {
    await openBlog(page);
    // Exact: the run ledger below has its own "Refresh runs", and a loose
    // /Refresh/i now matches both. A second, differently-named refresh on the
    // page is not a regression of this assertion — it is what the assertion has
    // to be precise enough to tolerate.
    await expect(page.getByRole('button', { name: 'Refresh', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /Run today’s publication check/i })).toBeVisible();
    // And the ledger's own control, which is the read path for "generation
    // succeeded, so where is the article?"
    await expect(page.getByRole('button', { name: 'Refresh runs' })).toBeVisible();
  });

  test('announces the load failure and offers a retry when the backend is unreachable', async ({ page }) => {
    await openBlog(page);
    const retry = page.getByRole('button', { name: /Try again/i });
    await expect(retry.first()).toBeVisible({ timeout: 60_000 });
    await retry.first().click();
    await expect(page.getByRole('heading', { name: 'Blog Posts', level: 2 })).toBeVisible();
  });

  test('holds the image sources, which say so when their list cannot load', async ({ page }) => {
    await openBlog(page);
    const sources = page.getByRole('region', { name: 'Image sources' });
    await expect(sources.getByRole('heading', { name: 'Image sources', level: 3 })).toBeVisible();
    await expect(sources.getByText(/approved SafeHaul illustration rather than an\s+unlicensed image/)).toBeVisible();
    // Nothing answers here, so the card's own failure, with its own retry.
    await expect(sources.getByRole('alert')).toContainText('could not be loaded', { timeout: 60_000 });
    await expect(sources.getByRole('button', { name: /Try again/ })).toBeVisible();
  });

  test('lists each image source with its status and key controls @mobile', async ({ page }) => {
    await serveCallables(page, { listMediaProviders: BLOG_IMAGE_SOURCES });
    await openBlog(page);
    const sources = page.getByRole('region', { name: 'Image sources' });
    await expect(sources.getByRole('heading', { level: 4 })).toHaveText(['Pexels', 'Unsplash', 'Openverse']);
    await expect(sources.getByText('Available', { exact: true })).toHaveCount(2);
    await expect(sources.getByText('Not configured', { exact: true })).toHaveCount(1);
    await expect(sources.getByRole('button', { name: 'Replace Pexels API key' })).toBeVisible();
    await expect(sources.getByRole('button', { name: 'Delete Pexels API key' })).toBeVisible();
    await expect(sources.getByRole('button', { name: 'Add Unsplash Access key' })).toBeVisible();
    // A stored key is masked; there is no reveal for these keys.
    await expect(sources.getByText('********', { exact: true })).toHaveCount(1);
    await expect(sources.getByRole('button', { name: /reveal/i })).toHaveCount(0);
    await expectNoHorizontalOverflow(page, 'Blog Posts image sources');
  });

  test('opens a key\'s delete question from the keyboard and returns focus on Escape', async ({ page }) => {
    await serveCallables(page, { listMediaProviders: BLOG_IMAGE_SOURCES });
    await openBlog(page);
    const remove = page.getByRole('button', { name: 'Delete Pexels API key' });
    await remove.focus();
    await page.keyboard.press('Enter');

    const dialog = page.getByRole('dialog', { name: 'Delete the Pexels key?' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Keep key' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(remove).toBeFocused();
  });

  test('counts the older articles and asks before replacing their pictures @mobile', async ({ page }) => {
    await serveCallables(page, { listMediaProviders: BLOG_IMAGE_SOURCES, replaceArticleImages: BLOG_OLD_PICTURES });
    await openBlog(page);
    const older = page.getByRole('region', { name: 'Pictures of older articles' });
    await expect(older.getByText('42 articles still have a picture chosen the old way.', { exact: true })).toBeVisible();
    const replace = older.getByRole('button', { name: 'Replace pictures' });
    await replace.focus();
    await page.keyboard.press('Enter');

    // It asks first, with the safe answer under the finger; Escape changes nothing.
    const dialog = page.getByRole('dialog', { name: 'Replace the pictures of 42 articles?' });
    await expect(dialog.getByRole('button', { name: 'Not now' })).toBeFocused();
    await expectNoHorizontalOverflow(page, 'Blog Posts older pictures, asking');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(replace).toBeFocused();
    await expectNoHorizontalOverflow(page, 'Blog Posts older pictures');
  });

  for (const { width, height, label } of WIDTHS) {
    test(`shows the image sources without horizontal overflow at ${label}px`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await serveCallables(page, { listMediaProviders: BLOG_IMAGE_SOURCES });
      await openBlog(page);
      await expect(page.getByRole('button', { name: 'Add Unsplash Access key' })).toBeVisible();
      await expectNoHorizontalOverflow(page, `Blog Posts image sources @ ${label}`);
    });

    test(`shows the articles and the editor's figures without horizontal overflow at ${label}px`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await serveCallables(page, { listBlogPosts: BLOG_POSTS, listBlogRuns: BLOG_RUNS });
      await openBlog(page);
      await expect(page.getByText('Quality bar now', { exact: true })).toBeVisible();
      await page.getByRole('button', { name: /^Editor’s standing notes/ }).click();
      await expect(page.getByRole('list', { name: 'Editor’s standing notes' })).toBeVisible();
      await expectNoHorizontalOverflow(page, `Blog Posts editor @ ${label}`);
    });
  }

  test('@a11y the page with its image sources and older articles listed has no serious or critical axe violations', async ({ page }) => {
    await serveCallables(page, {
      listBlogPosts: BLOG_POSTS, listBlogRuns: BLOG_RUNS, listMediaProviders: BLOG_IMAGE_SOURCES, replaceArticleImages: BLOG_OLD_PICTURES,
    });
    await openBlog(page);
    await expect(page.getByRole('button', { name: 'Delete Pexels API key' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Replace pictures' })).toBeVisible();
    // The editor's figures and its standing notes, open, are part of the page axe reads.
    await page.getByRole('button', { name: /^Editor’s standing notes/ }).click();
    await expect(page.getByRole('list', { name: 'Editor’s standing notes' })).toBeVisible();
    const results = await new AxeBuilder({ page }).analyze();
    const blocking = results.violations.filter((violation) => ['serious', 'critical'].includes(violation.impact));
    expect(blocking.map((violation) => `${violation.id}: ${violation.help}`)).toEqual([]);
  });

  for (const { width, height, label } of WIDTHS) {
    test(`has no horizontal overflow at ${label}px`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openBlog(page);
      await expectNoHorizontalOverflow(page, `Blog Posts @ ${label}`);
    });
  }

  test('@a11y has no serious or critical axe violations', async ({ page }) => {
    await openBlog(page);
    const results = await new AxeBuilder({ page }).analyze();
    const blocking = results.violations.filter((violation) => ['serious', 'critical'].includes(violation.impact));
    expect(blocking.map((violation) => `${violation.id}: ${violation.help}`)).toEqual([]);
  });
});
