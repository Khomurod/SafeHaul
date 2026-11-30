// Browser coverage for the two new Super Admin views: "AI Integrations" and
// "Blog Posts".
//
// Under `VITE_E2E_TEST_MODE=1` the app is pointed at a placeholder Firebase
// project and Firestore is deliberately unreachable, so the list callables
// cannot succeed. What is reachable — and what this spec asserts — is the pages
// themselves: navigation, headings, the security notice, the summary cards, the
// announced load failure with a working retry, keyboard operability, axe, and
// the absence of horizontal overflow at four widths.
//
// Row-level behaviour (masking, one-at-a-time reveal, the 30-second auto-hide,
// typed-confirmation delete, re-authentication, reordering the routing order by
// drag and by keyboard, blog deletion and focus restoration) is proven by
// `AiIntegrationsView.contract.test.jsx` and `BlogPostsView.contract.test.jsx`,
// which can supply rows deterministically. Asserting it here would require a
// backend this environment must never have. The one exception is the blog's
// image sources, whose list is answered at the network edge
// (`helpers/callables.cjs`), so their rows are seen at real widths, by axe and
// from the keyboard; saving or deleting a key is still the contract tests' job.
const { test, expect } = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;
const { BLOG_IMAGE_SOURCES, serveCallables } = require('./helpers/callables.cjs');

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

  test('states up front how credentials are handled', async ({ page }) => {
    await openAi(page);
    await expect(page.getByRole('heading', { name: 'How credentials are handled' })).toBeVisible();
    await expect(page.getByText(/masked by default and revealed one at a time/)).toBeVisible();
    await expect(page.getByText(/clears after 30 seconds/)).toBeVisible();
    await expect(page.getByText(/take effect without a deployment/)).toBeVisible();
  });

  test('shows the provider summary cards', async ({ page }) => {
    await openAi(page);
    const summary = page.getByLabel('AI provider summary');
    for (const label of ['Supported providers', 'Configured', 'Active in routing', 'In cooldown']) {
      await expect(summary.getByText(label, { exact: true })).toBeVisible();
    }
  });

  test('leaves the blog image sources to Blog Posts', async ({ page }) => {
    await openAi(page);
    // The Providers tab is drawn: the section used to sit under this table.
    await expect(page.getByRole('table', { name: 'AI provider configuration' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Research & Media' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Image sources' })).toHaveCount(0);
  });

  test('announces the load failure and offers a retry when the backend is unreachable', async ({ page }) => {
    await openAi(page);
    const retry = page.getByRole('button', { name: /Try again/i });
    await expect(retry.first()).toBeVisible({ timeout: 60_000 });
    await retry.first().click();
    // Retrying must not blank the page or throw.
    await expect(page.getByRole('heading', { name: 'AI Integrations', level: 2 })).toBeVisible();
  });

  test('offers no routing-order control when the provider list could not load', async ({ page }) => {
    await openAi(page);
    await expect(page.getByRole('button', { name: /Try again/i }).first())
      .toBeVisible({ timeout: 60_000 });

    // The reorder control is the one thing on this page that writes routing
    // configuration. With no rows there is nothing to order, and an empty list
    // with a live "Save routing order" button would let an operator store an
    // order they were never shown. It must be absent, not empty.
    await expect(page.getByRole('list', { name: 'AI provider routing order' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Save routing order/i })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Routing order' })).toHaveCount(0);
  });

  test('never renders anything resembling a credential', async ({ page }) => {
    await openAi(page);
    const body = await page.locator('body').innerText();
    // No provider token prefixes, and no bearer header, may appear on a page
    // that has not performed an audited reveal.
    expect(body).not.toMatch(/\b(gsk_|sk-|hf_|csk-|ghp_)/);
    expect(body).not.toMatch(/Bearer\s+\S/);
  });

  test('splits Providers and Logs into a keyboard-operable tablist', async ({ page }) => {
    await openAi(page);

    const tablist = page.getByRole('tablist', { name: 'AI Integrations sections' });
    await expect(tablist).toBeVisible();

    const providers = page.getByRole('tab', { name: 'Providers' });
    const logs = page.getByRole('tab', { name: 'Logs' });
    await expect(providers).toHaveAttribute('aria-selected', 'true');

    // Roving focus: a tablist must answer arrow keys, not only clicks. jsdom
    // cannot prove this — focus and key handling are browser behaviour.
    await providers.focus();
    await page.keyboard.press('ArrowRight');
    await expect(logs).toHaveAttribute('aria-selected', 'true');
    await expect(logs).toBeFocused();
  });

  test('offers the log filters an operator actually reaches for', async ({ page }) => {
    await openAi(page);
    await page.getByRole('tab', { name: 'Logs' }).click();

    const features = page.getByRole('group', { name: 'Feature' });
    for (const label of ['All', 'CDL', 'E-Docs', 'Articles', 'Connection tests']) {
      await expect(features.getByRole('button', { name: label, exact: true })).toBeVisible();
    }
    await expect(page.getByRole('switch', { name: 'Errors only' })).toBeVisible();
    await expect(page.getByRole('searchbox', { name: 'Search transactions' })).toBeVisible();
    await page.getByRole('button', { name: 'Filters' }).click();
    await expect(page.getByRole('combobox', { name: 'Provider' })).toBeVisible();
    await expect(page.getByLabel('From')).toBeVisible();
  });

  for (const { width, height, label } of WIDTHS) {
    test(`shows the logs table without horizontal overflow at ${label}px`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openAi(page);
      await page.getByRole('tab', { name: 'Logs' }).click();
      await expect(page.getByRole('tab', { name: 'Logs' })).toHaveAttribute('aria-selected', 'true');
      await expectNoHorizontalOverflow(page, `AI Logs @ ${label}`);
    });
  }

  test('@a11y the Logs tab has no serious or critical axe violations', async ({ page }) => {
    await openAi(page);
    await page.getByRole('tab', { name: 'Logs' }).click();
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
    await expect(page.getByText(/Three articles\s+publish each day/)).toBeVisible();
    await expect(page.getByText(/the feed and the sitemap immediately/)).toBeVisible();
  });

  test('stays a list rather than a content-management screen', async ({ page }) => {
    await openBlog(page);
    // No editor, no approval queue, no publish/unpublish workflow.
    await expect(page.getByRole('textbox')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Edit/i })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /approve/i })).toHaveCount(0);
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

  for (const { width, height, label } of WIDTHS) {
    test(`shows the image sources without horizontal overflow at ${label}px`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await serveCallables(page, { listMediaProviders: BLOG_IMAGE_SOURCES });
      await openBlog(page);
      await expect(page.getByRole('button', { name: 'Add Unsplash Access key' })).toBeVisible();
      await expectNoHorizontalOverflow(page, `Blog Posts image sources @ ${label}`);
    });
  }

  test('@a11y the page with its image sources listed has no serious or critical axe violations', async ({ page }) => {
    await serveCallables(page, { listMediaProviders: BLOG_IMAGE_SOURCES });
    await openBlog(page);
    await expect(page.getByRole('button', { name: 'Delete Pexels API key' })).toBeVisible();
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
