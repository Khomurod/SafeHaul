// E2E coverage for the editor's compact (phone) layout: the bottom toolbar, the
// bottom sheets and their focus behaviour, the document fitted to the screen,
// new fields placed where they can be seen (a pinch-zoomed view and a page
// zoomed out of view included), whole labels, Go to page, and a field resized
// with a finger. Uses the e2eEdoc mock and inline artificial PDFs; nothing is
// sent and no real document or recipient is involved.
//
// The desktop rails are covered by edoc-envelope-sidebar / edoc-workbench-closeout
// / edoc-field-properties-panel, which pin a desktop viewport. This spec pins a
// phone viewport so both layouts are exercised on every lane.
const { test, expect } = require('@playwright/test');
const { openCreator } = require('./helpers/edocHelpers.cjs');
const AxeBuilder = require('@axe-core/playwright').default;

const URL = '/company/e-docs?e2eAuth=company_admin&e2eEdoc=mock';
const PHONE = { width: 412, height: 915 };

/** An artificial blank PDF of `pages` letter-size pages. */
function pdfFile(name, pages = 1) {
  const kids = Array.from({ length: pages }, (_, index) => `${3 + index} 0 R`).join(' ');
  const pdf = [
    '%PDF-1.4',
    '1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj',
    `2 0 obj<</Type/Pages/Kids[${kids}]/Count ${pages}>>endobj`,
    ...Array.from({ length: pages }, (_, index) => `${3 + index} 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj`),
    'trailer<</Root 1 0 R>>',
  ].join('\n');
  return { name, mimeType: 'application/pdf', buffer: Buffer.from(pdf, 'utf8') };
}

async function openCompactEditor(page, viewport = PHONE) {
  await page.setViewportSize(viewport);
  await openCreator(page, 'request', URL);
  await expect(page.getByLabel('Document title')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('navigation', { name: 'Editor sections' })).toBeVisible();
}

/** Uploads an artificial PDF through the Setup sheet and waits for its last page. */
async function uploadPdf(page, pages = 1) {
  await page.getByRole('button', { name: 'Open Setup' }).click();
  await page.setInputFiles('#pdf-upload', pdfFile('artificial-agreement.pdf', pages));
  await page.getByRole('button', { name: 'Close Setup' }).click();
  await expect(page.locator(`[data-page-num="${pages}"] canvas`).first()).toBeVisible({ timeout: 20_000 });
}

/**
 * Picks a field type in the Add Field sheet. The sheet closes by itself, so the
 * new field is in sight at once: on a phone it covers nearly the whole canvas.
 */
async function addFieldFromSheet(page, name) {
  await page.getByRole('button', { name: 'Open Add Field' }).click();
  await page.getByRole('button', { name: `Add ${name} field`, exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Add Field' })).toHaveCount(0);
}

/** The scrolling canvas: what it shows of the screen, and whether it scrolls sideways. */
function canvasState(page) {
  return page.evaluate(() => {
    const scroller = document.querySelector('[data-page-num]').parentElement.closest('.overflow-y-auto');
    const rect = scroller.getBoundingClientRect();
    return {
      top: rect.top,
      bottom: rect.bottom,
      left: rect.left,
      right: rect.right,
      overflowsSideways: scroller.scrollWidth > scroller.clientWidth,
    };
  });
}

const apart = (a, b) => a.x + a.width <= b.x || b.x + b.width <= a.x
  || a.y + a.height <= b.y || b.y + b.height <= a.y;

test.describe('E-Doc compact editor', () => {
  test.describe.configure({ timeout: 90_000 });

  test('replaces the desktop rails instead of compressing them', async ({ page }) => {
    await openCompactEditor(page);

    await expect(page.getByRole('complementary', { name: 'Envelope setup' })).toHaveCount(0);
    await expect(page.getByRole('complementary', { name: 'Document inspector' })).toHaveCount(0);
    await expect(page.getByRole('navigation', { name: 'Pages' })).toHaveCount(0);
  });

  test('keeps every toolbar target comfortably tappable', async ({ page }) => {
    await openCompactEditor(page);
    const buttons = page.getByRole('navigation', { name: 'Editor sections' }).getByRole('button');

    const count = await buttons.count();
    expect(count).toBe(6);
    for (let index = 0; index < count; index += 1) {
      const box = await buttons.nth(index).boundingBox();
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.width).toBeGreaterThanOrEqual(44);
    }
  });

  test('opens each section in its own bottom sheet', async ({ page }) => {
    await openCompactEditor(page);

    for (const [trigger, title] of [
      ['Open Setup', 'Setup'],
      ['Open Add Field', 'Add Field'],
      ['Open Properties', 'Properties'],
      ['Open AI', 'AI Suggestions'],
    ]) {
      await page.getByRole('button', { name: trigger }).click();
      const sheet = page.getByRole('dialog', { name: title });
      await expect(sheet).toBeVisible();
      // Anchored to the bottom, within thumb reach, and never wider than the screen.
      const box = await sheet.boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(PHONE.width + 1);
      expect(box.y + box.height).toBeGreaterThan(PHONE.height / 2);

      await page.getByRole('button', { name: `Close ${title}` }).click();
      await expect(sheet).toHaveCount(0);
    }
  });

  test('closes a sheet on Escape and gives focus back to its trigger', async ({ page }) => {
    await openCompactEditor(page);
    const trigger = page.getByRole('button', { name: 'Open Setup' });
    await trigger.click();
    await expect(page.getByRole('dialog', { name: 'Setup' })).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Setup' })).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });

  test('places a field from the Add Field sheet onto the document', async ({ page }) => {
    await openCompactEditor(page);
    await uploadPdf(page);

    // Picking the type closes the sheet and gives focus back to its trigger.
    await addFieldFromSheet(page, 'Text');
    await expect(page.getByRole('button', { name: 'Open Add Field' })).toBeFocused();

    await expect(page.getByRole('group', { name: /text field on page 1/ }).first()).toBeInViewport();
    // The toolbar states the count, so the sheet does not have to stay open.
    await expect(page.getByRole('button', { name: 'Open Fields, 1' })).toBeVisible();
  });

  test('opens the document fitted to the screen and adds fields where they can be seen @mobile', async ({ page }) => {
    await openCompactEditor(page);
    await uploadPdf(page);
    const pdfPage = page.locator('[data-page-num="1"]').first();

    // The whole width of the page, border and all, is on screen as soon as it
    // opens, and the canvas never scrolls sideways.
    const { width: screenWidth } = page.viewportSize();
    await expect.poll(async () => {
      const box = await pdfPage.boundingBox();
      return box && box.width > 0 && box.x >= 0 && box.x + box.width <= screenWidth;
    }, { timeout: 10_000 }).toBe(true);
    expect((await canvasState(page)).overflowsSideways).toBe(false);

    // The page badge keeps its place above the page, off the document.
    const pageBox = await pdfPage.boundingBox();
    const badge = await pdfPage.getByText('Page 1 / 1', { exact: true }).boundingBox();
    expect(badge.y + badge.height).toBeLessThanOrEqual(pageBox.y + 1);

    // Each field type, picked from the sheet as a phone user does: the sheet
    // closes, and the new field is on screen above the toolbar, clear of the others.
    const toolbarTop = (await page.getByRole('navigation', { name: 'Editor sections' }).boundingBox()).y;
    const placed = [];
    for (const [name, type] of [['Text', 'text'], ['Date Signed', 'date'], ['Checkbox', 'checkbox'], ['Signature', 'signature'], ['Initial', 'initial']]) {
      await addFieldFromSheet(page, name);
      const field = page.getByRole('group', { name: new RegExp(`, ${type} field on page 1`) });
      await expect(field).toBeInViewport();
      const box = await field.boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(screenWidth);
      expect(box.y).toBeGreaterThanOrEqual((await canvasState(page)).top);
      expect(box.y + box.height).toBeLessThanOrEqual(toolbarTop);
      for (const other of placed) expect(apart(box, other)).toBe(true);
      placed.push(box);
    }
    await expect(page.getByRole('button', { name: 'Open Fields, 5' })).toBeVisible();

    // A label shows whole or not at all: never a cut word.
    const labels = await page.locator('[role="group"][aria-label*="field on page 1"] .label-input')
      .evaluateAll((inputs) => inputs.map((input) => ({
        value: input.value,
        shown: getComputedStyle(input).visibility === 'visible',
        cut: input.scrollWidth > input.clientWidth + 1,
      })));
    expect(labels.filter(({ shown, cut }) => shown && cut)).toEqual([]);
    expect(labels.find(({ value }) => value === 'Text')).toMatchObject({ shown: true, cut: false });
  });

  test('fits a narrow phone without scrolling it sideways, on open and with Fit Width @mobile', async ({ page }) => {
    for (const viewport of [{ width: 360, height: 780 }, { width: 320, height: 640 }]) {
      await openCompactEditor(page, viewport);
      await uploadPdf(page);
      const pdfPage = page.locator('[data-page-num="1"]').first();
      for (const step of ['open', 'Fit Width']) {
        if (step === 'Fit Width') await page.getByRole('button', { name: 'Fit Width' }).click();
        await expect.poll(async () => {
          const box = await pdfPage.boundingBox();
          return box && box.width > 0 && box.x >= 0 && box.x + box.width <= viewport.width;
        }, { timeout: 10_000, message: `${viewport.width}px, ${step}` }).toBe(true);
        expect((await canvasState(page)).overflowsSideways, `${viewport.width}px, ${step}`).toBe(false);
      }
      // The zoom is stated as it is, and zooming out never enlarges the page.
      const width = (await pdfPage.boundingBox()).width;
      await page.getByRole('button', { name: 'Zoom out' }).click();
      expect((await pdfPage.boundingBox()).width).toBeLessThanOrEqual(width);
      await expect(page.getByRole('button', { name: /^Reset zoom to 100 percent, currently/ }))
        .toHaveAccessibleName(`Reset zoom to 100 percent, currently ${Math.round(((width - 4) / 700) * 100)} percent`);
    }
  });

  test('keeps the page badge in view after Go to page @mobile', async ({ page }) => {
    await openCompactEditor(page);
    await uploadPdf(page, 3);

    // Go to page from the Pages sheet: the active page at open depends on which
    // pages first showed, so Next page would not name a fixed page.
    await page.getByRole('button', { name: 'Open Pages' }).click();
    await page.getByRole('button', { name: /^Page 2,/ }).click();
    await expect(page.getByRole('dialog', { name: 'Pages' })).toHaveCount(0);
    const badge = page.locator('[data-page-num="2"]').getByText('Page 2 / 3', { exact: true });
    // Wait for the smooth scroll to settle, then the badge is inside the canvas.
    let last = null;
    await expect.poll(async () => {
      const { y } = await badge.boundingBox();
      const settled = last !== null && Math.abs(y - last) < 0.5;
      last = y;
      return settled;
    }, { timeout: 10_000, intervals: [200] }).toBe(true);
    const box = await badge.boundingBox();
    const canvas = await canvasState(page);
    expect(box.y).toBeGreaterThanOrEqual(canvas.top);
    expect(box.y + box.height).toBeLessThanOrEqual(canvas.bottom);
  });

  test('adds a field to the page on screen when the active page is out of view @mobile', async ({ page }) => {
    await openCompactEditor(page);
    await uploadPdf(page, 3);

    // Zoomed in until a page is more than twice the canvas each way, so no page
    // can be half on screen, which is what moves the active page.
    const zoomReset = page.getByRole('button', { name: /^Reset zoom to 100 percent, currently/ });
    const zoomPercent = async () => Number((await zoomReset.getAttribute('aria-label')).match(/currently (\d+) percent/)[1]);
    for (let step = 0; step < 30 && (await zoomPercent()) < 165; step += 1) {
      await page.getByRole('button', { name: 'Zoom in' }).click();
    }
    // The pages render at the new width a moment later; wait for the layout to hold still.
    let last = null;
    await expect.poll(async () => {
      const now = await page.evaluate(() => {
        const pageEl = document.querySelector('[data-page-num="1"]');
        const scroller = pageEl.parentElement.closest('.overflow-y-auto');
        const tall = pageEl.offsetHeight > 2 * scroller.clientHeight && pageEl.offsetWidth > 2 * scroller.clientWidth;
        return tall ? `${pageEl.offsetHeight}:${scroller.scrollTop}` : null;
      });
      const still = now !== null && now === last;
      last = now;
      return still;
    }, { intervals: [300], timeout: 15_000 }).toBe(true);

    // Go to page 3, then straight back to the top of page 1 before the scroll
    // starts: page 3 is the active page, and only page 1 is on screen.
    await page.getByRole('button', { name: 'Open Pages' }).click();
    await page.getByRole('button', { name: /^Page 3,/ }).evaluate((card) => {
      const scroller = document.querySelector('[data-page-num="1"]').parentElement.closest('.overflow-y-auto');
      card.click();
      scroller.style.scrollBehavior = 'auto';
      scroller.scrollTop = 0;
    });
    const pageTools = page.getByRole('toolbar', { name: 'Document canvas tools' });
    await expect(pageTools.getByText('Page 3 / 3', { exact: true })).toBeVisible();
    await expect(page.locator('[data-page-num="3"]')).not.toBeInViewport();

    await addFieldFromSheet(page, 'Text');
    const field = page.getByRole('group', { name: /text field on page/ });
    await expect(field).toHaveAccessibleName(/text field on page 1/);
    await expect(field).toBeInViewport();
    // The active page follows the field.
    await expect(pageTools.getByText('Page 1 / 3', { exact: true })).toBeVisible();
  });

  test('places a new field inside a pinch-zoomed view @mobile', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium' || !test.info().project.use?.hasTouch, 'Needs a touch screen in Chromium.');
    await openCompactEditor(page);
    await uploadPdf(page);

    // Pinch-zoomed in 2.5 times on the top left of the screen.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 2.5 });
    await expect.poll(() => page.evaluate(() => window.visualViewport.scale)).toBe(2.5);

    // Taps by event: the toolbar is outside the zoomed-in view.
    await page.getByRole('button', { name: 'Open Add Field' }).dispatchEvent('click');
    await page.getByRole('button', { name: 'Add Text field', exact: true }).dispatchEvent('click');
    await expect(page.getByRole('dialog', { name: 'Add Field' })).toHaveCount(0);

    const { field, view } = await page.evaluate(() => {
      const box = document.querySelector('[role="group"][aria-label*="text field on page 1"]').getBoundingClientRect();
      const viewport = window.visualViewport;
      return {
        field: { left: box.left, top: box.top, right: box.right, bottom: box.bottom },
        view: { left: viewport.offsetLeft, top: viewport.offsetTop, right: viewport.offsetLeft + viewport.width, bottom: viewport.offsetTop + viewport.height },
      };
    });
    expect(field.left).toBeGreaterThanOrEqual(view.left);
    expect(field.right).toBeLessThanOrEqual(view.right);
    expect(field.top).toBeGreaterThanOrEqual(view.top);
    expect(field.bottom).toBeLessThanOrEqual(view.bottom);
    await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 });
  });

  test('measures a label again when its type changes after it was measured @mobile', async ({ page }) => {
    await openCompactEditor(page);
    await uploadPdf(page);
    await addFieldFromSheet(page, 'Text');
    const label = page.locator('[role="group"][aria-label*="text field on page 1"] .label-input');
    await expect(label).toHaveCSS('visibility', 'visible');

    // What Inter arriving after the fallback font does (`font-display: swap`):
    // the same label, in wider type, after it was measured.
    await page.addStyleTag({ content: '.label-input, [data-label-measure] { letter-spacing: 1em !important; }' });
    await expect(label).toHaveCSS('visibility', 'hidden');
    const cut = await label.evaluate((input) => input.scrollWidth > input.clientWidth + 1);
    expect(cut).toBe(true);
  });

  test('resizes a placed field with a finger, to the end of the drag @mobile', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium' || !test.info().project.use?.hasTouch, 'Needs a touch screen in Chromium.');
    await openCompactEditor(page);
    await uploadPdf(page);
    await addFieldFromSheet(page, 'Text');

    await page.getByRole('group', { name: /text field on page 1/ }).first().focus();
    const handle = page.locator('.resize-handle').first();
    await expect(handle).toBeVisible();
    const field = handle.locator('..');
    const before = await field.boundingBox();
    const box = await handle.boundingBox();

    // Playwright's touchscreen only taps, so the drag goes through the browser's
    // own touch input. From a handle the browser may pan, it takes the drag over
    // for a scroll after a few pixels, and the field stops growing there.
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await touch('touchStart', [{ x, y }]);
    for (let step = 1; step <= 8; step += 1) await touch('touchMove', [{ x: x + step * 10, y: y + step * 4 }]);
    await touch('touchEnd', []);

    // The drag was 80 by 32 pixels; the field follows it to the end.
    const after = await field.boundingBox();
    expect(after.width - before.width).toBeGreaterThan(72);
    expect(after.height - before.height).toBeGreaterThan(28);
  });

  test('never overflows the document horizontally', async ({ page }) => {
    await openCompactEditor(page);
    await page.getByRole('button', { name: 'Open Setup' }).click();

    const geometry = await page.evaluate(() => ({
      viewport: window.innerWidth,
      documentWidth: document.documentElement.scrollWidth,
    }));
    expect(geometry.documentWidth).toBeLessThanOrEqual(geometry.viewport);
  });

  test('has no serious/critical or contrast violations in the compact chrome', async ({ page }) => {
    await openCompactEditor(page);
    await page.getByRole('button', { name: 'Open Setup' }).click();
    await expect(page.getByRole('dialog', { name: 'Setup' })).toBeVisible();

    /*
     * Scoped to the sheet panel itself, not `[role="dialog"]`: at this width the
     * company shell also keeps its own navigation drawer in the DOM, and its
     * markup is not what this spec is asserting on.
     *
     * Selected by the CHROME CONTRACT rather than by a radius utility: the
     * bottom-sheet radius lives in `Modal.css`, not in the call site's class
     * list, and a selector that matches nothing silently shrinks the scope to
     * "the editor nav only" — this would quietly stop checking the sheet.
     */
    const sheetPanel = '.ds-modal[data-placement="bottom"] .ds-modal__panel';
    /*
     * Assert the scope before using it. axe throws only when NO include matches
     * anything, and the second include below always matches — so a sheet
     * selector that stopped matching would quietly shrink this test to "the
     * editor nav only" and still report green. Verified by pointing the
     * selector at a placement that does not exist: the test passed.
     */
    await expect(page.locator(sheetPanel)).toHaveCount(1);

    const { violations } = await new AxeBuilder({ page })
      .include(sheetPanel)
      .include('nav[aria-label="Editor sections"]')
      .analyze();
    const serious = violations
      .filter((v) => v.impact === 'serious' || v.impact === 'critical')
      .map((v) => `${v.id} [${v.impact}] x${v.nodes.length}`);
    expect(serious).toEqual([]);
    expect(violations.filter((v) => v.id === 'color-contrast')).toEqual([]);
  });
});
