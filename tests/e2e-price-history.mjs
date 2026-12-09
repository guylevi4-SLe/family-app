// Two phones in one family and one in another: the price on a row, its arrow
// when the last price is above the cheapest, and the history sheet a tap away,
// also offline, synced to the other phone, and never seen by another family.
//
// Run against the emulators and a preview build (see tests/run-e2e.sh):
//   node tests/e2e-price-history.mjs
import { chromium, devices } from 'playwright';
import assert from 'node:assert/strict';

const BASE = process.env.APP_URL ?? 'http://localhost:4173';
const executablePath = process.env.CHROMIUM_PATH || undefined;
const SHOTS = process.env.SCREENSHOT_DIR;
const phone = { ...devices['iPhone 13'] };
delete phone.defaultBrowserType;
const step = (m) => console.log(`\n▶ ${m}`);
const ok = (m) => console.log(`  ✓ ${m}`);
// Fresh users each run, so the emulators need not be restarted.
const RUN = Math.random().toString(36).replace(/[^a-z]/g, '').slice(0, 5);

async function newPhone(browser, name) {
  const context = await browser.newContext({ ...phone, locale: 'he-IL' });
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log(`  [${name} page error] ${e.message}`));
  await context.addInitScript(() => localStorage.setItem('startScreen', 'list'));
  await page.goto(BASE);
  await page.getByPlaceholder('שם לבדיקה (באנגלית)').fill(`${name}${RUN}`);
  await page.getByRole('button', { name: 'כניסת בדיקה' }).click();
  return { context, page };
}
const openList = async (p) => {
  const box = p.page.getByLabel('הוספת מוצרים');
  await p.page.getByRole('button', { name: /רשימת הקניות/ }).or(box).first().waitFor({ timeout: 15000 });
  if (!(await box.count())) await p.page.getByRole('button', { name: /רשימת הקניות/ }).click();
  await box.waitFor();
};
const row = (p, name) => p.page.locator('.dept:not(.bought):not(.staples) .row:not(.staple-row)', { has: p.page.locator('.name', { hasText: new RegExp(`^${name}$`) }) });
async function add(p, text) {
  const box = p.page.getByLabel('הוספת מוצרים');
  await box.fill(text);
  await box.press('Enter');
  await row(p, text).waitFor();
}
async function addPrice(p, name, price, store) {
  await row(p, name).getByRole('button', { name: `עריכת ${name}` }).click();
  const sheet = p.page.getByRole('dialog', { name: `עריכת ${name}` });
  await sheet.getByLabel('מחיר חדש').fill(price);
  await sheet.getByLabel('חנות').fill(store);
  await sheet.getByRole('button', { name: 'הוספה', exact: true }).click();
  await sheet.getByRole('list', { name: 'היסטוריית מחירים' }).getByText(store).first().waitFor();
  await sheet.getByRole('button', { name: 'שמירה', exact: true }).click();
  await sheet.waitFor({ state: 'detached' });
}
const tag = (p, name) => row(p, name).locator('.price-tag');

async function main() {
  const browser = await chromium.launch({ executablePath });
  try {
    step('Dad: one price shows on the row, no arrow');
    const dad = await newPhone(browser, 'dad');
    await dad.page.getByRole('button', { name: /ליצור משפחה חדשה/ }).click();
    await dad.page.getByLabel('שם המשפחה').fill('משפחת בדיקה');
    await dad.page.getByRole('button', { name: 'יצירת משפחה' }).click();
    await openList(dad);
    await add(dad, 'חלב');
    await add(dad, 'לחם');
    await addPrice(dad, 'חלב', '6.90', 'רמי לוי');
    await tag(dad, 'חלב').getByText('₪6.90').waitFor();
    assert.equal(await tag(dad, 'חלב').locator('.price-up').count(), 0);
    ok('last price on the row, no arrow with a single price');

    step('A dearer price: arrow on the row, history with cheapest and average');
    await addPrice(dad, 'חלב', '7.90', 'שופרסל');
    await tag(dad, 'חלב').getByText('₪7.90').waitFor();
    await tag(dad, 'חלב').locator('.price-up').waitFor();
    assert.equal(await tag(dad, 'חלב').getAttribute('aria-label'), 'מחיר אחרון ₪7.90 בשופרסל, יקר מהזול ששילמתם ₪6.90');
    const rowH = await row(dad, 'חלב').evaluate((el) => el.getBoundingClientRect().height);
    const plainH = await row(dad, 'לחם').evaluate((el) => el.getBoundingClientRect().height);
    assert.equal(rowH, plainH, 'the arrow does not make the row taller');
    if (SHOTS) await dad.page.screenshot({ path: `${SHOTS}/row-arrow.png` });
    await tag(dad, 'חלב').click();
    const hist = dad.page.getByRole('dialog', { name: 'מחירים של חלב' });
    const summary = hist.locator('.price-summary');
    assert.match(await summary.innerText(), /אחרון\s*₪7.90/);
    assert.match(await summary.innerText(), /הכי זול\s*₪6.90\s*רמי לוי/);
    assert.match(await summary.innerText(), /ממוצע\s*₪7.40/);
    assert.equal(await hist.getByRole('list', { name: 'היסטוריית מחירים' }).locator('li').count(), 2);
    assert.equal(await dad.page.getByRole('dialog', { name: 'עריכת חלב' }).count(), 0, 'the price opens the history, not the edit sheet');
    assert.equal(await row(dad, 'חלב').locator('.check-area').getAttribute('aria-pressed'), 'false', 'tapping the price does not tick the item');
    if (SHOTS) await dad.page.screenshot({ path: `${SHOTS}/history.png` });
    await hist.getByRole('button', { name: 'עריכת המוצר' }).click();
    await dad.page.getByRole('dialog', { name: 'עריכת חלב' }).waitFor();
    await hist.waitFor({ state: 'detached' });
    await dad.page.getByRole('dialog', { name: 'עריכת חלב' }).getByRole('button', { name: 'שמירה', exact: true }).click();
    ok('history sheet: last, cheapest with its store, average, every price; editing a tap further');

    step('Mom joins; she goes offline, adds a cheaper price, and it reaches Dad after reconnecting');
    await dad.page.getByLabel('הגדרות').click();
    await dad.page.getByRole('button', { name: 'יצירת הזמנה' }).click();
    const code = (await dad.page.locator('.invite code').first().textContent()).trim();
    const mom = await newPhone(browser, 'mom');
    await mom.page.getByLabel('קוד הזמנה').fill(code);
    await mom.page.getByRole('button', { name: 'שליחת בקשה להצטרפות' }).click();
    await mom.page.getByText('ממתין לאישור').waitFor();
    await dad.page.getByRole('button', { name: 'אישור', exact: true }).click();
    await dad.page.getByRole('dialog').getByLabel('סגירה').click();
    await openList(mom);
    await tag(mom, 'חלב').locator('.price-up').waitFor({ timeout: 15000 });
    ok('mom sees the same price and arrow');
    await mom.page.waitForFunction(() => navigator.serviceWorker?.controller != null, null, { timeout: 15000 }).catch(async () => {
      await mom.page.reload();
      await mom.page.waitForFunction(() => navigator.serviceWorker?.controller != null);
    });
    await mom.context.setOffline(true);
    await mom.page.reload();
    await openList(mom);
    await tag(mom, 'חלב').locator('.price-up').waitFor({ timeout: 15000 });
    await tag(mom, 'חלב').click();
    await mom.page.getByRole('dialog', { name: 'מחירים של חלב' }).locator('.price-summary').getByText('₪6.90').waitFor();
    await mom.page.getByRole('dialog', { name: 'מחירים של חלב' }).getByRole('button', { name: 'סגירה' }).click();
    ok('offline after a full reload: the row, the arrow and the history are there');
    await addPrice(mom, 'חלב', '5.90', 'מגה');
    await tag(mom, 'חלב').getByText('₪5.90').waitFor();
    assert.equal(await tag(mom, 'חלב').locator('.price-up').count(), 0, 'the cheapest price has no arrow');
    await tag(mom, 'חלב').click();
    const momHist = mom.page.getByRole('dialog', { name: 'מחירים של חלב' });
    assert.equal(await momHist.getByRole('list', { name: 'היסטוריית מחירים' }).locator('li').count(), 3);
    if (SHOTS) await mom.page.screenshot({ path: `${SHOTS}/history-offline.png` });
    await momHist.getByRole('button', { name: 'סגירה' }).click();
    ok('a price added offline shows at once: no arrow, three prices in the history');
    await mom.context.setOffline(false);
    await tag(dad, 'חלב').getByText('₪5.90').waitFor({ timeout: 20000 });
    assert.equal(await tag(dad, 'חלב').locator('.price-up').count(), 0);
    ok('after reconnecting, Dad sees the new price');

    step('Another family never sees these prices');
    const other = await newPhone(browser, 'other');
    await other.page.getByRole('button', { name: /ליצור משפחה חדשה/ }).click();
    await other.page.getByLabel('שם המשפחה').fill('משפחה אחרת');
    await other.page.getByRole('button', { name: 'יצירת משפחה' }).click();
    await openList(other);
    await add(other, 'חלב');
    await other.page.waitForTimeout(1500);
    assert.equal(await tag(other, 'חלב').count(), 0, 'no price from another family');
    ok('the same product in another family has no price');
    console.log('\nALL PASSED');
  } finally {
    await browser.close();
  }
}

main().catch((e) => {
  console.error('\nFAILED:', e.message);
  process.exit(1);
});
