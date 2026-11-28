const { test, expect } = require('@playwright/test');

/**
 * The fields a signer fills, on a phone, over a real document.
 *
 * `?e2eSign=document` (E2E test mode only) serves a one-page agreement drawn as
 * a real PDF with fields as closely spaced as a real form's
 * (`src/features/signing/hooks/e2eSigningDocument.js`); every name and value is
 * made up and nothing reaches a server. At fit-width a phone shows about 0.6 CSS
 * px per PDF point, so a line of text is a 10px box and a checkbox 7px: the
 * scale at which text was clipped and a tap on one field landed on its
 * neighbour's invisible touch margin. A line most of the page wide stays short
 * even after the focus zoom (which may not make it wider than the screen), and
 * a narrow box carries a label longer than it holds.
 *
 * Every tap is a real touch (`page.touchscreen.tap`), hit-tested by the browser.
 */

const URL = '/sign/e2e-company/e2e-document?token=e2e-token&e2eSign=document';
const WIDTHS = [375, 390, 412];

const TEXT_FIELDS = ['name', 'cdl', 'address', 'phone'];
const DATE_FIELDS = ['start', 'signed'];
const CHECKBOXES = ['ack1', 'ack2'];
const SHEETS = { ini: /Draw your initials/i, sig: /Draw your signature/i };
/** The smallest text a field shows at rest (`FIELD_TEXT` in `signerFieldStyle.js`). */
const MIN_TEXT_PX = 6;

async function openDocument(page, width) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(URL);
    await expect(page.getByText('Driver Employment Agreement').first()).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button', { name: /I Agree - Proceed to Sign/i }).click();
    await expect(page.locator('[data-signer-input="name"]')).toBeVisible({ timeout: 20_000 });
    // The fields take input once the page canvas has painted.
    await expect(page.getByText(/Rendering page 1/)).toHaveCount(0, { timeout: 20_000 });
}

const zoomLabel = (page) => page.getByRole('group', { name: 'Document zoom' }).locator('[aria-live]');

/** Back to fit-width with nothing focused, where the fields are closest together. */
async function backToFitWidth(page) {
    await page.evaluate(() => document.activeElement?.blur());
    await expect(async () => {
        if ((await zoomLabel(page).textContent()) !== '100%') {
            await page.getByRole('button', { name: 'Zoom out' }).click();
        }
        await expect(zoomLabel(page)).toHaveText('100%', { timeout: 500 });
    }).toPass({ timeout: 10_000 });
}

async function fieldBox(page, id) {
    const box = await page.locator(`[data-field-id="${id}"]`).boundingBox();
    expect(box, `field ${id} is laid out`).toBeTruthy();
    return box;
}

async function tapCentre(page, id) {
    const box = await fieldBox(page, id);
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
}

const checkedState = (page) => Promise.all(
    CHECKBOXES.map((id) => page.locator(`[data-field-id="${id}"] input[type="checkbox"]`).isChecked()),
);

/** Whether the focus ring is drawn on a control (the ring is a box shadow). */
const ringShows = (locator) => locator.evaluate((el) => getComputedStyle(el).boxShadow !== 'none');

test.describe('Signer fields over a real document on a phone', () => {
    test.describe.configure({ timeout: 90_000 });
    test.use({ hasTouch: true });

    for (const width of WIDTHS) {
        test(`a tap on the middle of each field reaches that field at ${width}px @mobile`, async ({ page }) => {
            await openDocument(page, width);

            for (const id of CHECKBOXES) {
                const before = await checkedState(page);
                await tapCentre(page, id);
                const expected = CHECKBOXES.map((other, i) => (other === id ? !before[i] : before[i]));
                await expect.poll(() => checkedState(page), { message: `tap on ${id}` }).toEqual(expected);
                // A tap leaves no focus ring behind; the keyboard brings one.
                const box = page.locator(`[data-field-id="${id}"] input[type="checkbox"]`);
                await expect(box).toBeFocused();
                expect(await ringShows(box), `ring after a tap on ${id}`).toBe(false);
            }

            for (const [id, sheetName] of Object.entries(SHEETS)) {
                await tapCentre(page, id);
                const sheet = page.getByRole('dialog', { name: sheetName });
                await expect(sheet, `tap on ${id}`).toBeVisible();
                await sheet.getByRole('button', { name: 'Cancel' }).click();
                await expect(sheet).toBeHidden();
            }

            for (const id of [...TEXT_FIELDS, ...DATE_FIELDS]) {
                await backToFitWidth(page);
                await tapCentre(page, id);
                await expect(page.locator(`[data-signer-input="${id}"]`), `tap on ${id}`).toBeFocused();
            }
        });
    }

    test('a tap beside a small field, in its own margin, reaches that field @mobile', async ({ page }) => {
        await openDocument(page, 375);

        // Below the second checkbox: nothing else is near, so its margin reaches 8px down.
        const below = await fieldBox(page, 'ack2');
        await page.touchscreen.tap(below.x + below.width / 2, below.y + below.height + 8);
        await expect.poll(() => checkedState(page)).toEqual([false, true]);

        // To the right of the first, over the words it confirms.
        const right = await fieldBox(page, 'ack1');
        await page.touchscreen.tap(right.x + right.width + 8, right.y + right.height / 2);
        await expect.poll(() => checkedState(page)).toEqual([true, true]);

        // Just under the initials box opens the initials sheet.
        const initials = await fieldBox(page, 'ini');
        await page.touchscreen.tap(initials.x + initials.width / 2, initials.y + initials.height + 6);
        await expect(page.getByRole('dialog', { name: /Draw your initials/i })).toBeVisible();
    });

    test('the keyboard brings the focus ring to a checkbox and the initials box @mobile', async ({ page }) => {
        await openDocument(page, 390);
        await page.locator('[data-field-id="ack1"] input').focus();
        await page.keyboard.press('Tab');
        const second = page.locator('[data-field-id="ack2"] input');
        await expect(second).toBeFocused();
        expect(await ringShows(second)).toBe(true);
        await page.keyboard.press('Tab');
        const initials = page.locator('[data-field-id="ini"] button');
        await expect(initials).toBeFocused();
        expect(await ringShows(initials)).toBe(true);
    });

    test('no field covers another field, and no text is cut off before typing @mobile', async ({ page }) => {
        for (const width of WIDTHS) {
            await openDocument(page, width);

            // Five points inside every field's box belong to that field.
            const strays = await page.evaluate(() => {
                const found = [];
                for (const overlay of document.querySelectorAll('[data-field-id]')) {
                    const r = overlay.getBoundingClientRect();
                    const points = [[0.5, 0.5], [0.2, 0.2], [0.8, 0.2], [0.2, 0.8], [0.8, 0.8]];
                    for (const [fx, fy] of points) {
                        const hit = document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy);
                        const owner = hit?.closest('[data-field-id]')?.dataset.fieldId ?? hit?.tagName ?? 'nothing';
                        if (owner !== overlay.dataset.fieldId) found.push(`${overlay.dataset.fieldId} → ${owner}`);
                    }
                }
                return found;
            });
            expect(strays, `at ${width}px`).toEqual([]);

            // Every visible piece of field text fits its box: its size within the
            // box's height, its width within the box's width.
            const clipped = await page.evaluate((minPx) => {
                const found = [];
                const ctx = document.createElement('canvas').getContext('2d');
                const textWidth = (text, style) => {
                    ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
                    return ctx.measureText(text).width;
                };
                for (const overlay of document.querySelectorAll('[data-field-id]')) {
                    const id = overlay.dataset.fieldId;
                    for (const el of overlay.querySelectorAll('*')) {
                        const style = getComputedStyle(el);
                        if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) continue;
                        const size = parseFloat(style.fontSize);
                        const isTextInput = el.tagName === 'INPUT' && el.type !== 'checkbox';
                        const ownText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
                        if (!isTextInput && !ownText) continue;
                        if (size > el.clientHeight + 0.5) found.push(`${id}: ${size}px text in a ${el.clientHeight}px box`);
                        // Text wider than its box may only end in an ellipsis, at
                        // the smallest size: never cut off mid-word.
                        const ellipsis = style.textOverflow === 'ellipsis' && size <= minPx;
                        if (isTextInput) {
                            const shown = el.value || el.placeholder || (el.type === 'date' ? 'mm/dd/yyyy' : '');
                            if (textWidth(shown, style) > el.clientWidth + 0.5 && !ellipsis) found.push(`${id}: "${shown}" wider than its box`);
                        } else if (el.scrollWidth > el.clientWidth + 1 && !ellipsis) {
                            found.push(`${id}: "${el.textContent.trim()}" wider than its box`);
                        }
                    }
                    if (overlay.dataset.fieldType === 'checkbox') {
                        const box = overlay.getBoundingClientRect();
                        const input = overlay.querySelector('input').getBoundingClientRect();
                        if (input.width < box.width - 1 || input.height < box.height - 1) found.push(`${id}: checkbox smaller than its box`);
                    }
                }
                return found;
            }, MIN_TEXT_PX);
            expect(clipped, `at ${width}px`).toEqual([]);
        }
    });

    test('a tapped text field grows to a typing size and stays wholly on screen @mobile', async ({ page }) => {
        // Where every field sits on its page, as shares of the page's size.
        const placesOnPage = () => page.evaluate(() => {
            const sheet = document.querySelector('[data-signing-page="1"]');
            const s = sheet.getBoundingClientRect();
            const left = s.left + sheet.clientLeft;
            const top = s.top + sheet.clientTop;
            return [...document.querySelectorAll('[data-field-id]')].map((overlay) => {
                const r = overlay.getBoundingClientRect();
                return [(r.left - left) / sheet.clientWidth, (r.top - top) / sheet.clientHeight,
                    r.width / sheet.clientWidth, r.height / sheet.clientHeight];
            });
        });
        const expectSamePlaces = (now, before, message) => {
            expect(now.length, message).toBe(before.length);
            now.forEach((shares, i) => shares.forEach((share, j) => {
                expect(Math.abs(share - before[i][j]), `${message}: field ${i + 1}`).toBeLessThan(0.002);
            }));
        };

        for (const width of WIDTHS) {
            // `address` is most of the page wide: the zoom stops at the screen's
            // width, so the field stays short and its input stands taller.
            for (const id of ['name', 'start', 'address']) {
                await openDocument(page, width);
                const atRest = await placesOnPage();
                await tapCentre(page, id);
                const input = page.locator(`[data-signer-input="${id}"]`);
                await expect(input).toBeFocused();
                // Typed text, descenders and all ("g", "p", "y").
                if (id !== 'start') await page.keyboard.type('Pat Example, Springfield');

                await expect(async () => {
                    const placed = await input.evaluate((el) => {
                        const r = el.getBoundingClientRect();
                        const s = document.querySelector('[data-signing-scroller]').getBoundingClientRect();
                        return {
                            left: r.left, right: r.right, top: r.top, bottom: r.bottom, height: r.height,
                            fontSize: parseFloat(getComputedStyle(el).fontSize),
                            lineHeight: parseFloat(getComputedStyle(el).lineHeight),
                            clientHeight: el.clientHeight,
                            scrollHeight: el.scrollHeight,
                            viewLeft: s.left, viewRight: s.right, viewTop: s.top, viewBottom: s.bottom,
                        };
                    });
                    // 16px while typing (an iPhone zooms the page for less), its
                    // whole line inside the input: nothing clipped.
                    expect(placed.fontSize).toBeGreaterThanOrEqual(16);
                    expect(placed.clientHeight).toBeGreaterThanOrEqual(placed.lineHeight);
                    expect(placed.scrollHeight).toBeLessThanOrEqual(placed.clientHeight);
                    expect(placed.left).toBeGreaterThanOrEqual(placed.viewLeft);
                    expect(placed.right).toBeLessThanOrEqual(placed.viewRight);
                    expect(placed.top).toBeGreaterThanOrEqual(placed.viewTop);
                    expect(placed.bottom).toBeLessThanOrEqual(placed.viewBottom);
                    // The input itself is what shows: nothing in the field is
                    // painted over it (a date's label text steps aside).
                    const cover = await input.evaluate((el) => [...el.closest('[data-field-id]').querySelectorAll('span')]
                        .filter((span) => !span.hasAttribute('data-touch-margin') && span.checkVisibility())
                        .map((span) => span.textContent));
                    expect(cover, 'text laid over the focused input').toEqual([]);
                    expect(await input.evaluate((el) => getComputedStyle(el).opacity)).toBe('1');
                }, `${id} at ${width}px`).toPass({ timeout: 5_000 });
                // Typing in one field moves no field on the document.
                expectSamePlaces(await placesOnPage(), atRest, `${id} at ${width}px`);
            }
        }
    });

    test('filled in and submitted from the document @mobile', async ({ page }) => {
        await openDocument(page, 390);
        await expect(page.getByRole('status').filter({ hasText: /to fill/ })).toContainText('7');

        await page.locator('[data-signer-input="name"]').fill('Pat Example');
        await page.locator('[data-signer-input="cdl"]').fill('X0000000');
        await page.locator('[data-signer-input="start"]').fill('2026-12-01');
        await page.locator('[data-signer-input="signed"]').fill('2026-11-28');
        await page.locator('[data-signer-input="signed"]').blur();
        // The stored value stays YYYY-MM-DD; the document shows it the US way.
        await expect(page.locator('[data-signer-input="start"]')).toHaveValue('2026-12-01');
        await expect(page.locator('[data-field-id="start"]')).toContainText('12/01/2026');

        await backToFitWidth(page);
        await tapCentre(page, 'ack1');
        for (const id of ['ini', 'sig']) {
            await tapCentre(page, id);
            const sheet = page.getByRole('dialog', { name: SHEETS[id] });
            await expect(sheet).toBeVisible();
            const canvas = sheet.getByTestId('signature-sheet-canvas');
            const box = await canvas.boundingBox();
            await page.mouse.move(box.x + 40, box.y + 60);
            await page.mouse.down();
            for (let i = 1; i <= 8; i += 1) await page.mouse.move(box.x + 40 + i * 12, box.y + 60 + (i % 2) * 24, { steps: 2 });
            await page.mouse.up();
            await sheet.getByRole('button', { name: /Adopt & continue/i }).click();
            await expect(sheet).toBeHidden();
            // The focus comes back to the stamped field, with no ring left on the ink.
            const stamped = page.locator(`[data-field-id="${id}"] button`);
            await expect(stamped).toBeFocused();
            expect(await ringShows(stamped), `ring on ${id} after adopting`).toBe(false);
            await backToFitWidth(page);
        }

        await expect(page.getByRole('status').filter({ hasText: /All done/ })).toBeVisible();
        await page.getByRole('button', { name: /Finish & Submit/i }).click();
        await expect(page.getByText('Document Signed!')).toBeVisible({ timeout: 15_000 });
    });
});
