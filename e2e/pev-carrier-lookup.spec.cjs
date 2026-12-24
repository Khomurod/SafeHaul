const { test, expect } = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;

/**
 * The FMCSA block of Initiate PEV, on the loaded dossier (`?e2eDossier=loaded`)
 * with the census answered here: `?e2eSafer=mock` gives the page a placeholder
 * token, only in a browser test, and nothing leaves the machine. Our own copy of
 * the census, a server function, is answered here too: empty unless a test fills it.
 */
const CENSUS = 'https://data.transportation.gov/resource/az4n-8mr2.json**';
const COPY = '**/findFmcsaCarriers';
const PAGE = '/company/drivers/applications?e2eAuth=company_admin&e2eDossier=loaded&e2eSafer=mock';
const CARRIER = {
  dot_number: '1000001', legal_name: 'HILL COUNTRY FLATBED EXPRESS LLC', phy_city: 'AUSTIN',
  phy_state: 'TX', phy_country: 'US', email_address: 'safety@hillcountry.example.com', status_code: 'A',
};

/** Answers every census request; `refuseWhile` true answers "too many requests" instead. */
async function answerCensus(page, refuseWhile = () => false) {
  const asked = [];
  await page.route(CENSUS, async (route) => {
    asked.push(new URL(route.request().url()).searchParams.get('$where'));
    const refused = refuseWhile(asked.length);
    await route.fulfill({
      status: refused ? 429 : 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify(refused ? { message: 'Too many requests' } : [CARRIER]),
    });
  });
  return asked;
}

/** Answers for our own copy of the census, made on Dec 24, 2026, with these carriers for every employer. */
async function answerCopy(page, carriers) {
  await page.route(COPY, (route) => {
    const { employers } = route.request().postDataJSON().data;
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify({ result: { loadedAt: '2026-12-24T16:50:00.000Z', carriers: employers.map(() => carriers) } }),
    });
  });
}

async function openPreviousEmployment(page) {
  await page.goto(PAGE);
  await page.getByRole('row', { name: /Open driver dossier for Maria Garcia/ })
    .getByRole('rowheader').getByText('Maria Garcia', { exact: true }).click();
  const dossier = page.getByRole('dialog', { name: 'Driver dossier' });
  await dossier.getByRole('tab', { name: /^Previous Employment/ }).click();
  await expect(dossier.getByRole('button', { name: 'Initiate PEV' })).toBeVisible();
  return dossier;
}

test.describe('the FMCSA block of Initiate PEV', () => {
  test.describe.configure({ timeout: 90_000 });

  test.beforeEach(({ page }) => answerCopy(page, []));

  test('has the carrier ready when the dialog opens, and fills its email in when it is chosen @mobile', async ({ page }) => {
    const asked = await answerCensus(page);
    const dossier = await openPreviousEmployment(page);
    // Asked by the tab itself, before anything is pressed.
    await expect.poll(() => asked.length).toBe(1);
    expect(asked[0]).toContain("upper('Hill Country Flatbed Express')");

    await dossier.getByRole('button', { name: 'Initiate PEV' }).click();
    const dialog = page.getByRole('dialog', { name: 'Initiate Verification' });
    const row = dialog.getByTestId('fmcsa-row-0');
    await expect(row).toContainText('HILL COUNTRY FLATBED EXPRESS LLC');
    await expect(row).toContainText('Tap to fill it in');
    await expect(dialog.getByLabel('Recipient Email Address')).toHaveValue('');

    await row.click();
    await expect(dialog.getByLabel('Recipient Email Address')).toHaveValue('safety@hillcountry.example.com');
    await expect(row).toContainText('Email from FMCSA filled into the form');
    expect(asked, 'the dialog asked for nothing the tab had already found').toHaveLength(1);
  });

  test('gets past a refused request without anyone pressing anything', async ({ page }) => {
    const asked = await answerCensus(page, (request) => request === 1);
    const dossier = await openPreviousEmployment(page);
    await dossier.getByRole('button', { name: 'Initiate PEV' }).click();
    const dialog = page.getByRole('dialog', { name: 'Initiate Verification' });
    await expect(dialog.getByTestId('fmcsa-row-0')).toContainText('HILL COUNTRY FLATBED EXPRESS LLC');
    expect(asked).toHaveLength(2);
  });

  test('offers Try again while FMCSA keeps refusing @mobile', async ({ page }) => {
    let refusing = true;
    await answerCensus(page, () => refusing);
    const dossier = await openPreviousEmployment(page);
    await dossier.getByRole('button', { name: 'Initiate PEV' }).click();
    const dialog = page.getByRole('dialog', { name: 'Initiate Verification' });
    const block = dialog.getByRole('region', { name: 'FMCSA company match' });
    const tryAgain = block.getByRole('button', { name: 'Try again' });
    await expect(tryAgain).toBeVisible({ timeout: 15_000 });
    await expect(block).toContainText('Could not load FMCSA registry suggestions.');

    const { violations } = await new AxeBuilder({ page }).include('[aria-label="FMCSA company match"]').analyze();
    expect(violations).toEqual([]);
    const width = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    expect(width[0]).toBeLessThanOrEqual(width[1] + 1);

    refusing = false;
    await tryAgain.focus();
    await page.keyboard.press('Enter');
    await expect(block.getByTestId('fmcsa-row-0')).toContainText('HILL COUNTRY FLATBED EXPRESS LLC');
    await expect(tryAgain).toHaveCount(0);
    // The button is gone, and the next Tab goes to the carrier, not to the top of the page.
    await expect(block).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(block.getByTestId('fmcsa-row-0')).toBeFocused();
  });

  test('shows the carrier of our own copy, with its day, while FMCSA refuses @mobile', async ({ page }) => {
    await answerCopy(page, [CARRIER]);
    await answerCensus(page, () => true);
    const dossier = await openPreviousEmployment(page);
    await dossier.getByRole('button', { name: 'Initiate PEV' }).click();
    const dialog = page.getByRole('dialog', { name: 'Initiate Verification' });
    const block = dialog.getByRole('region', { name: 'FMCSA company match' });
    const row = block.getByTestId('fmcsa-row-0');
    await expect(row).toContainText('Includes an email from FMCSA (as of Dec 24, 2026). Tap to fill it in');
    await expect(block.getByRole('button', { name: 'Try again' })).toHaveCount(0);

    await row.click();
    await expect(dialog.getByLabel('Recipient Email Address')).toHaveValue('safety@hillcountry.example.com');
    await expect(row).toContainText('Email from FMCSA (as of Dec 24, 2026) filled into the form');

    const { violations } = await new AxeBuilder({ page }).include('[aria-label="FMCSA company match"]').analyze();
    expect(violations).toEqual([]);
    const width = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    expect(width[0]).toBeLessThanOrEqual(width[1] + 1);
  });
});
