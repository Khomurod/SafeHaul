const { test, expect } = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;

/**
 * Driver Dossier foundation evidence.
 *
 * Covers the dossier *shell* — the dialog, its section navigation, its page
 * states and its responsive layout — at 1440 / 1024 / 412 px and on the
 * Mobile Chrome lane.
 *
 * KNOWN LIMIT, stated so nobody reads more into a green run than is there:
 * under `VITE_E2E_TEST_MODE=1` Firestore is deliberately unreachable, so
 * `useAppFetch` resolves to the dossier's **error** state. That is genuinely
 * useful here (the loading → error page-state transition is real, and the shell,
 * navigation, header actions and responsive layout all render regardless), but
 * it means the application summary, the signing documents and the DQ file
 * cannot be exercised end-to-end. Those surfaces are covered by the focused
 * contract tests in `src/features/company-admin/components/modals/driver-dossier/`
 * and `src/features/company-admin/components/tabs/`.
 *
 * The last block opens a LOADED record instead: `?e2eDossier=loaded` serves one
 * made-up applicant, whatever row opens it (`useAppFetch`,
 * `e2eDossierFixture.js`), so the phone's compact header (Close first, the name
 * on one line) is checked on a real name. Only the record is made up: every
 * other read the tabs make still fails, as above.
 */

const AUTH = '?e2eAuth=company_admin';
const ROW_NAME = 'Open driver dossier for Maria Garcia';
const DIALOG = { name: 'Driver dossier' };
// The dialog opens in a loading frame while the dossier's code arrives; the
// dossier itself is there once its section navigation is.
const SECTION_NAV = { name: 'Driver dossier sections' };

const SECTIONS = [
  ['Application', 'Application'],
  ['Documents to sign', 'Documents to sign'],
  ['DQ File', 'DQ File'],
  ['Previous Employment', 'Previous Employment'],
  ['Activity', 'Activity'],
  ['Notes', 'Notes'],
];

/** Every action a user needs to leave, export or act on the dossier. */
const ESSENTIAL_ACTIONS = [
  'Close driver dossier',
  'Download application PDF',
  'Delete application',
];

async function openList(page, fixtures = '') {
  await page.goto(`/company/drivers/applications${AUTH}${fixtures}`);
  await expect(page.getByRole('table', { name: 'Applications table' })).toBeVisible();
}

async function openDossier(page) {
  const row = page.getByRole('row', { name: ROW_NAME });
  // On the driver's name, as a person taps a row: the number under the name
  // is the call button, and at some widths it is the middle of the Driver cell.
  await row.getByRole('rowheader').getByText(ROW_NAME.replace('Open driver dossier for ', ''), { exact: true }).click();
  await expect(page.getByRole('dialog', DIALOG)).toBeVisible();
  await expect(page.getByRole('tablist', SECTION_NAV)).toBeVisible();
  return row;
}

/** The document must never scroll horizontally; scoped regions may. */
async function expectNoHorizontalOverflow(page, label) {
  const metrics = await page.evaluate(() => {
    const dlg = document.querySelector('[role="dialog"][aria-label="Driver dossier"]');
    return {
      docScroll: document.documentElement.scrollWidth,
      docClient: document.documentElement.clientWidth,
      // The dialog panel is `overflow-hidden`, so anything wider than its own
      // client width is not merely scrolled off — it is clipped and gone.
      panelScroll: dlg ? dlg.scrollWidth : 0,
      panelClient: dlg ? dlg.clientWidth : 0,
    };
  });
  expect(metrics.docScroll, `${label}: document overflows horizontally`)
    .toBeLessThanOrEqual(metrics.docClient + 1);
  expect(metrics.panelScroll, `${label}: dialog panel clips its own content`)
    .toBeLessThanOrEqual(metrics.panelClient + 1);
}

/** Actions clipped outside the viewport are unusable, not merely ugly. */
async function offscreenActions(page) {
  return page.evaluate((names) => {
    const dlg = document.querySelector('[role="dialog"][aria-label="Driver dossier"]');
    const out = [];
    for (const name of names) {
      const el = dlg.querySelector(`[aria-label="${name}"]`);
      if (!el) { out.push(`${name}: missing`); continue; }
      const b = el.getBoundingClientRect();
      if (b.width === 0 || b.height === 0) { out.push(`${name}: zero size`); continue; }
      if (b.left < -0.5 || b.right > window.innerWidth + 0.5) {
        out.push(`${name}: ${Math.round(b.left)}–${Math.round(b.right)} outside 0–${window.innerWidth}`);
      }
    }
    return out;
  }, ESSENTIAL_ACTIONS);
}

/** No interface text below the 12 px floor anywhere in the dossier. */
async function undersizedText(page) {
  return page.evaluate(() => {
    const dlg = document.querySelector('[role="dialog"][aria-label="Driver dossier"]');
    const out = [];
    for (const el of dlg.querySelectorAll('*')) {
      if (!el.textContent || !el.textContent.trim()) continue;
      if (el.children.length > 0) continue;
      // Both hidden utilities: they emit the same clip rule, and a hidden control
      // clips to 1x1 rather than 0x0, so naming only one flags a control nobody
      // can see. Consistent with `lead-intake.spec.cjs`.
      if (el.classList.contains('ds-visually-hidden') || el.classList.contains('sr-only')) continue;
      const size = Number.parseFloat(getComputedStyle(el).fontSize);
      if (size && size < 12) out.push(`${el.tagName} ${size}px "${el.textContent.trim().slice(0, 30)}"`);
    }
    return out;
  });
}

test.describe('Driver Dossier shell', () => {
  test.describe.configure({ timeout: 120_000 });

  test('opens with focus inside the dialog and never on the tel: link', async ({ page }) => {
    await openList(page);
    await openDossier(page);

    const state = await page.evaluate(() => {
      const dlg = document.querySelector('[role="dialog"][aria-label="Driver dossier"]');
      const active = document.activeElement;
      return {
        inside: dlg.contains(active),
        activeRole: active.getAttribute('role'),
        onTelLink: active.tagName === 'A' && (active.getAttribute('href') || '').startsWith('tel:'),
      };
    });

    expect(state.inside).toBe(true);
    // Regression: `Modal` focuses the first focusable child by default, which in
    // DOM order is the sidebar's `tel:` link — Enter would have dialled.
    expect(state.onTelLink).toBe(false);
    expect(state.activeRole).toBe('tabpanel');
  });

  test('restores focus to the row it was opened from', async ({ page }) => {
    await openList(page);
    // Opened from the keyboard, so the row really is the previously-focused
    // element. Escape is handled on the dialog panel, so focus has to still be
    // inside the dialog when it is pressed — which the focus trap guarantees.
    const row = page.getByRole('row', { name: ROW_NAME });
    await row.focus();
    await row.press('Enter');
    await expect(page.getByRole('tablist', SECTION_NAV)).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', DIALOG)).toHaveCount(0);

    const restored = await page.evaluate(
      (name) => document.activeElement.getAttribute('aria-label') === name,
      ROW_NAME,
    );
    expect(restored).toBe(true);
  });

  test('exposes a real tablist and walks it with Arrow, Home and End', async ({ page }) => {
    await openList(page);
    await openDossier(page);

    const tablist = page.getByRole('tablist', { name: 'Driver dossier sections' });
    await expect(tablist).toBeVisible();
    await expect(tablist.getByRole('tab')).toHaveCount(SECTIONS.length);

    const selected = () => page.evaluate(() => {
      const dlg = document.querySelector('[role="dialog"][aria-label="Driver dossier"]');
      const tab = [...dlg.querySelectorAll('[role="tab"]')]
        .find((t) => t.getAttribute('aria-selected') === 'true');
      const panel = dlg.querySelector('[role="tabpanel"]');
      return {
        label: tab.textContent.replace(/\s*\(selected\)\s*/, '').trim(),
        focused: document.activeElement === tab,
        panelMatchesTab: panel.getAttribute('aria-labelledby') === tab.id,
      };
    });

    await page.getByRole('tab', { name: /^Application/ }).focus();

    // Automatic activation: each arrow both moves focus and selects, so the
    // panel and its title always match the focused tab.
    for (const [label, title] of SECTIONS.slice(1)) {
      await page.keyboard.press('ArrowDown');
      const state = await selected();
      expect(state.label, `ArrowDown should select ${label}`).toBe(label);
      expect(state.focused).toBe(true);
      expect(state.panelMatchesTab).toBe(true);
      await expect(page.getByRole('heading', { level: 3, name: title, exact: true })).toBeVisible();
    }

    await page.keyboard.press('ArrowDown');
    expect((await selected()).label, 'wraps past the last tab').toBe('Application');

    await page.keyboard.press('ArrowUp');
    expect((await selected()).label, 'wraps back past the first tab').toBe('Notes');

    await page.keyboard.press('Home');
    expect((await selected()).label).toBe('Application');

    await page.keyboard.press('End');
    expect((await selected()).label).toBe('Notes');
  });

  test('keeps every section reachable and titled', async ({ page }) => {
    await openList(page);
    await openDossier(page);

    // The DQ, Previous Employment, Activity and Notes bodies are deliberately
    // NOT migrated; this asserts only that the shell still reaches them.
    for (const [label, title] of SECTIONS) {
      await page.getByRole('tab', { name: new RegExp(`^${label}`) }).click();
      await expect(page.getByRole('heading', { level: 3, name: title, exact: true })).toBeVisible();
    }
  });

  test('never leaves the tab panel silently blank', async ({ page }) => {
    await openList(page);
    await openDossier(page);

    // Deliberately NOT asserting the error state specifically. Firestore is
    // unreachable in E2E mode, but *how* it fails is environment-dependent: it
    // errors out in some runs and stays pending in others. What must hold in
    // every run is that the panel always says something, and that whatever it
    // says is announced.
    const state = await page.evaluate(() => {
      const panel = document.querySelector('[role="tabpanel"]');
      const live = panel.querySelector('[role="status"], [role="alert"]');
      return {
        text: panel.textContent.trim(),
        liveRole: live && live.getAttribute('role'),
        liveText: live && live.textContent.trim(),
      };
    });

    expect(state.text, 'the tab panel rendered nothing at all').not.toBe('');
    expect(['status', 'alert'], 'the panel state is not announced').toContain(state.liveRole);
    expect(state.liveText).toMatch(/Loading driver dossier|Error loading application details|not available/);
  });

  test('raises and dismisses the delete confirmation without closing the dossier', async ({ page }) => {
    await openList(page);
    await openDossier(page);

    const deleteAction = page.getByRole('button', { name: 'Delete application' });
    await deleteAction.focus();
    await deleteAction.click();

    const confirm = page.getByRole('dialog', { name: 'Delete this application?' });
    await expect(confirm).toBeVisible();
    // Destructive dialogs open on the least destructive action.
    await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeFocused();

    await page.keyboard.press('Escape');
    await expect(confirm).toHaveCount(0);
    // Escape belongs to the topmost dialog only.
    await expect(page.getByRole('dialog', DIALOG)).toBeVisible();
    await expect(deleteAction).toBeFocused();
  });

  test('has no axe violations in the dossier or its confirmation', async ({ page }) => {
    await openList(page);
    await openDossier(page);

    const dossier = await new AxeBuilder({ page })
      .include('[role="dialog"][aria-label="Driver dossier"]')
      .analyze();
    expect(dossier.violations.map((v) => v.id)).toEqual([]);

    await page.getByRole('button', { name: 'Delete application' }).click();
    await expect(page.getByRole('dialog', { name: 'Delete this application?' })).toBeVisible();

    // The confirmation is the standard `ConfirmDialog`, named by its heading
    // (`aria-labelledby`); the dossier is named by `aria-label`.
    const confirmScan = await new AxeBuilder({ page })
      .include('[role="dialog"][aria-labelledby]')
      .analyze();
    expect(confirmScan.violations.map((v) => v.id)).toEqual([]);
  });
});

test.describe('Driver Dossier responsive presentation', () => {
  test.describe.configure({ timeout: 120_000 });

  const WIDTHS = [
    { name: 'desktop 1440', width: 1440, height: 900 },
    { name: 'tablet 1024', width: 1024, height: 768 },
    { name: 'mobile 412', width: 412, height: 915 },
  ];

  for (const { name, width, height } of WIDTHS) {
    test(`no clipping and no hidden actions at ${name}`, async ({ page }, testInfo) => {
      test.skip(
        testInfo.project.name.startsWith('mobile'),
        'Device-emulation lanes own their own viewport; this test sets one explicitly.',
      );
      await page.setViewportSize({ width, height });
      await openList(page);
      await openDossier(page);

      await expectNoHorizontalOverflow(page, name);
      // REGRESSION: at 412 px the header action group was `shrink-0`, so
      // `flex-wrap` never engaged, the group stayed 489 px wide inside a 412 px
      // panel, and Close and Delete were clipped away entirely — leaving a phone
      // user, who has no Escape key, with no way to close the dossier.
      expect(await offscreenActions(page), `${name}: essential action off-screen`).toEqual([]);
      expect(await undersizedText(page), `${name}: text below 12px`).toEqual([]);

      // The section navigation has to survive the layout change too.
      await expect(page.getByRole('tablist', { name: 'Driver dossier sections' })).toBeVisible();
      await page.getByRole('tab', { name: /^Documents/ }).click();
      await expect(page.getByRole('heading', { name: 'Documents to sign' })).toBeVisible();
      await expectNoHorizontalOverflow(page, `${name} documents`);
    });
  }
});

test.describe('Driver Dossier on a real mobile device lane', () => {
  test.describe.configure({ timeout: 120_000 });

  test('is usable end to end on Mobile Chrome @mobile', async ({ page }, testInfo) => {
    test.skip(!testInfo.project.name.startsWith('mobile'), 'Device-emulation lanes only.');

    await openList(page);
    await openDossier(page);

    // Full-screen sheet below `sm`, and the navigation becomes a horizontal
    // strip under a one-line bar that starts with Close; the driver's details
    // and the section's header scroll with the section in the tab panel.
    const layout = await page.evaluate(() => {
      const dlg = document.querySelector('[role="dialog"][aria-label="Driver dossier"]');
      const tablist = dlg.querySelector('[role="tablist"]');
      return {
        // `TabList` writes the attribute only for a vertical strip; WAI-ARIA's
        // implicit value for a tablist is horizontal.
        orientation: tablist.getAttribute('aria-orientation') ?? 'horizontal',
        flexDirection: getComputedStyle(tablist).flexDirection,
        panelWidth: Math.round(dlg.getBoundingClientRect().width),
        viewport: window.innerWidth,
      };
    });
    expect(layout.panelWidth).toBe(layout.viewport);
    // `useCompactViewport` and the CSS must agree about which layout is on
    // screen, or `aria-orientation` describes something the user cannot see.
    expect(layout.flexDirection).toBe('row');
    expect(layout.orientation).toBe('horizontal');

    expect(await offscreenActions(page), 'essential action off-screen on mobile').toEqual([]);
    await expectNoHorizontalOverflow(page, 'mobile-chrome');
    expect(await undersizedText(page), 'text below 12px on mobile').toEqual([]);

    // Every section must still be reachable by touch on the scrolling strip.
    for (const [label, title] of SECTIONS) {
      await page.getByRole('tab', { name: new RegExp(`^${label}`) }).click();
      await expect(page.getByRole('heading', { level: 3, name: title, exact: true })).toBeVisible();
    }

    const scan = await new AxeBuilder({ page })
      .include('[role="dialog"][aria-label="Driver dossier"]')
      .analyze();
    expect(scan.violations.map((v) => v.id)).toEqual([]);

    // The close action is the only exit on a device with no Escape key.
    await page.getByRole('button', { name: 'Close driver dossier' }).click();
    await expect(page.getByRole('dialog', DIALOG)).toHaveCount(0);
  });
});

/** The made-up applicant `?e2eDossier=loaded` opens, whichever row is pressed. */
const LOADED = '&e2eDossier=loaded';
const LOADED_NAME = 'Maximiliano Alejandro Castellanos-Whitfield';

async function openLoadedDossier(page) {
  await openList(page, LOADED);
  await openDossier(page);
  const dialog = page.getByRole('dialog', DIALOG);
  // The name is the record's, so the record has loaded.
  await expect(dialog.getByRole('heading', { level: 2, name: LOADED_NAME })).toBeVisible();
  return dialog;
}

/** The loaded Application tab, once on its summary (the preserved record's read fails here). */
async function expectAccessibleSummary(page, dialog) {
  await expect(dialog.getByRole('heading', { name: 'Clean Record' })).toBeVisible();
  const scan = await new AxeBuilder({ page })
    .include('[role="dialog"][aria-label="Driver dossier"]')
    .analyze();
  expect(scan.violations.map((v) => v.id)).toEqual([]);
}

/** Where the dossier's name, Close, status, section strip and tab panel are. */
async function dossierLayout(page) {
  return page.evaluate(() => {
    const dlg = document.querySelector('[role="dialog"][aria-label="Driver dossier"]');
    const box = (el) => {
      const b = el.getBoundingClientRect();
      return { top: b.top, bottom: b.bottom, left: b.left, right: b.right, height: b.height };
    };
    const name = dlg.querySelector('h2');
    const style = getComputedStyle(name);
    const closes = dlg.querySelectorAll('[aria-label="Close driver dossier"]');
    // In document order, which is the order Tab walks and a screen reader reads.
    const first = dlg.querySelector('button, a[href], select, input, textarea, [role="tab"]');
    const tablist = dlg.querySelector('[role="tablist"]');
    // On a phone the status ends the name's row.
    const status = name.parentElement.lastElementChild;
    return {
      dialog: box(dlg),
      viewport: window.innerWidth,
      closeCount: closes.length,
      close: closes[0] ? box(closes[0]) : null,
      firstControl: first && (first.getAttribute('aria-label') || first.textContent.trim()),
      name: {
        ...box(name),
        text: name.textContent,
        lineHeight: Number.parseFloat(style.lineHeight),
        whiteSpace: style.whiteSpace,
        textOverflow: style.textOverflow,
        cut: name.scrollWidth > name.clientWidth,
      },
      status: { ...box(status), text: status.textContent.trim() },
      tablist: box(tablist),
      orientation: tablist.getAttribute('aria-orientation') ?? 'horizontal',
      panel: box(dlg.querySelector('[role="tabpanel"]')),
      deleteAction: box(dlg.querySelector('[aria-label="Delete application"]')),
    };
  });
}

test.describe('Driver Dossier on a loaded record', () => {
  test.describe.configure({ timeout: 120_000 });

  test('on a phone, Close comes first, the name keeps to one line and every section is in reach @mobile', async ({ page }, testInfo) => {
    // The size the dossier is reviewed at; a device lane keeps its own.
    if (!testInfo.project.name.startsWith('mobile')) await page.setViewportSize({ width: 412, height: 915 });
    const dialog = await openLoadedDossier(page);
    const layout = await dossierLayout(page);

    // Close leads the top row, alone: the header gives its own up on a phone.
    expect(layout.closeCount, 'one Close in the dossier').toBe(1);
    expect(layout.firstControl, 'the first control in the dossier').toBe('Close driver dossier');
    expect(layout.close.top - layout.dialog.top, 'Close at the top of the sheet').toBeLessThan(16);
    expect(layout.close.left - layout.dialog.left, 'Close at the left of the sheet').toBeLessThan(16);

    // The name follows on the same row, on one line: too long to fit, it is cut
    // short with an ellipsis, never wrapped, and it is all still in the heading.
    expect(layout.name.text).toBe(LOADED_NAME);
    expect(layout.name.left).toBeGreaterThanOrEqual(layout.close.right);
    expect(Math.abs((layout.name.top + layout.name.bottom) / 2 - (layout.close.top + layout.close.bottom) / 2),
      'the name sits beside Close').toBeLessThan(4);
    expect(layout.name.cut, 'the made-up name should not fit the row, or this proves nothing').toBe(true);
    expect(layout.name.whiteSpace).toBe('nowrap');
    expect(layout.name.textOverflow).toBe('ellipsis');
    expect(layout.name.height, 'the name takes one line').toBeLessThan(layout.name.lineHeight * 1.5);

    // The status ends the row, whole and on screen.
    expect(layout.status.text).toBe('Contact Attempt 2');
    expect(layout.status.left).toBeGreaterThanOrEqual(layout.name.right);
    expect(layout.status.right).toBeLessThanOrEqual(layout.viewport);
    expect(Math.abs((layout.status.top + layout.status.bottom) / 2 - (layout.close.top + layout.close.bottom) / 2))
      .toBeLessThan(4);

    // Then the section strip, then the tab panel: the one part that scrolls.
    expect(layout.orientation).toBe('horizontal');
    // One row that scrolls sideways: wrapped, the six sections took three rows.
    const tabTops = await dialog.getByRole('tab').evaluateAll((tabs) => [...new Set(tabs.map((tab) => Math.round(tab.getBoundingClientRect().top)))]);
    expect(tabTops, 'every section tab sits on one row').toHaveLength(1);
    expect(layout.tablist.top).toBeGreaterThanOrEqual(layout.close.bottom);
    expect(layout.panel.top).toBeGreaterThanOrEqual(layout.tablist.bottom - 1);
    const scrolled = await dialog.getByRole('tabpanel').evaluate((panel) => {
      panel.scrollTop = panel.scrollHeight;
      return panel.scrollTop;
    });
    expect(scrolled, 'the loaded record is longer than the panel').toBeGreaterThan(0);
    const afterScroll = await dossierLayout(page);
    expect(afterScroll.close, 'Close stays put while the section scrolls').toEqual(layout.close);
    expect(afterScroll.tablist, 'the strip stays put while the section scrolls').toEqual(layout.tablist);
    await dialog.getByRole('tabpanel').evaluate((panel) => { panel.scrollTop = 0; });

    await expectNoHorizontalOverflow(page, 'loaded, phone');
    expect(await offscreenActions(page), 'essential action off-screen on a phone').toEqual([]);
    expect(await undersizedText(page), 'text below 12px on a phone').toEqual([]);
    await expectAccessibleSummary(page, dialog);

    // Every section is a tap away and says which it is.
    for (const [label, title] of SECTIONS) {
      const tab = dialog.getByRole('tab', { name: new RegExp(`^${label}`) });
      await tab.click();
      await expect(tab).toHaveAttribute('aria-selected', 'true');
      await expect(dialog.getByRole('heading', { level: 3, name: title, exact: true })).toBeVisible();
    }

    await dialog.getByRole('button', { name: 'Close driver dossier' }).click();
    await expect(page.getByRole('dialog', DIALOG)).toHaveCount(0);
  });

  test('on a desktop, the three panes and the header keep their places', async ({ page }, testInfo) => {
    test.skip(
      testInfo.project.name.startsWith('mobile'),
      'Device-emulation lanes own their own viewport; this test sets one explicitly.',
    );
    await page.setViewportSize({ width: 1440, height: 900 });
    const dialog = await openLoadedDossier(page);
    await expect(dialog.getByText('Confirmation Number: SAF-2026-MAXCW')).toBeVisible();
    await expect(dialog.getByRole('heading', { level: 4, name: 'Personal Information' })).toBeVisible();
    const layout = await dossierLayout(page);

    // The sidebar holds the name, whole (it wraps there), above the vertical strip.
    expect(layout.name.text).toBe(LOADED_NAME);
    expect(layout.name.cut, 'the sidebar wraps the name rather than cutting it').toBe(false);
    expect(layout.orientation).toBe('vertical');
    expect(layout.name.right).toBeLessThanOrEqual(layout.tablist.right);
    expect(layout.name.bottom).toBeLessThanOrEqual(layout.tablist.top);

    // One Close, at the end of the section's header, over the panel on the right.
    expect(layout.closeCount).toBe(1);
    expect(layout.close.left).toBeGreaterThanOrEqual(layout.tablist.right);
    expect(layout.close.left).toBeGreaterThan(layout.deleteAction.right);
    expect(layout.close.bottom).toBeLessThanOrEqual(layout.panel.top + 1);

    await expectNoHorizontalOverflow(page, 'loaded, desktop');
    expect(await offscreenActions(page), 'essential action off-screen on a desktop').toEqual([]);
    expect(await undersizedText(page), 'text below 12px on a desktop').toEqual([]);
    await expectAccessibleSummary(page, dialog);

    // Another section's data: the employers to verify.
    await dialog.getByRole('tab', { name: /^Previous Employment/ }).click();
    await expect(dialog.getByText('Lone Star Refrigerated Logistics Cooperative').first()).toBeVisible();
  });

  test('at the end of a long section the last card keeps the panel padding under it', async ({ page }, testInfo) => {
    test.skip(
      testInfo.project.name.startsWith('mobile'),
      'Device-emulation lanes own their own viewport; this test sets one explicitly.',
    );
    await page.setViewportSize({ width: 1440, height: 900 });
    const dialog = await openLoadedDossier(page);
    await dialog.getByRole('button', { name: 'Full Application' }).click();
    await expect(dialog.getByRole('button', { name: 'Full Application' })).toHaveAttribute('aria-pressed', 'true');
    // Scrolled to the end, nothing in the panel reaches its bottom edge: the
    // panel's own padding is under the last card. A full-height wrapper used to
    // let the record run past it, so the last border sat on the dialog's edge.
    const gap = await dialog.getByRole('tabpanel').evaluate((panel) => {
      panel.scrollTop = panel.scrollHeight;
      const lowest = Math.max(...[...panel.querySelectorAll('*')].map((el) => el.getBoundingClientRect().bottom));
      return { scrolled: panel.scrollTop > 0, space: Math.round(panel.getBoundingClientRect().bottom - lowest) };
    });
    expect(gap.scrolled, 'the full application is longer than the panel').toBe(true);
    expect(gap.space, 'space under the last card at the end of the section').toBeGreaterThanOrEqual(16);
  });
});

/*
 * The owner's browser is Russian, and that is where dates read day first: a
 * date the app shows must read month first whatever the device's language. A
 * Russian browser, the loaded record, and its stored days and months.
 */
test.describe('Driver Dossier dates in a Russian browser', () => {
  test.use({ locale: 'ru-RU' });
  test.describe.configure({ timeout: 120_000 });

  test('read month first, never day first @mobile', async ({ page }) => {
    const dialog = await openLoadedDossier(page);
    expect(await page.evaluate(() => new Date(2026, 10, 28).toLocaleDateString()), 'the browser reads dates day first')
      .toBe('28.11.2026');

    // The summary's dates, in the app's one style.
    await expect(dialog.getByText('Sep 14, 1986').first()).toBeVisible();

    // The full record shows each stored day and month in that style too.
    await dialog.getByRole('button', { name: 'Full Application' }).click();
    await expect(dialog.getByText('Sep 14, 1986').first()).toBeVisible();
    await expect(dialog.getByText('Mar 31, 2029').first()).toBeVisible();
    await expect(dialog.getByText('Apr 2021').first()).toBeVisible();
    await expect(dialog.getByText('1986-09-14')).toHaveCount(0);

    // An employer's dates on Previous Employment.
    await dialog.getByRole('tab', { name: /^Previous Employment/ }).click();
    await expect(dialog.getByText('Apr 2021 to Apr 2026')).toBeVisible();
    await expect(dialog.getByText('Aug 2017 to Mar 2021')).toBeVisible();
    await expect(dialog.getByText(/\d{2}\.\d{2}\.\d{4}/)).toHaveCount(0);
  });
});
