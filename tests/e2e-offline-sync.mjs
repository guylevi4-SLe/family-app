// End-to-end check of the stage-0 acceptance tests on two simulated phones:
// joining with approval, offline use (including a full app restart offline),
// sync after reconnecting, and the merge rules.
//
// Run: npm run test:e2e   (builds against the emulators and starts them)
import { chromium, devices } from 'playwright';
import assert from 'node:assert/strict';

const BASE = process.env.APP_URL ?? 'http://localhost:4173';
const executablePath = process.env.CHROMIUM_PATH || undefined;
const phone = { ...devices['iPhone 13'], defaultBrowserType: undefined };
delete phone.defaultBrowserType;

const step = (m) => console.log(`\n▶ ${m}`);
const ok = (m) => console.log(`  ✓ ${m}`);

/** Opens the calendar screen ('schedule'), or the tasks window on top of it ('tasks'). */
// The calendar's ⋮ menu and floating "+" open a sheet of actions.
async function calMenu(page, button, item) {
  await page.getByRole('button', { name: button, exact: true }).click();
  await page.getByRole('dialog', { name: new RegExp(`^${button}`) }).getByRole('button', { name: item }).click();
}

// The calendar opens on the month grid; "upcoming" is the list of what comes next.
async function upcomingView(page) {
  const toList = page.getByRole('button', { name: 'תצוגת רשימה' });
  if (await toList.count()) await toList.click();
}

// The library's floating "+" offers a new note, list or folder.
async function addNew(scope, item) {
  await scope.getByRole('button', { name: 'הוספה', exact: true }).click();
  await scope.page().getByRole('dialog', { name: /^הוספה/ }).getByRole('button', { name: item }).click();
}

// A new folder from the library: its name, and whether it goes with the notes or the receipts.
async function libFolder(scope, name, where = 'פתקים') {
  await addNew(scope, 'תיקייה חדשה');
  await scope.getByLabel('שם התיקייה').fill(name);
  await scope.getByRole('radiogroup', { name: 'איפה התיקייה' }).getByRole('radio', { name: where }).click();
  await scope.getByRole('button', { name: 'יצירת התיקייה' }).click();
}

async function planner(page, side) {
  await page.getByRole('navigation').getByRole('button', { name: 'יומן' }).click();
  if (side === 'tasks') await calMenu(page, 'אפשרויות', 'משימות');
}

async function newPhone(browser, name) {
  const context = await browser.newContext({ ...phone, locale: 'he-IL' });
  const page = await context.newPage();
  page.on('dialog', (d) => d.accept());
  page.on('pageerror', (e) => console.log(`  [${name} page error] ${e.message}`));
  // These phones chose the shopping list as their start screen (a personal setting).
  await context.addInitScript(() => {
    if (!localStorage.getItem('startScreen')) localStorage.setItem('startScreen', 'list');
  });
  await page.goto(BASE);
  await page.getByPlaceholder('שם לבדיקה (באנגלית)').fill(name);
  await page.getByRole('button', { name: 'כניסת בדיקה' }).click();
  return { context, page, name };
}

const list = (p) => p.page.locator('.list-page');
// The notes screen opens with no section open; this taps one of its three tiles (notes, lists, receipts) open.
async function openSection(page, name) {
  const tile = page.locator('.lists-page .lib-tile', { hasText: name });
  if ((await tile.getAttribute('aria-expanded')) !== 'true') await tile.click();
}
const row = (p, name) => p.page.locator('.row:not(.staple-row)', { has: p.page.locator('.name', { hasText: new RegExp(`^${name}$`) }) });

// Shopping opens on four squares; this goes back to them (if inside one) and opens the named one.
async function goShop(p, label) {
  const back = p.page.locator('.dept-back', { hasText: '→ קניות' });
  if (await back.first().isVisible().catch(() => false)) await back.first().click();
  await p.page.locator('.shop-menu button', { hasText: label }).first().click();
}

async function add(p, text) {
  const box = p.page.getByLabel('הוספת מוצרים');
  await box.fill(text);
  await box.press('Enter');
}

async function names(p) {
  return (await list(p).locator('.dept:not(.bought):not(.staples) .name').allTextContents()).sort();
}

async function waitSynced(p) {
  await p.page.locator('.sync.ok').waitFor({ timeout: 20000 });
}

async function main() {
  const browser = await chromium.launch({ executablePath });
  try {
    step('Dad creates the family and adds products');
    const dad = await newPhone(browser, 'dad');
    await dad.page.getByRole('button', { name: /ליצור משפחה חדשה/ }).click();
    await dad.page.getByLabel('שם המשפחה').fill('משפחת בדיקה');
    await dad.page.getByRole('button', { name: 'יצירת משפחה' }).click();
    await dad.page.getByLabel('הוספת מוצרים').waitFor();
    await add(dad, 'חלב, לחם 2, עגבניות\nשמפו');
    await row(dad, 'לחם').waitFor();
    assert.deepEqual(await names(dad), ['חלב', 'לחם', 'עגבניות', 'שמפו']);
    const depts = await list(dad).locator('.dept h2').allTextContents();
    assert.deepEqual(depts, ['פירות וירקות', 'מוצרי חלב וביצים', 'לחם ומאפים', 'טיפוח, היגיינה ופארם']);
    assert.equal(await row(dad, 'לחם').locator('.qty').textContent(), '2 יח׳', 'a bare number shows as units');
    await add(dad, 'קילו בשר טחון');
    await row(dad, 'בשר טחון').waitFor();
    assert.equal(await row(dad, 'בשר טחון').locator('.qty').textContent(), 'קילו');
    await row(dad, 'בשר טחון').getByRole('button', { name: /עריכת/ }).click();
    await dad.page.getByRole('button', { name: 'מחיקה' }).click();
    ok('4 products added in one line, sorted into departments, quantity parsed ("קילו בשר טחון" too)');
    await dad.page.evaluate(() => {
      window.open = (url) => { window.__shared = String(url); return null; };
    });
    await dad.page.getByRole('button', { name: 'שליחה בוואטסאפ' }).click();
    const sharedUrl = await dad.page.evaluate(() => window.__shared ?? '');
    const shared = new URL(sharedUrl).searchParams.get('text') ?? '';
    assert.match(shared, /\*לחם ומאפים\*\n• לחם \(2 יח׳\)/);
    assert.ok(!shared.includes('\n\n'), 'no blank lines between departments');
    ok('WhatsApp button opens a share with the list grouped by department');

    // Prices: ticking asks nothing; after shopping, "רישום מחירים" under "נקנו" takes prices for the bought items.
    await row(dad, 'לחם').getByRole('button', { name: 'שינוי כמות לחם', exact: true }).click();
    const qtySheet = dad.page.getByRole('dialog', { name: 'עריכת לחם' });
    await qtySheet.getByText('כמות').waitFor();
    assert.equal(await row(dad, 'לחם').locator('.check-area').getAttribute('aria-pressed'), 'false', 'tapping the quantity does not tick the item');
    await qtySheet.getByRole('button', { name: 'דחוף', exact: true }).click();
    if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/urgency-sheet.png` });
    await qtySheet.getByRole('button', { name: 'שמירה', exact: true }).click();
    await qtySheet.waitFor({ state: 'detached' });
    await row(dad, 'לחם').locator('.urgency.high', { hasText: 'דחוף' }).waitFor({ timeout: 10000 });
    if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/urgency-row.png` });
    // Tapping the tag takes it off and does not tick the item.
    await row(dad, 'לחם').getByRole('button', { name: 'הסרת התג דחוף מלחם', exact: true }).click();
    await row(dad, 'לחם').locator('.urgency').waitFor({ state: 'detached' });
    assert.equal(await row(dad, 'לחם').locator('.check-area').getAttribute('aria-pressed'), 'false', 'tapping the tag does not tick the item');
    ok('tapping the quantity opens the edit sheet; an item can be marked urgent and back to normal');
    await add(dad, "קוטג' 3%");
    await row(dad, "קוטג' 3%").locator('.check-area').click();
    assert.equal(await dad.page.getByLabel('מחיר ששולם').count(), 0, 'ticking does not ask for a price');
    if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/bought-toast.png` });
    assert.equal(await dad.page.getByRole('button', { name: 'רישום מחירים' }).count(), 0, 'prices hide while "bought" is closed');
    await goShop(dad, 'נקנו בשבוע האחרון');
    await dad.page.getByRole('button', { name: 'רישום מחירים' }).click();
    const paidSheet = dad.page.getByRole('dialog', { name: 'מחירים מהקנייה' });
    await paidSheet.getByLabel('חנות').fill('רמי לוי');
    await paidSheet.getByLabel("מחיר קוטג' 3%").fill('5,90');
    if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/price-after.png` });
    await paidSheet.getByRole('button', { name: 'שמירה (1)' }).click();
    await paidSheet.waitFor({ state: 'detached' });
    await goShop(dad, 'רשימת הקניות');
    await add(dad, "קוטג'");
    await row(dad, "קוטג'").waitFor();
    assert.equal(await row(dad, "קוטג'").locator('.price-tag').count(), 0, 'no price is guessed for a different name');
    await row(dad, "קוטג'").getByRole('button', { name: /עריכת/ }).click();
    const kindSheet = dad.page.getByRole('dialog', { name: /עריכת/ });
    await kindSheet.getByRole('group', { name: 'סוגים שקניתם בעבר' }).getByRole('button', { name: /קוטג' 3%/ }).click();
    // Wait for the row on the open list: it is bought until the pick lands, and the bought section is open.
    const tag = dad.page.locator('.dept:not(.bought):not(.staples) .row', { has: dad.page.locator('.name', { hasText: /^קוטג' 3%$/ }) })
      .getByRole('button', { name: 'מחיר אחרון ₪5.90 ברמי לוי', exact: true });
    await tag.waitFor({ timeout: 10000 });
    const rowH = await row(dad, "קוטג' 3%").evaluate((el) => el.getBoundingClientRect().height);
    const plainH = await row(dad, 'לחם').evaluate((el) => el.getBoundingClientRect().height);
    assert.equal(rowH, plainH, 'the price tag does not make the row taller');
    if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/price-tag.png` });
    // A tap on the price opens the product's price history; editing is a tap further.
    await tag.click();
    const priceSheet = dad.page.getByRole('dialog', { name: "מחירים של קוטג' 3%" });
    await priceSheet.getByRole('list', { name: 'היסטוריית מחירים' }).getByText('רמי לוי').waitFor();
    assert.equal(await kindSheet.count(), 0, 'the price opens its history, not the edit sheet');
    await priceSheet.getByRole('button', { name: 'עריכת המוצר' }).click();
    await priceSheet.waitFor({ state: 'detached' });
    // A dearer price at another store: the row gets an arrow, still showing the last price.
    await kindSheet.getByLabel('מחיר חדש').fill('6.90');
    await kindSheet.getByLabel('חנות').fill('שופרסל');
    await kindSheet.getByRole('button', { name: 'הוספה', exact: true }).click();
    await kindSheet.getByRole('list', { name: 'היסטוריית מחירים' }).getByText('שופרסל').waitFor();
    // A tag, a quantity and a price together stay on screen: they wrap under the name instead of being cut off.
    await kindSheet.getByLabel('כמות', { exact: true }).fill('2 ק"ג');
    await kindSheet.getByRole('button', { name: 'לא דחוף' }).click();
    await kindSheet.getByRole('button', { name: 'שמירה', exact: true }).click();
    await kindSheet.waitFor({ state: 'detached' });
    const full = row(dad, "קוטג' 3%");
    await full.locator('.urgency.low').waitFor();
    const dearTag = full.getByRole('button', { name: 'מחיר אחרון ₪6.90 בשופרסל, יקר מהזול ששילמתם ₪5.90', exact: true });
    await dearTag.locator('.price-up').waitFor();
    const fits = await full.evaluate((r) => {
      const box = r.getBoundingClientRect();
      return [...r.querySelectorAll('.name, .urgency, .qty, .price-tag, .edit')].every((el) => {
        const b = el.getBoundingClientRect();
        return b.left >= box.left - 1 && b.right <= box.right + 1 && b.right <= window.innerWidth;
      });
    });
    assert.ok(fits, 'name, tag, quantity, price and edit button all fit on screen');
    if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/row-tags.png` });
    await dearTag.click();
    const summary = priceSheet.locator('.price-summary');
    await summary.getByText('₪6.90').waitFor();
    assert.match(await summary.innerText(), /הכי זול\s*₪5.90\s*רמי לוי/);
    assert.match(await summary.innerText(), /ממוצע\s*₪6.40/);
    assert.equal(await priceSheet.getByRole('list', { name: 'היסטוריית מחירים' }).locator('li').count(), 2);
    if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/price-history.png` });
    await priceSheet.getByRole('button', { name: 'עריכת המוצר' }).click();
    await kindSheet.getByRole('list', { name: 'היסטוריית מחירים' }).getByText('רמי לוי').waitFor();
    if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/price-sheet.png` });
    await kindSheet.getByRole('button', { name: 'מחיקה' }).click();
    await row(dad, "קוטג' 3%").waitFor({ state: 'detached' });
    ok('a price paid is kept per product, shown as a small tag (with an arrow when above the cheapest), its history a tap away, and "קוטג\'" can become the kind bought before');

    step('Dad invites the daughter; she cannot see anything until approved');
    await dad.page.getByLabel('הגדרות').click();
    await dad.page.getByLabel('תפקיד').selectOption('child');
    await dad.page.getByRole('button', { name: 'יצירת הזמנה' }).click();
    const code = (await dad.page.locator('.invite code').first().textContent()).trim();
    assert.match(code, /^[A-Z2-9]{6}$/);
    ok(`invite code ${code}`);

    const kid = await newPhone(browser, 'kid');
    await kid.page.getByLabel('קוד הזמנה').fill(code);
    await kid.page.getByRole('button', { name: 'שליחת בקשה להצטרפות' }).click();
    await kid.page.getByText('ממתין לאישור').waitFor();
    ok('daughter waits for approval');

    // A forwarded link is useless: the invite is single-use.
    const stranger = await newPhone(browser, 'stranger');
    await stranger.page.getByLabel('קוד הזמנה').fill(code);
    await stranger.page.getByRole('button', { name: 'שליחת בקשה להצטרפות' }).click();
    await stranger.page.getByText('ההזמנה הזו כבר נוצלה').waitFor();
    ok('second person using the same code is refused');

    await dad.page.getByRole('button', { name: 'אישור', exact: true }).click();
    await dad.page.getByRole('dialog').getByLabel('סגירה').click();
    await kid.page.getByLabel('הוספת מוצרים').waitFor({ timeout: 15000 });
    await row(kid, 'חלב').waitFor();
    ok('after approval the daughter sees the family list');

    step('Daughter goes offline, restarts the app, and keeps working');
    await kid.page.waitForFunction(() => navigator.serviceWorker?.controller != null, null, { timeout: 15000 }).catch(async () => {
      await kid.page.reload();
      await kid.page.waitForFunction(() => navigator.serviceWorker?.controller != null);
    });
    await kid.context.setOffline(true);
    await kid.page.reload();
    await row(kid, 'חלב').waitFor({ timeout: 15000 });
    ok('app opens offline after a full reload, list is there');
    await add(kid, 'במבה');
    await row(kid, 'במבה').waitFor();
    await row(kid, 'חלב').locator('.check-area').click();
    await kid.page.waitForFunction(() => ![...document.querySelectorAll('.dept:not(.bought):not(.staples) .name')].some((n) => n.textContent === 'חלב'));
    await kid.page.locator('.sync.offline', { hasText: 'ממתינים' }).waitFor();
    ok(`offline badge: "${(await kid.page.locator('.sync').textContent()).trim()}"`);

    await kid.page.reload();
    await row(kid, 'במבה').waitFor({ timeout: 15000 });
    await kid.page.locator('.sync.offline', { hasText: 'ממתינים' }).waitFor();
    ok('pending changes survive a restart while offline');

    step('Meanwhile Dad (online) edits; both edit the same products offline');
    await row(dad, 'לחם').getByRole('button', { name: /עריכת/ }).click();
    await dad.page.getByRole('dialog').getByLabel('כמות').fill('3');
    await dad.page.getByRole('button', { name: 'שמירה', exact: true }).click();
    // Dad deletes "עגבניות" while the daughter (offline) renames its quantity.
    await row(dad, 'עגבניות').getByRole('button', { name: /עריכת/ }).click();
    await dad.page.getByRole('button', { name: 'מחיקה' }).click();
    await row(kid, 'עגבניות').getByRole('button', { name: /עריכת/ }).click();
    await kid.page.getByRole('dialog').getByLabel('כמות').fill('1 ק"ג');
    await kid.page.getByRole('button', { name: 'שמירה', exact: true }).click();
    // Both add "ביצים".
    await add(dad, 'ביצים');
    await add(kid, 'ביצים 12');
    await waitSynced(dad);

    step('Daughter reconnects');
    await kid.context.setOffline(false);
    await kid.page.evaluate(() => window.dispatchEvent(new Event('online')));
    await waitSynced(kid);
    await dad.page.waitForTimeout(1500);

    const dadNames = await names(dad);
    const kidNames = await names(kid);
    assert.deepEqual(dadNames, kidNames, 'both phones show the same list');
    assert.deepEqual(kidNames, ['ביצים', 'במבה', 'לחם', 'שמפו']);
    ok(`same list on both phones: ${kidNames.join(', ')}`);
    assert.equal(await row(kid, 'לחם').locator('.qty').textContent(), '3 יח׳');
    ok("Dad's edit made while she was offline arrived");
    assert.equal(await row(dad, 'ביצים').count(), 1);
    ok('"ביצים" added on both phones became one item');
    // Bought opens on a tap (it starts closed; it was opened above for prices).
    await goShop(dad, 'נקנו בשבוע האחרון');
    await row(dad, 'חלב').waitFor();
    ok('"חלב" checked offline arrived as bought');
    // Clearing what was bought asks first; "ביטול" leaves it all in place.
    const boughtBefore = await dad.page.locator('.bought .name').count();
    await dad.page.locator('.bought .section-head').getByRole('button', { name: 'ניקוי' }).click();
    await dad.page.getByRole('alertdialog', { name: /^לנקות/ }).waitFor();
    if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/clear-bought.png` });
    await dad.page.getByRole('alertdialog').getByRole('button', { name: 'ביטול' }).click();
    await dad.page.waitForTimeout(500);
    assert.equal(await dad.page.locator('.bought .name').count(), boughtBefore, 'nothing was cleared');
    ok('"ניקוי" of bought items asks first');
    await goShop(dad, 'רשימת הקניות');
    assert.equal(await row(dad, 'עגבניות').count(), 0);
    assert.equal(await row(kid, 'עגבניות').count(), 0);
    ok('delete beat a concurrent edit; "עגבניות" is off the list on both phones');

    step('"הקבועים שלנו": typed in by department, added to the list in one tap, also offline');
    const staples = (p) => p.page.locator('.staples-sheet');
    const openStapleDept = async (p) => {
      await goShop(p, 'הקבועים שלנו');
      await staples(p).locator('.dept-tile').first().click();
    };
    await goShop(dad, 'הקבועים שלנו');
    await staples(dad).getByLabel('מוצר חדש לרשימת הקבועים').fill('2 זירו');
    await staples(dad).getByRole('button', { name: 'הוספה' }).click();
    await staples(dad).locator('.dept-tile').first().click();
    await staples(dad).getByRole('button', { name: 'הוספת זירו לרשימה' }).waitFor();
    await staples(dad).getByLabel('מוצר חדש לרשימת הקבועים').fill('קולה');
    await staples(dad).getByRole('button', { name: 'הוספה' }).click();
    await staples(dad).getByRole('button', { name: 'הוספת קולה לרשימה' }).waitFor();
    assert.equal(await staples(dad).getByRole('button', { name: 'הוספת זירו לרשימה' }).locator('.qty').textContent(), '2 יח׳');
    if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/staples.png` });
    await staples(dad).getByRole('button', { name: 'סגירה' }).click();
    await goShop(dad, 'רשימת הקניות');
    assert.equal(await row(dad, 'זירו').count(), 0, 'a new staple is not put on the list');
    ok('typed "2 זירו" and "קולה" into the staples; neither went on the list');
    await openStapleDept(kid);
    await staples(kid).getByRole('button', { name: 'הוספת זירו לרשימה' }).waitFor({ timeout: 10000 });
    await kid.context.setOffline(true);
    await staples(kid).getByRole('button', { name: 'הוספת זירו לרשימה' }).click();
    await staples(kid).getByRole('button', { name: 'הוספת קולה לרשימה' }).click();
    await staples(kid).getByRole('button', { name: 'הסרת זירו מהרשימה' }).waitFor();
    await staples(kid).getByRole('button', { name: 'סגירה' }).click();
    await goShop(kid, 'רשימת הקניות');
    await row(kid, 'קולה').waitFor();
    assert.equal(await row(kid, 'זירו').locator('.qty').textContent(), '2 יח׳');
    await kid.context.setOffline(false);
    await waitSynced(kid);
    await row(dad, 'קולה').waitFor({ timeout: 10000 });
    await row(dad, 'זירו').waitFor({ timeout: 10000 });
    ok('offline, two taps put "זירו" (2) and "קולה" on the list; they reached the other phone after reconnecting');

    step('Deleting from the list can be undone');
    await row(dad, 'זירו').getByRole('button', { name: /עריכת/ }).click();
    await dad.page.getByRole('dialog').getByRole('button', { name: 'מחיקה', exact: true }).click();
    await dad.page.locator('.bought-toast', { hasText: 'זירו נמחק מהרשימה' }).getByRole('button', { name: 'ביטול' }).click();
    await row(dad, 'זירו').waitFor();
    ok('"ביטול" on the toast put "זירו" back');

    step('Bought more than a week ago leaves the list, even offline');
    await row(dad, 'שמפו').locator('.check-area').click();
    await goShop(kid, 'נקנו בשבוע האחרון');
    await row(kid, 'שמפו').waitFor({ timeout: 10000 });
    await kid.context.setOffline(true);
    await kid.page.clock.setSystemTime(new Date(Date.now() + 8 * 86400000));
    // Opening the page again re-checks the dates.
    await goShop(kid, 'רשימת הקניות');
    await goShop(kid, 'נקנו בשבוע האחרון');
    await row(kid, 'שמפו').waitFor({ state: 'detached', timeout: 10000 });
    ok('a week later, offline, "שמפו" left "bought in the last week"');
    await kid.page.clock.setSystemTime(new Date());
    await kid.context.setOffline(false);
    await kid.page.evaluate(() => window.dispatchEvent(new Event('online')));
    await waitSynced(kid);
    await goShop(kid, 'רשימת הקניות');
    await goShop(dad, 'נקנו בשבוע האחרון');
    await row(dad, 'שמפו').waitFor({ state: 'detached', timeout: 10000 });
    await goShop(dad, 'רשימת הקניות');
    ok('the move reached the other phone after reconnecting');

    step('Home screen, tasks, calendar and comments');
    await kid.page.evaluate(() => localStorage.setItem('startScreen', 'home'));
    await kid.page.reload();
    await kid.page.locator('.topbar h1', { hasText: 'בית' }).waitFor();
    await kid.page.locator('.greeting', { hasText: 'kid · יום' }).waitFor();
    // Right after the reload the tile can still be waiting for the list.
    const shopTile = kid.page.locator('.tile', { hasText: 'קניות' });
    // The square says how many are on the list, on its "לרשימה" button.
    await shopTile.getByRole('button', { name: /^לרשימה \(\d+\)$/ }).waitFor({ timeout: 10000 });
    assert.equal(await kid.page.locator('.tile-grid .tile').count(), 6, 'six squares');
    ok('start screen "home" shows the six squares under "Levi\'s" and a greeting');
    await planner(dad.page, 'tasks');
    await dad.page.getByLabel('משימה חדשה').fill('לתלות כביסה');
    await dad.page.getByRole('group', { name: 'אחראי' }).getByRole('button', { name: 'kid' }).click();
    await dad.page.getByLabel('הוספת משימה').click();
    // Trips took the tasks' home square; the tasks open from the calendar.
    assert.equal(await kid.page.locator('.tile', { hasText: 'משימות' }).count(), 0, 'no tasks square');
    await planner(kid.page, 'tasks');
    await kid.page.getByRole('dialog', { name: 'משימות' }).locator('.row', { hasText: 'לתלות כביסה' }).waitFor({ timeout: 10000 });
    ok('task assigned by Dad shows in the daughter\'s calendar tasks');
    assert.equal(await kid.page.locator('.planner-tabs').count(), 0, 'the calendar has no tasks tab');
    await kid.page.locator('.row', { hasText: 'לתלות כביסה' }).getByRole('button', { name: /עריכת/ }).click();
    await kid.page.getByRole('dialog', { name: /עריכת/ }).getByRole('button', { name: /תגוב/ }).click();
    await kid.page.getByLabel('כתיבת תגובה').fill('אבל עשיתי אתמול!');
    await kid.page.getByLabel('כתיבת תגובה').press('Enter');
    await dad.page.locator('.row', { hasText: 'לתלות כביסה' }).locator('.comment-chip', { hasText: '1' }).waitFor({ timeout: 10000 });
    await dad.page.locator('.row', { hasText: 'לתלות כביסה' }).locator('.comment-chip').click();
    await dad.page.getByText('אבל עשיתי אתמול!').waitFor();
    ok('daughter commented on the task; Dad sees the comment count and the text');
    {
      await dad.page.getByRole('dialog', { name: /^תגובות על/ }).getByLabel('סגירה').click();
      await dad.page.locator('.row', { hasText: 'לתלות כביסה' }).getByRole('button', { name: /עריכת/ }).click();
      const sheet = dad.page.getByRole('dialog', { name: /עריכת/ });
      assert.equal(await sheet.getByRole('link', { name: 'יומן Google' }).count(), 0, 'no calendar export without a date');
      const d = new Date(); d.setDate(d.getDate() + 2);
      await sheet.getByLabel('תאריך יעד').fill(d.toLocaleDateString('sv-SE'));
      const href = await sheet.getByRole('link', { name: 'יומן Google' }).getAttribute('href');
      assert.ok(href.includes('calendar.google.com') && href.includes('dates='), 'Google calendar link for the task');
      let asked = '';
      dad.page.once('dialog', (dlg) => { asked = dlg.message(); });
      await sheet.getByRole('button', { name: 'שמירה', exact: true }).click();
      ok('a dated task can be added to Google or Apple calendar');
      assert.equal(asked, '', 'saving does not ask');
      await dad.page.getByLabel('משימה חדשה').fill('משימה למחיקה');
      await dad.page.getByLabel('הוספת משימה').click();
      await dad.page.locator('.row', { hasText: 'משימה למחיקה' }).getByRole('button', { name: /עריכת/ }).click();
      dad.page.once('dialog', (dlg) => { asked = dlg.message(); });
      await dad.page.getByRole('dialog', { name: /עריכת/ }).locator('button.danger').click();
      await dad.page.locator('.row', { hasText: 'משימה למחיקה' }).first().waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
      assert.ok(asked.includes('למחוק את המשימה'), 'deleting a task asks first');
      ok('deleting a task asks for confirmation');
      await dad.page.getByLabel('משימה חדשה').fill('משימה לסימון');
      await dad.page.getByLabel('הוספת משימה').click();
      asked = '';
      dad.page.once('dialog', (dlg) => { asked = dlg.message(); });
      await dad.page.locator('.row', { hasText: 'משימה לסימון' }).locator('.check-area').click();
      await dad.page.waitForTimeout(300);
      assert.ok(asked.includes('כבוצע'), 'ticking a task asks first');
      ok('marking a task done asks for confirmation');
      await dad.page.locator('.row', { hasText: 'לתלות כביסה' }).locator('.comment-chip').click();
    }
    await dad.page.getByLabel('בחירת תמונה', { exact: true }).setInputFiles('public/icon-pink-512.png');
    await dad.page.locator('.photo-preview img').waitFor();
    await dad.page.getByRole('dialog').getByRole('button', { name: 'שליחה' }).click();
    await kid.page.locator('.comment-photo img').waitFor({ timeout: 10000 });
    const src = await kid.page.locator('.comment-photo img').getAttribute('src');
    assert.ok(src.startsWith('data:image/jpeg;base64,') && src.length < 700000, 'photo stored as a small JPEG');
    if (process.env.SCREENSHOT_DIR) await kid.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/comment-photo.png` });
    ok('Dad attached a photo to a comment; the daughter sees it');
    await dad.page.getByRole('group', { name: 'לתייג את' }).getByRole('button', { name: 'kid' }).click();
    await dad.page.getByLabel('כתיבת תגובה').fill('תזכורת בשבילך');
    await dad.page.getByLabel('כתיבת תגובה').press('Enter');
    await kid.page.locator('.comment', { hasText: 'תזכורת בשבילך' }).locator('.notified', { hasText: 'kid' }).waitFor({ timeout: 10000 });
    ok('a comment can name who gets a phone notification');
    await kid.page.goto(`${BASE}/?open=comments&type=item&id=${encodeURIComponent('לחם')}`);
    await kid.page.getByRole('dialog', { name: 'תגובות על לחם' }).waitFor({ timeout: 15000 });
    await kid.page.getByRole('dialog').getByLabel('סגירה').click();
    ok('tapping a notification link opens that item\'s comments');
    await kid.page.evaluate(async (url) => (await caches.open('family-badge')).put('/__last-url', new Response(url)), `/?open=comments&type=item&id=${encodeURIComponent('לחם')}`);
    await kid.page.goto(BASE);
    await kid.page.getByRole('dialog', { name: 'תגובות על לחם' }).waitFor({ timeout: 15000 });
    await kid.page.getByRole('dialog').getByLabel('סגירה').click();
    await kid.page.reload();
    await kid.page.waitForTimeout(1500);
    assert.equal(await kid.page.getByRole('dialog', { name: 'תגובות על לחם' }).count(), 0, 'only jumps once per notification');
    ok('opening the app from its icon jumps to the newest unread notification, once');
    await dad.page.getByRole('dialog', { name: /^תגובות על/ }).getByLabel('סגירה').click();
    await dad.page.getByRole('dialog', { name: 'משימות' }).getByLabel('סגירה').click();

    await dad.page.getByRole('navigation').getByRole('button', { name: 'צ׳אט' }).click();
    await dad.page.locator('.chat-ref', { hasText: 'תזכורת בשבילך' }).waitFor({ timeout: 10000 });
    ok('family chat lists comments made on items and tasks');
    // Typing "@k" offers the daughter's name; picking it tags her (and notifies her).
    await dad.page.getByLabel('כתיבת הודעה').fill('@');
    await dad.page.getByRole('group', { name: 'פקודות מהירות' }).getByRole('button', { name: '@kid' }).click();
    assert.equal(await dad.page.getByLabel('כתיבת הודעה').inputValue(), '@kid ');
    await dad.page.getByLabel('כתיבת הודעה').fill('');
    await dad.page.getByLabel('כתיבת הודעה').pressSequentially('@k');
    // Only one name fits "@k": it counts as "@kid" (the text grows when sent).
    await dad.page.getByLabel('כתיבת הודעה').pressSequentially(' ארוחת ערב ב־7');
    if (process.env.SCREENSHOT_DIR) {
      await dad.page.getByLabel('כתיבת הודעה').fill('ארוחת ערב ב־7 @');
      await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/chat-tag.png` });
      await dad.page.getByLabel('כתיבת הודעה').fill('@kid ארוחת ערב ב־7');
    }
    await dad.page.getByLabel('כתיבת הודעה').press('Enter');
    await kid.page.getByRole('navigation').getByRole('button', { name: 'בית' }).click();
    const chatTile = kid.page.locator('.tile', { hasText: 'צ׳אט' });
    await chatTile.locator('.tile-count').waitFor({ timeout: 15000 });
    assert.match(await chatTile.locator('.tile-body').innerText(), /^(הודעה חדשה|\d+ הודעות חדשות)$/);
    ok('the daughter\'s chat square counts the new messages');
    await kid.page.goto(`${BASE}/?open=chat`);
    await kid.page.locator('.comment', { hasText: 'ארוחת ערב ב־7' }).locator('.notified', { hasText: 'kid' }).waitFor({ timeout: 15000 });
    await kid.page.locator('.comment', { hasText: 'ארוחת ערב ב־7' }).locator('.tag', { hasText: '@kid' }).waitFor();
    if (process.env.SCREENSHOT_DIR) await kid.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/chat.png` });
    ok('Dad wrote in the family chat for the daughter; her notification link opens the chat');
    await kid.page.getByRole('navigation').getByRole('button', { name: 'בית' }).click();
    await kid.page.locator('.tile', { hasText: 'צ׳אט' }).getByText('אין הודעות חדשות').waitFor();
    assert.equal(await kid.page.locator('.tile', { hasText: 'צ׳אט' }).locator('.tile-count').count(), 0);
    ok('after reading the chat the square shows nothing new');
    await kid.page.getByRole('navigation').getByRole('button', { name: 'צ׳אט' }).click();
    {
      const bubble = dad.page.locator('.comment', { hasText: 'ארוחת ערב ב־7' });
      await bubble.getByRole('button', { name: 'אפשרויות להודעה' }).click();
      await dad.page.getByRole('menuitem', { name: /עריכה/ }).click();
      await dad.page.getByLabel('עריכת ההודעה').fill('ארוחת ערב ב־8');
      await dad.page.locator('.comment-edit').getByRole('button', { name: 'שמירה', exact: true }).click();
      await kid.page.locator('.comment', { hasText: 'ארוחת ערב ב־8' }).getByText('נערך').waitFor({ timeout: 15000 });
      await kid.page.locator('.comment', { hasText: 'ארוחת ערב ב־8' }).getByRole('button', { name: 'אפשרויות להודעה' }).click();
      await kid.page.getByRole('menuitem', { name: /שיתוף/ }).waitFor();
      assert.equal(await kid.page.getByRole('menuitem', { name: /עריכה/ }).count(), 0, 'only the author can edit');
      assert.equal(await kid.page.getByRole('menuitem', { name: /מחיקה/ }).count(), 0, 'others cannot delete');
      await kid.page.keyboard.press('Escape');
      assert.equal(await kid.page.getByRole('menu').count(), 0, 'Escape closes the menu');
      if (process.env.SCREENSHOT_DIR) {
        await dad.page.locator('.comment', { hasText: 'ארוחת ערב ב־8' }).getByRole('button', { name: 'אפשרויות להודעה' }).click();
        await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/chat-menu.png` });
        await dad.page.getByRole('menuitem', { name: /עריכה/ }).click();
        await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/chat-edit.png` });
        await dad.page.locator('.comment-edit').getByRole('button', { name: 'ביטול' }).click();
      }
    }
    ok('Dad edited his chat message; the daughter sees the new text marked as edited');
    {
      // Sharing on a phone goes through its share sheet (stubbed here to catch what is sent).
      await dad.page.evaluate(() => {
        window.__shared = null;
        navigator.share = async (d) => { window.__shared = d; };
      });
      await dad.page.locator('.comment', { hasText: 'ארוחת ערב ב־8' }).getByRole('button', { name: 'אפשרויות להודעה' }).click();
      await dad.page.getByRole('menuitem', { name: /שיתוף/ }).click();
      await dad.page.waitForFunction(() => window.__shared);
      assert.equal((await dad.page.evaluate(() => window.__shared)).text, 'ארוחת ערב ב־8', 'shares just the text');
      assert.equal(await dad.page.getByRole('menu').count(), 0, 'the menu closes after choosing');
      ok('the ⋯ menu shares a message through the phone share sheet');
    }
    {
      const size = dad.page.viewportSize();
      await dad.page.setViewportSize({ width: 320, height: size.height });
      const broken = await dad.page.evaluate(() =>
        [...document.querySelectorAll('.comment-meta > *')]
          .filter((el) => el.getClientRects().length > 1 || el.getBoundingClientRect().height > parseFloat(getComputedStyle(el).lineHeight || '20') * 1.6 + 8)
          .map((el) => el.textContent),
      );
      await dad.page.setViewportSize(size);
      assert.deepEqual(broken, [], 'message header text never wraps mid-word');
    }
    await kid.page.locator('.chat-ref').first().click();
    await kid.page.getByRole('dialog', { name: /תגובות על/ }).waitFor();
    await kid.page.getByRole('dialog').getByLabel('סגירה').click();
    ok('tapping a comment line in the chat opens that item');
    const overflow = await kid.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, 'chat page has no sideways scroll');

    {
      // Newer desktop browsers return a promise from scrollIntoView; an effect that
      // hands it back to React crashed the screen when leaving the chat.
      await kid.page.evaluate(() => {
        const orig = Element.prototype.scrollIntoView;
        Element.prototype.scrollIntoView = function (...a) {
          orig.apply(this, a);
          return Promise.resolve();
        };
      });
      await kid.page.getByRole('navigation').getByRole('button', { name: 'בית' }).click();
      await kid.page.getByRole('navigation').getByRole('button', { name: 'צ׳אט' }).click();
      await kid.page.locator('.chat-compose').waitFor();
      await kid.page.getByRole('navigation').getByRole('button', { name: 'בית' }).click();
      await kid.page.waitForTimeout(300);
      assert.equal(await kid.page.locator('.crash').count(), 0, 'leaving the chat never crashes the screen');
      ok('leaving the chat is safe where scrolling returns a promise');
    }

    step('Chat commands');
    {
      const p = dad.page;
      const box = p.getByLabel('כתיבת הודעה');
      const notice = p.locator('.command-notice');
      // Starts afresh: a command kept from before (its label) is taken off first.
      const send = async (text) => {
        await box.fill('');
        if (await p.locator('.composer-badge').count()) await box.press('Backspace');
        await box.fill(text);
        await box.press('Enter');
      };
      await box.fill('@');
      if (process.env.SCREENSHOT_DIR) await p.screenshot({ path: `${process.env.SCREENSHOT_DIR}/chat-command-hints.png` });
      await p.getByRole('group', { name: 'פקודות מהירות' }).getByRole('button', { name: /@ק/ }).click();
      // A command at the start leaves the text and shows as a label beside it.
      const badge = p.locator('.composer-badge');
      await badge.filter({ hasText: 'קניות' }).waitFor();
      assert.equal(await box.inputValue(), '', 'picking a suggested command shows it as a label');
      await box.press('Backspace');
      await badge.filter({ hasText: 'קניות' }).waitFor({ state: 'detached' });
      await box.fill('');
      await box.pressSequentially('@ר');
      await badge.filter({ hasText: 'רשימה' }).waitFor();
      assert.equal(await box.inputValue(), '', 'typing @ר becomes the "רשימה" label');
      await box.press('Backspace');
      await badge.filter({ hasText: 'רשימה' }).waitFor({ state: 'detached' });
      await box.fill('');
      // The rest of the word, then a space, is dropped too ("@רשימה " is just the label).
      await box.pressSequentially('@רשימה ');
      await badge.filter({ hasText: 'רשימה' }).waitFor();
      assert.equal(await box.inputValue(), '', `typing the whole word gives the same label, not repeated (got "${await box.inputValue()}")`);
      await box.press('Backspace');
      await box.fill('');
      await send('@ק במבה, 2 חלב');
      await notice.filter({ hasText: 'נוספו 2 מוצרים לקניות' }).waitFor();
      assert.equal(await box.inputValue(), '', 'a command clears the box');
      await p.locator('.comment', { hasText: 'לקניות: במבה, חלב (2 יח׳)' }).locator('.lead-icon svg').waitFor();
      ok('"@ק במבה, 2 חלב" adds to shopping and tells the family in the chat');

      await send('@מ להחליף נורה מחר לkid');
      await notice.filter({ hasText: 'נוספה משימה: להחליף נורה' }).waitFor();
      await p.locator('.comment', { hasText: /משימה: להחליף נורה · kid · מחר/ }).waitFor();
      ok('"@מ … מחר לkid" adds a task due tomorrow, assigned to the daughter');

      await send('@י חוג');
      await notice.filter({ hasText: 'חסר יום או תאריך' }).waitFor();
      assert.equal(await box.inputValue(), 'חוג', 'a command missing its date stays in the box to fix');
      await p.locator('.composer-badge', { hasText: 'יומן' }).waitFor();
      // A weekday that's neither today nor tomorrow, so the birthday tomorrow stays first on the home screen.
      const days = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
      const wd = (new Date().getDay() + 3) % 7;
      // The label stays; finishing the text is enough.
      await box.fill(`חוג ציור כל ${days[wd === 6 ? 0 : wd]} 17:00`);
      await box.press('Enter');
      await notice.filter({ hasText: /נקבע ביומן: חוג ציור.*17:00 · כל שבוע/ }).waitFor();
      ok('"@י … כל <יום> 17:00" adds a weekly event; a missing date is explained, not sent');

      await send('@ר ציוד לסקי: כפפות, כובע');
      await notice.filter({ hasText: 'נוצרה רשימה חדשה "ציוד לסקי" עם 2 פריטים' }).waitFor();
      if (process.env.SCREENSHOT_DIR) await p.screenshot({ path: `${process.env.SCREENSHOT_DIR}/chat-command-done.png` });
      await notice.getByRole('button', { name: 'ביטול' }).click();
      await notice.filter({ hasText: 'בוטלה' }).waitFor();
      await p.locator('.comment', { hasText: 'ציוד לסקי' }).waitFor({ state: 'detached' });
      await send('@ר ציוד לסקי: כפפות');
      await notice.filter({ hasText: 'נוצרה רשימה חדשה' }).waitFor();
      await send('@ר ציוד סקי: משקפת');
      await notice.filter({ hasText: 'נוסף ל"ציוד לסקי": משקפת' }).waitFor();
      await notice.getByRole('button', { name: 'פתיחה' }).click();
      const page = p.getByRole('main', { name: 'פתקים' });
      await page.getByText('משקפת').waitFor();
      await page.getByText('כפפות').waitFor();
      assert.equal(await page.getByText('כובע').count(), 0, 'the cancelled list left nothing behind');
      ok('"@ר" creates a missing list (with undo) and finds an existing one despite a typo');
      await p.getByRole('navigation').getByRole('button', { name: 'קניות' }).click();
      await goShop(dad, 'רשימת הקניות');
      await p.getByText('במבה').first().waitFor();
      await p.getByRole('navigation').getByRole('button', { name: 'צ׳אט' }).click();

      await send('@קניות: -במבה');
      await notice.filter({ hasText: 'הוסר: במבה' }).waitFor();
      await notice.getByRole('button', { name: 'ביטול' }).click();
      await notice.filter({ hasText: 'הוחזר לקניות: במבה' }).waitFor();
      await p.waitForTimeout(500);
      await send('@קניות: -גבינה');
      await notice.filter({ hasText: 'גבינה לא ברשימת הקניות' }).waitFor();
      assert.equal(await box.inputValue(), '-גבינה', 'removing something not on the list stays in the box');
      await send('@קניות: -במבה');
      await notice.filter({ hasText: 'הוסר: במבה' }).waitFor();
      await p.locator('.comment', { hasText: 'הוסר מהקניות: במבה' }).waitFor();
      if (process.env.SCREENSHOT_DIR) await p.screenshot({ path: `${process.env.SCREENSHOT_DIR}/chat-icons.png` });
      await p.getByRole('navigation').getByRole('button', { name: 'קניות' }).click();
      await goShop(dad, 'רשימת הקניות');
      await p.getByText('חלב').first().waitFor();
      assert.equal(await p.locator('main').getByText('במבה', { exact: true }).count(), 0, 'במבה left the shopping list');
      await p.getByRole('navigation').getByRole('button', { name: 'צ׳אט' }).click();
      ok('"@קניות: -במבה" removes from shopping, with undo; an unknown product is explained');

      await send('@משימה: -להחליף נורה');
      await notice.filter({ hasText: 'סומן כבוצע: להחליף נורה' }).waitFor();
      await send('@רשימה: ציוד סקי: -משקפת');
      await notice.filter({ hasText: 'הוסר מ"ציוד לסקי": משקפת' }).waitFor();
      await notice.getByRole('button', { name: 'ביטול' }).click();
      await notice.filter({ hasText: 'הוחזר ל"ציוד לסקי": משקפת' }).waitFor();
      ok('a minus also ticks off a task and removes a list line (with undo)');
    }

    {
      const p = dad.page;
      await p.getByRole('navigation').getByRole('button', { name: 'פתקים' }).click();
      await p.getByRole('button', { name: 'חזרה למסך הבית' }).click();
      await p.locator('main.dashboard').waitFor();
      assert.equal(await p.getByRole('button', { name: 'חזרה למסך הבית' }).count(), 0, 'the home screen shows the plain logo');
      await p.getByRole('navigation').getByRole('button', { name: 'צ׳אט' }).click();
      ok('the logo next to each screen title leads back home');
    }

    {
      const p = dad.page;
      // The WhatsApp button now sits beside the "by department" switch, in one row.
      await p.getByRole('navigation').getByRole('button', { name: 'קניות' }).click();
      await goShop(dad, 'רשימת הקניות');
      await p.getByRole('button', { name: 'שליחה בוואטסאפ' }).waitFor();
      await p.getByRole('navigation').getByRole('button', { name: 'צ׳אט' }).click();
      ok('the shopping list has its WhatsApp button');
      await p.getByRole('navigation').getByRole('button', { name: 'קניות' }).click();
      await goShop(dad, 'רשימת הקניות');
      await p.evaluate(() => {
        window.__shared = null;
        navigator.share = async (d) => { window.__shared = d; };
        navigator.canShare = () => true;
      });
      await p.getByRole('button', { name: /(הערה|הערות) על חלב/ }).first().click();
      const sheet = p.getByRole('dialog', { name: 'תגובות על חלב' });
      if (process.env.SCREENSHOT_DIR) await p.screenshot({ path: `${process.env.SCREENSHOT_DIR}/item-notes.png` });
      await sheet.getByLabel('כתיבת תגובה').fill('איזה אחוז שומן?');
      if (process.env.SCREENSHOT_DIR) await p.screenshot({ path: `${process.env.SCREENSHOT_DIR}/ask-button.png` });
      await sheet.getByRole('button', { name: 'שאלה על המוצר בוואטסאפ' }).click();
      const askBox = p.getByRole('dialog', { name: 'שאלה בוואטסאפ' });
      assert.equal(await askBox.getByRole('textbox', { name: 'השאלה' }).inputValue(), 'איזה אחוז שומן?', 'what was typed carries over');
      await askBox.getByLabel('בחירת תמונה לשאלה').setInputFiles('public/icon-pink-512.png');
      await askBox.getByRole('img', { name: 'התמונה שתצורף לשאלה' }).waitFor();
      if (process.env.SCREENSHOT_DIR) await p.screenshot({ path: `${process.env.SCREENSHOT_DIR}/ask-photo.png` });
      await askBox.getByRole('button', { name: 'שליחה בוואטסאפ' }).click();
      await p.waitForFunction(() => window.__shared);
      assert.deepEqual(await p.evaluate(() => ({ text: window.__shared.text, files: (window.__shared.files ?? []).length })), { text: 'שאלה על "חלב" מרשימת הקניות:\nאיזה אחוז שומן?', files: 1 });
      await askBox.waitFor({ state: 'detached' });
      assert.equal(await sheet.getByLabel('כתיבת תגובה').inputValue(), '', 'the note box is cleared');
      await sheet.locator('.comment', { hasText: 'איזה אחוז שומן?' }).waitFor();
      await sheet.getByLabel('סגירה').click();
      await p.getByRole('navigation').getByRole('button', { name: 'צ׳אט' }).click();
      ok('a product note can be sent as a WhatsApp question, and stays in its notes');
    }

    step('Long chat history');
    {
      const p = dad.page;
      const box = p.getByLabel('כתיבת הודעה');
      for (let i = 1; i <= 55; i++) {
        await box.fill(`הודעה מספר ${i}`);
        await box.press('Enter');
      }
      await p.locator('.comment', { hasText: 'הודעה מספר 55' }).waitFor();
      await p.reload();
      await p.getByRole('navigation').getByRole('button', { name: 'צ׳אט' }).click();
      await p.locator('.comment', { hasText: 'הודעה מספר 55' }).waitFor();
      // The newest message sits above the compose box, not hidden under it.
      // (Late layout, e.g. the composer settling, can take a moment; the chat follows it to the end.)
      const atEnd = () => p.evaluate(() => {
        const last = [...document.querySelectorAll('.comment')].find((e) => e.textContent.includes('הודעה מספר 55'));
        return [last.getBoundingClientRect().bottom, document.querySelector('.chat-compose').getBoundingClientRect().top];
      });
      await p.waitForFunction(() => {
        const last = [...document.querySelectorAll('.comment')].find((e) => e.textContent.includes('הודעה מספר 55'));
        return last && last.getBoundingClientRect().bottom <= document.querySelector('.chat-compose').getBoundingClientRect().top + 1;
      }, null, { timeout: 3000 }).catch(() => {});
      const [lastBottom, composeTop] = await atEnd();
      assert.ok(lastBottom <= composeTop + 1, `the chat opens at its newest message (${lastBottom} vs ${composeTop})`);
      // A photo that finishes loading a moment later (stood in for by a tall block) does not hide the newest message.
      await p.locator('.comment', { hasText: 'הודעה מספר 54' }).evaluate((e) => {
        const tall = document.createElement('div');
        tall.style.height = '600px';
        e.append(tall);
      });
      // On a slow machine the chat takes a little longer to follow it.
      await p.waitForFunction((top) => {
        const last = [...document.querySelectorAll('.comment')].find((e) => e.textContent.includes('הודעה מספר 55'));
        return last.getBoundingClientRect().bottom <= top + 1;
      }, composeTop, { timeout: 3000 }).catch(() => {});
      const lastAfter = await p.locator('.comment', { hasText: 'הודעה מספר 55' }).evaluate((e) => e.getBoundingClientRect().bottom);
      assert.ok(lastAfter <= composeTop + 1, `a late photo keeps the newest message in view (${lastAfter} vs ${composeTop})`);
      await p.locator('.comment', { hasText: 'הודעה מספר 54' }).evaluate((e) => e.lastChild.remove());
      const shown = await p.locator('.chat .comment, .chat .chat-ref').count();
      assert.equal(shown, 50, 'the chat reads only the newest 50 messages');
      assert.equal(await p.locator('.comment', { hasText: /^.*הודעה מספר 5$/ }).count(), 0, 'older messages wait for the button');
      await p.getByRole('button', { name: 'הודעות קודמות' }).click();
      await p.locator('.comment', { hasText: 'ארוחת ערב' }).waitFor();
      assert.ok((await p.locator('.chat .comment, .chat .chat-ref').count()) > 50, '"הודעות קודמות" loads more');
      ok('the chat opens at its newest message and loads the newest 50, older ones on request');
      await planner(p, 'tasks');
      await p.getByRole('button', { name: /^\d+ תגובות על לתלות כביסה/ }).first().click();
      await p.getByRole('dialog', { name: 'תגובות על לתלות כביסה' }).locator('.comment', { hasText: 'תזכורת בשבילך' }).waitFor();
      await p.getByRole('dialog', { name: /^תגובות על/ }).getByLabel('סגירה').click();
      await p.getByRole('dialog', { name: 'משימות' }).getByLabel('סגירה').click();
      ok('an item still shows its whole comment thread, however old');
    }

    step('Swipe between screens');
    {
      const cdp = await kid.page.context().newCDPSession(kid.page);
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
      const swipe = async (x0, x1, y = 400, steps = 6) => {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y }] });
        for (let i = 1; i <= steps; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + ((x1 - x0) * i) / steps, y: y + i }] });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await kid.page.waitForTimeout(300);
      };
      await kid.page.getByRole('navigation').getByRole('button', { name: 'בית' }).click();
      const w = await kid.page.evaluate(() => innerWidth);
      await swipe(w * 0.6, w * 0.45);
      assert.equal(await kid.page.locator('.topbar h1').innerText().then((t) => t.includes('קניות')), false, 'a short swipe does nothing');
      await swipe(w * 0.85, w * 0.15);
      await kid.page.locator('.topbar h1', { hasText: 'קניות' }).waitFor({ timeout: 3000 });
      await swipe(w * 0.15, w * 0.85);
      await kid.page.locator('.tile-grid').waitFor({ timeout: 3000 });
      await cdp.detach();
    }
    ok('a long sideways swipe moves between screens; a short one does not');

    step('Weekly timetable');
    const pdfPage = await dad.page.context().newPage();
    await pdfPage.setContent('<h1>מערכת שעות</h1><table border=1><tr><td>ראשון</td><td>מתמטיקה</td></tr><tr><td>שני</td><td>אנגלית</td></tr></table>');
    const pdfPath = `${process.env.TMPDIR || '/tmp'}/timetable-e2e.pdf`;
    await pdfPage.pdf({ path: pdfPath, format: 'A4' });
    await pdfPage.close();
    await planner(dad.page, 'schedule');
    await calMenu(dad.page, 'אפשרויות', 'מערכת שעות');
    await dad.page.getByRole('dialog', { name: 'מערכת שעות' }).getByRole('group', { name: 'של מי' }).getByRole('button', { name: 'kid' }).click();
    await dad.page.getByLabel('בחירת קובץ מערכת').setInputFiles(pdfPath);
    await dad.page.locator('.schedule-img img').waitFor({ timeout: 20000 });
    const sched = await dad.page.locator('.schedule-img img').getAttribute('src');
    assert.ok(sched.startsWith('data:image/jpeg;base64,') && sched.length < 950000, 'PDF rendered to a JPEG');
    await dad.page.getByRole('dialog').getByLabel('סגירה').click();
    ok('Dad uploaded a PDF timetable for the daughter');
    await kid.page.getByRole('navigation').getByRole('button', { name: 'בית' }).click();
    await kid.page.locator('.schedule-tile').click();
    await kid.page.getByRole('dialog', { name: 'מערכת שעות' }).locator('.schedule-img img').waitFor({ timeout: 10000 });
    if (process.env.SCREENSHOT_DIR) await kid.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/schedule.png` });
    await kid.page.locator('.schedule-img').click();
    const viewer = kid.page.getByRole('dialog', { name: 'מערכת השעות שלי' });
    const before = await viewer.locator('img').evaluate((i) => i.getBoundingClientRect().width);
    const vw = await kid.page.evaluate(() => innerWidth);
    assert.ok(before <= vw + 1, 'whole timetable fits the screen at first');
    await viewer.getByRole('button', { name: 'הגדלה' }).click();
    await viewer.getByRole('button', { name: 'הגדלה' }).click();
    const after = await viewer.locator('img').evaluate((i) => i.getBoundingClientRect().width);
    assert.ok(after > before * 2, 'zoom makes it bigger');
    const scrollable = await viewer.locator('.zoom-box').evaluate((b) => b.scrollWidth > b.clientWidth);
    assert.ok(scrollable, 'zoomed timetable can be scrolled sideways, not cut');
    if (process.env.SCREENSHOT_DIR) await kid.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/schedule-zoom.png` });
    // Sharing the image hands the phone's share sheet a real image file.
    await kid.page.evaluate(() => {
      window.__shared = null;
      navigator.canShare = () => true;
      navigator.share = async (d) => { window.__shared = d.files.map((f) => `${f.type} ${f.size > 1000}`).join(); };
    });
    await viewer.getByRole('button', { name: 'שיתוף התמונה' }).click();
    assert.match(await kid.page.evaluate(() => window.__shared), /^image\/\w+ true$/);
    await viewer.getByRole('button', { name: 'סגירה' }).click();
    await kid.page.getByRole('dialog').getByLabel('סגירה').click();
    ok('the daughter sees "my timetable" on her home screen and opens it');
    await dad.page.getByRole('navigation').getByRole('button', { name: 'בית' }).click();
    await dad.page.locator('.schedule-tile', { hasText: 'לחיצה לצפייה' }).waitFor();
    if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/home-schedule.png` });
    await dad.page.locator('.schedule-tile').click();
    await dad.page.getByRole('dialog', { name: 'מערכת שעות' }).getByRole('heading', { name: /של kid/ }).waitFor();
    await dad.page.getByRole('dialog').getByLabel('סגירה').click();
    ok('Dad sees the children\'s timetable on his own home screen too');
    await planner(dad.page, 'schedule');
    await calMenu(dad.page, 'אפשרויות', 'מערכת שעות');
    await dad.page.getByRole('dialog', { name: 'מערכת שעות' }).getByRole('heading', { name: /של kid/ }).waitFor();
    assert.equal(await dad.page.getByRole('group', { name: 'של מי' }).locator('[aria-pressed=true]').innerText().then((t) => t.includes('kid')), true, 'only the daughter is selected');
    await dad.page.getByRole('dialog').getByLabel('סגירה').click();
    ok('from the calendar, the timetable opens on the only member who has one');

    step('Birthdays');
    {
      await planner(dad.page, 'schedule');
      await calMenu(dad.page, 'אפשרויות', 'ימי הולדת');
      const book = dad.page.getByRole('dialog', { name: 'ימי הולדת' });
      await book.getByRole('button', { name: '+ יום הולדת' }).click();
      const t = new Date();
      t.setDate(t.getDate() + 1);
      await book.getByPlaceholder('למשל: סבתא רחל').fill('סבתא רחל');
      await book.getByLabel('חודש').selectOption(String(t.getMonth() + 1));
      await book.getByLabel('יום').selectOption(String(t.getDate()));
      await book.getByPlaceholder('למשל 1985').fill('1950');
      await book.getByRole('button', { name: 'הוספה' }).click();
      await book.locator('.bday', { hasText: 'סבתא רחל' }).getByText(`מחר · ימלאו ${t.getFullYear() - 1950}`).waitFor();
      await book.getByRole('button', { name: '+ יום הולדת' }).click();
      await book.getByPlaceholder('למשל: סבתא רחל').fill('דני');
      await book.getByRole('group', { name: 'קבוצה' }).getByRole('button', { name: 'חברים' }).click();
      await book.getByRole('button', { name: 'הוספה' }).click();
      await book.locator('.bday', { hasText: 'דני' }).waitFor();
      if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/birthdays.png` });
      await book.locator('.bday', { hasText: 'סבתא רחל' }).click();
      const href = await book.getByRole('link', { name: 'יומן גוגל' }).getAttribute('href');
      assert.equal(new URL(href).searchParams.get('recur'), 'RRULE:FREQ=YEARLY', 'Google copy repeats every year');
      await book.getByRole('button', { name: 'ביטול' }).click();
      await book.getByLabel('סגירה').click();
      await upcomingView(dad.page);
      await dad.page.locator('.birthday-row', { hasText: 'סבתא רחל' }).waitFor();
      await planner(kid.page, 'schedule');
      await upcomingView(kid.page);
      await kid.page.locator('.birthday-row', { hasText: 'סבתא רחל' }).waitFor({ timeout: 10000 });
      await kid.page.getByRole('navigation').getByRole('button', { name: 'בית' }).click();
      await kid.page.locator('.tile', { hasText: 'יומן' }).getByText('יום הולדת לסבתא רחל').waitFor();
    }
    ok('Dad added birthdays; they show in everyone\'s schedule and home screen, and export as yearly events');

    step('Checklists');
    await dad.page.getByRole('navigation').getByRole('button', { name: 'בית' }).click();
    await dad.page.locator('.lists-tile').click();
    const lists = dad.page.locator('.lists-page');
    await addNew(lists, 'רשימה חדשה');
    await lists.getByRole('group', { name: 'רעיונות' }).getByRole('button', { name: /ציוד לטיול/ }).click();
    await lists.getByRole('button', { name: 'יצירת הרשימה' }).click();
    await lists.getByLabel('הוספת שורות').fill('אוהל, שק שינה');
    await lists.getByLabel('הוספת שורות').press('Enter');
    const answer = async (text, act) => {
      dad.page.removeAllListeners('dialog');
      dad.page.once('dialog', (d) => d.accept(text));
      await act();
      await dad.page.waitForTimeout(200);
      dad.page.on('dialog', (d) => d.accept());
    };
    // Rename, lock, delete… live in the "⋮" options menu.
    const menu = async (scope, item) => {
      await scope.getByRole('button', { name: 'אפשרויות' }).click();
      await scope.getByRole('dialog', { name: /^אפשרויות/ }).getByRole('button', { name: item }).click();
    };
    await answer('ביגוד', () => menu(lists, 'קטגוריה חדשה'));
    await lists.getByLabel('הוספת שורות').fill('חולצות, מכנסיים, גרביים');
    await lists.getByLabel('הוספת שורות').press('Enter');
    await answer('רחצה', () => menu(lists, 'קטגוריה חדשה'));
    await lists.getByLabel('הוספת שורות').fill('מברשת שיניים, משחה');
    await lists.getByLabel('הוספת שורות').press('Enter');
    if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/list-bottom-add.png` });
    await lists.locator('.list-section', { hasText: 'רחצה' }).locator('.entry', { hasText: 'משחה' }).waitFor();
    await lists.locator('.list-section', { hasText: 'ביגוד' }).locator('.entry', { hasText: 'גרביים' }).waitFor();
    await lists.locator('.entry', { hasText: 'אוהל' }).locator('.entry-check').click();
    await lists.getByText('1 מתוך 7 מסומנים').waitFor();
    const gap = await lists.locator('.list-section', { hasText: 'ביגוד' }).locator('.entry').evaluateAll((els) => els[1].getBoundingClientRect().top - els[0].getBoundingClientRect().bottom);
    assert.ok(gap <= 2, `lines sit right under each other (gap ${gap}px)`);
    await dad.page.evaluate(() => { window.open = (u) => { window.__opened = u; return null; }; });
    await lists.getByRole('button', { name: 'שליחת הרשימה לוואטסאפ' }).click();
    const sent = decodeURIComponent(new URL(await dad.page.evaluate(() => window.__opened)).searchParams.get('text'));
    assert.ok(sent.includes('*ציוד לטיול*') && sent.includes('*ביגוד*') && sent.includes('✅ אוהל') && sent.includes('▫️ משחה'), `WhatsApp text: ${sent}`);
    if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/list-detail.png` });
    assert.ok(sent.startsWith('🏕️'), `WhatsApp keeps an emoji for the icon: ${sent.slice(0, 20)}`);
    await lists.getByRole('button', { name: 'אפשרויות' }).click();
    if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/list-menu.png` });
    await lists.getByRole('dialog', { name: /^אפשרויות/ }).getByRole('button', { name: 'החלפת הסמל' }).click();
    if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/icon-picker.png` });
    await lists.getByRole('group', { name: 'סמל' }).getByRole('button', { name: 'מזוודה' }).click();
    await lists.getByRole('button', { name: 'החלפת הסמל' }).click();
    await lists.getByRole('group', { name: 'סמל' }).getByRole('button', { name: 'מזוודה', pressed: true }).waitFor();
    await lists.getByRole('button', { name: 'סגירה' }).click();
    await lists.getByRole('button', { name: '→ כל הרשימות' }).click();
    await openSection(dad.page, 'רשימות');
    await lists.locator('.list-card', { hasText: 'ציוד לטיול' }).getByText('1 מתוך 7').waitFor();
    if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/lists.png` });
    await kid.page.getByRole('navigation').getByRole('button', { name: 'בית' }).click();
    await kid.page.locator('.lists-tile').click();
    await openSection(kid.page, 'רשימות');
    await kid.page.locator('.lists-page .list-card', { hasText: 'ציוד לטיול' }).click();
    const kidLists = kid.page.locator('.lists-page');
    await kidLists.locator('.entry.checked', { hasText: 'אוהל' }).waitFor({ timeout: 10000 });
    await menu(kidLists, 'ניקוי סימונים');
    await kidLists.getByText('0 מתוך 7 מסומנים').waitFor();
    await kidLists.getByRole('button', { name: '→ כל הרשימות' }).click();
    await kid.page.getByRole('navigation').getByRole('button', { name: 'בית' }).click();
    await kid.page.getByRole('navigation').getByRole('button', { name: 'פתקים' }).click();
    await openSection(kid.page, 'רשימות');
    await kidLists.locator('.list-card', { hasText: 'ציוד לטיול' }).waitFor();
    // Drag to reorder: a second list sorts first by name; Dad drags the trip list above it.
    await addNew(lists, 'רשימה חדשה');
    await lists.getByLabel('שם הרשימה').fill('אאא לבדיקה');
    await lists.getByRole('button', { name: 'יצירת הרשימה' }).click();
    // "סיום" adds what's still typed (no Enter) and closes the list.
    await lists.getByLabel('הוספת שורות').fill('פנס');
    await lists.getByRole('button', { name: 'סיום', exact: true }).click();
    await lists.locator('.list-card', { hasText: 'אאא לבדיקה' }).getByText('0 מתוך 1').waitFor({ timeout: 10000 });
    const titles = (page) => page.locator('.lists-page .list-card strong').allInnerTexts();
    assert.deepEqual((await titles(dad.page)).slice(0, 2), ['אאא לבדיקה', 'ציוד לטיול']);
    // A quick tap still opens a list; holding it lifts it, and dragging moves it.
    const dragCard = async (title, overTitle) => {
      const from = await lists.locator('.list-card', { hasText: title }).boundingBox();
      const to = await lists.locator('.list-card', { hasText: overTitle }).boundingBox();
      const x = from.x + from.width / 2;
      await dad.page.mouse.move(x, from.y + from.height / 2);
      await dad.page.mouse.down();
      await dad.page.waitForTimeout(600);
      for (let i = 1; i <= 8; i++) await dad.page.mouse.move(x, from.y + from.height / 2 + ((to.y - from.y - 24) * i) / 8);
      if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/lists-drag.png` });
      await dad.page.mouse.up();
    };
    await dragCard('ציוד לטיול', 'אאא לבדיקה');
    await dad.page.waitForFunction(() => document.querySelector('.lists-page .list-card strong')?.textContent?.includes('ציוד לטיול'));
    await kid.page.waitForFunction(() => document.querySelector('.lists-page .list-card strong')?.textContent?.includes('ציוד לטיול'), null, { timeout: 10000 });
    assert.equal(await lists.getByRole('button', { name: '→ כל הרשימות' }).count(), 0, 'letting go after a drag does not open the list');
    ok('holding a list and dragging it moves it up, for the whole family; letting go does not open it');
    // Holding a row and letting go without moving opens its menu (there is no edit mode).
    assert.equal(await lists.getByRole('button', { name: 'עריכה' }).count(), 0, 'no edit button');
    {
      const box = await lists.locator('.list-card', { hasText: 'אאא לבדיקה' }).boundingBox();
      await dad.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await dad.page.mouse.down();
      await dad.page.waitForTimeout(600);
      await dad.page.mouse.up();
    }
    const rowMenu = dad.page.getByRole('dialog', { name: 'פעולות: אאא לבדיקה' });
    await rowMenu.waitFor();
    if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/library-hold-menu.png` });
    assert.equal(await lists.getByRole('button', { name: '→ כל הרשימות' }).count(), 0, 'holding does not open the list');
    await answer('אאא למחיקה', () => rowMenu.getByRole('button', { name: 'שינוי שם' }).click());
    await lists.locator('.list-card', { hasText: 'אאא למחיקה' }).waitFor();
    // The hold menu also moves a row up or down (the first row has no "up").
    const hold = async (title) => {
      const box = await lists.locator('.list-card', { hasText: title }).boundingBox();
      await dad.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await dad.page.mouse.down();
      await dad.page.waitForTimeout(600);
      await dad.page.mouse.up();
      return dad.page.getByRole('dialog', { name: `פעולות: ${title}` });
    };
    {
      const first = await lists.locator('.list-card strong').first().textContent();
      const m = await hold(first);
      assert.equal(await m.getByRole('button', { name: 'הזזה למעלה' }).count(), 0, 'the first row cannot move up');
      await m.getByRole('button', { name: 'הזזה למטה' }).click();
      await dad.page.waitForFunction((t) => document.querySelectorAll('.lists-page .list-card strong')[1]?.textContent === t, first);
    }
    // Swiping a row left shows share and delete.
    {
      const box = await lists.locator('.list-card', { hasText: 'אאא למחיקה' }).boundingBox();
      const y = box.y + box.height / 2;
      await dad.page.mouse.move(box.x + box.width - 30, y);
      await dad.page.mouse.down();
      for (let i = 1; i <= 8; i++) await dad.page.mouse.move(box.x + box.width - 30 - i * 25, y);
      await dad.page.mouse.up();
    }
    await lists.getByRole('button', { name: 'שיתוף' }).waitFor();
    if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/library-swipe.png` });
    await lists.getByRole('button', { name: 'מחיקה', exact: true }).click();
    await dad.page.getByRole('alertdialog', { name: 'למחוק את הרשימה "אאא למחיקה"?' }).waitFor();
    if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/confirm-delete.png` });
    await dad.page.getByRole('alertdialog').getByRole('button', { name: 'כן, למחוק' }).click();
    await lists.locator('.list-card', { hasText: 'אאא למחיקה' }).waitFor({ state: 'detached' });
    assert.equal(await lists.getByRole('button', { name: '→ כל הרשימות' }).count(), 0, 'swiping does not open the list');
    ok('the library: holding a row opens its menu (rename, move down), a left swipe shows share and delete');
    // Each visit starts with no section open; a quick note asks nothing and takes its first word; a receipt goes to "קבלות".
    await dad.page.getByRole('navigation').getByRole('button', { name: 'בית' }).click();
    await dad.page.getByRole('navigation').getByRole('button', { name: 'פתקים' }).click();
    await lists.locator('.lib-tile').first().waitFor();
    assert.deepEqual(await lists.locator('.lib-tile').allTextContents(), ['פתקים', 'רשימות', 'קבלות']);
    assert.equal(await lists.locator('.lib-tile[aria-expanded="true"]').count(), 0, 'no section starts open');
    if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/library-shut.png` });
    // The quick note button shows while no section is open: one tap, a blank page and nothing else.
    await lists.getByRole('button', { name: 'פתק מהיר' }).click();
    const quick = lists.getByLabel('פתק מהיר');
    await quick.waitFor();
    assert.ok(await quick.evaluate((e) => document.activeElement === e), 'a quick note opens ready to type');
    assert.equal(await lists.getByText('רואים ועורכים').count() + await lists.getByText('קבצים').count(), 0, 'a quick note is just a page');
    if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/quick-note.png` });
    await quick.fill('חשמלאי 050-1234567');
    await lists.getByRole('button', { name: '→ כל הפתקים' }).click();
    // Leaving an empty quick note saves nothing.
    await lists.getByRole('button', { name: 'פתק מהיר' }).click();
    await lists.getByRole('button', { name: '→ כל הפתקים' }).click();
    await openSection(dad.page, 'פתקים');
    assert.equal(await lists.getByRole('button', { name: 'פתק מהיר' }).count(), 0, 'the quick note button hides once a section is open');
    await lists.locator('.note-card', { hasText: 'חשמלאי' }).waitFor();
    assert.equal(await lists.locator('.note-card').count(), 1, 'the empty quick note was not saved');
    await addNew(lists, 'קבלה חדשה');
    await lists.locator('h2', { hasText: /קבלה \d/ }).waitFor();
    await lists.getByRole('button', { name: '+ צילום הקבלה' }).waitFor();
    await lists.getByRole('button', { name: /^→/ }).click();
    await lists.locator('.lib-tile[aria-expanded="true"]', { hasText: 'קבלות' }).waitFor();
    assert.equal(await lists.locator('.lib-tile[aria-expanded="true"]').count(), 1, 'one section open at a time');
    await lists.locator('.note-card', { hasText: /קבלה \d/ }).waitFor();
    if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/library-receipts.png` });
    // A folder can go in the receipts; a receipt made in it stays there, and back leads to "קבלות".
    await libFolder(lists, 'רכב', 'קבלות');
    const carFolder = lists.locator('.folder-card', { hasText: 'רכב' });
    await carFolder.click();
    assert.ok((await lists.getByRole('navigation', { name: 'מיקום במחברת' }).innerText()).includes('קבלות'), 'path starts at the receipts');
    await addNew(lists, 'קבלה חדשה');
    await lists.getByRole('button', { name: '+ צילום הקבלה' }).waitFor();
    await lists.getByRole('button', { name: '→ רכב' }).click();
    await lists.locator('.note-card', { hasText: /קבלה \d/ }).waitFor();
    if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/receipts-folder.png` });
    await lists.getByRole('button', { name: '→ קבלות' }).click();
    await carFolder.waitFor();
    await carFolder.click();
    await lists.locator('.note-card', { hasText: /קבלה \d/ }).click();
    await lists.getByRole('button', { name: 'אפשרויות' }).click();
    await lists.getByRole('dialog', { name: /^אפשרויות/ }).getByRole('button', { name: 'מחיקת הפתק' }).click();
    await dad.page.getByRole('alertdialog').getByRole('button', { name: 'כן, למחוק' }).click();
    await lists.getByText('התיקייה ריקה. אפשר להוסיף כאן קבלה או תת־תיקייה.').waitFor();
    await lists.getByRole('button', { name: 'אפשרויות' }).click();
    await lists.getByRole('dialog', { name: /^אפשרויות/ }).getByRole('button', { name: 'מחיקת התיקייה' }).click();
    await dad.page.getByRole('alertdialog').getByRole('button', { name: 'כן, למחוק' }).click();
    await carFolder.waitFor({ state: 'detached' });
    // Each in its own section: one section is open at a time.
    for (const [t, section] of [['חשמלאי', 'פתקים'], [/קבלה \d/, 'קבלות']]) {
      await openSection(dad.page, section);
      await lists.locator('.note-card', { hasText: t }).evaluate((e) => e.scrollIntoView({ block: 'center' }));
      const box = await lists.locator('.note-card', { hasText: t }).boundingBox();
      await dad.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await dad.page.mouse.down();
      await dad.page.waitForTimeout(600);
      await dad.page.mouse.up();
      await dad.page.getByRole('dialog', { name: /^פעולות/ }).getByRole('button', { name: 'מחיקה' }).click();
      await dad.page.getByRole('alertdialog').getByRole('button', { name: 'כן, למחוק' }).click();
      await lists.locator('.note-card', { hasText: t }).waitFor({ state: 'detached' });
    }
    ok('notes, lists and receipts start shut; a quick note is named by its first word; a receipt lands in "קבלות"');
    await dad.page.getByRole('navigation').getByRole('button', { name: 'בית' }).click();
    if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/home-lists.png`, fullPage: true });
    ok('Dad made a trip packing list with categories; the daughter opens it from home and from the bottom bar, and resets the ticks');

    step('Notes');
    await dad.page.getByRole('navigation').getByRole('button', { name: 'פתקים' }).click();
    await openSection(dad.page, 'פתקים');
    await libFolder(lists, 'בית');
    await lists.locator('.folder-card', { hasText: 'בית' }).click();
    await answer('ביטוחים', () => addNew(lists, 'תיקייה חדשה'));
    await lists.locator('.folder-card', { hasText: 'ביטוחים' }).click();
    await lists.getByRole('navigation', { name: 'מיקום במחברת' }).getByText('ביטוחים').waitFor();
    assert.ok((await lists.getByRole('navigation', { name: 'מיקום במחברת' }).innerText()).includes('בית'), 'path shows the parent folder');
    await lists.getByRole('button', { name: '→ בית' }).click();
    await lists.locator('.folder-card', { hasText: 'ביטוחים' }).waitFor();
    await addNew(lists, 'פתק חדש');
    await lists.getByLabel('שם הפתק').fill('קודים לבית');
    await lists.getByRole('button', { name: 'יצירת הפתק' }).click();
    await lists.getByLabel('תוכן הפתק').fill('שער חניה: 1234\nאזעקה: 9876');
    await lists.getByText('פתק משפחתי, כולם יכולים לערוך').waitFor();
    // Renaming: a long name shows whole (wraps), the cursor starts at the end, Enter saves.
    await lists.getByRole('button', { name: 'שינוי שם הפתק' }).click();
    const nameField = lists.getByLabel('שם הפתק');
    await nameField.fill('קודים לבית ולמחסן ולחניה של הבניין');
    assert.ok(await nameField.evaluate((el) => el.scrollHeight <= el.clientHeight + 1), 'the whole long name is visible');
    if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/note-rename.png` });
    await nameField.fill('קודים לבית');
    await nameField.press('Enter');
    await lists.getByRole('button', { name: 'שינוי שם הפתק' }).waitFor();
    assert.equal(await lists.locator('.list-title').innerText(), 'קודים לבית');
    ok('renaming a note shows the whole name and saves with Enter');
    await lists.getByLabel('בחירת קובץ לפתק').setInputFiles([`${process.env.TMPDIR || '/tmp'}/timetable-e2e.pdf`, 'public/icon-pink-512.png']);
    await lists.locator('.note-file').nth(1).waitFor({ timeout: 20000 });
    await menu(lists, 'נעיצה למעלה');
    await lists.getByText('נעוץ ·', { exact: false }).waitFor();
    if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/note-detail.png`, fullPage: true });
    await lists.getByRole('button', { name: 'הגדלת timetable-e2e.pdf' }).click();
    const closeZoom = dad.page.getByRole('button', { name: 'סגירה', exact: true });
    await closeZoom.waitFor();
    await dad.page.getByRole('img', { name: 'הרחקת אצבעות להגדלה' }).waitFor();
    await dad.page.waitForTimeout(700);
    if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/zoom-hint.png` });
    await dad.page.keyboard.press('Escape');
    await closeZoom.waitFor({ state: 'detached' });
    await lists.getByRole('button', { name: '→ בית' }).click();
    await lists.locator('.note-card', { hasText: 'קודים לבית' }).getByText('שער חניה: 1234').waitFor();
    if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/notebook-folder.png` });
    await lists.getByRole('button', { name: '→ כל הפתקים' }).click();
    await openSection(dad.page, 'פתקים');
    await lists.getByLabel('חיפוש בפתקים').fill('אזעקה');
    await lists.locator('.note-card', { hasText: 'קודים לבית' }).getByText('בית', { exact: true }).waitFor();
    await lists.getByLabel('חיפוש בפתקים').fill('');
    if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/notes-tab.png` });
    await openSection(dad.page, 'רשימות');
    await lists.locator('.list-card', { hasText: 'ציוד לטיול' }).waitFor();
    assert.equal(await lists.locator('.list-card', { hasText: 'קודים לבית' }).count(), 0, 'notes stay out of the lists tab');
    await kid.page.getByRole('navigation').getByRole('button', { name: 'פתקים' }).click();
    await openSection(kid.page, 'פתקים');
    await kidLists.locator('.folder-card', { hasText: 'בית' }).click();
    await kidLists.locator('.note-card', { hasText: 'קודים לבית' }).click();
    await kidLists.locator('.note-file').nth(1).waitFor({ timeout: 10000 });
    assert.equal(await kidLists.getByLabel('תוכן הפתק').inputValue(), 'שער חניה: 1234\nאזעקה: 9876');
    await kidLists.getByLabel('תוכן הפתק').fill('שער חניה: 1234\nאזעקה: 9876\nוויפי: levi2024');
    await kidLists.getByLabel('תוכן הפתק').blur();
    await kidLists.getByRole('button', { name: 'אפשרויות' }).click();
    await kidLists.getByRole('dialog', { name: /^אפשרויות/ }).getByRole('button', { name: 'העברה לתיקייה' }).click();
    if (process.env.SCREENSHOT_DIR) await kid.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/note-move.png` });
    await kidLists.getByRole('dialog', { name: /^העברה לתיקייה/ }).getByRole('button', { name: 'בית › ביטוחים' }).click();
    await openSection(dad.page, 'פתקים');
    await lists.locator('.folder-card', { hasText: 'בית' }).click();
    await lists.locator('.folder-card', { hasText: 'ביטוחים' }).getByText('פתק אחד').waitFor({ timeout: 10000 });
    await lists.locator('.folder-card', { hasText: 'ביטוחים' }).click();
    await lists.locator('.note-card', { hasText: 'קודים לבית' }).click();
    await dad.page.waitForFunction(() => document.querySelector('.note-body')?.value.includes('וויפי'), null, { timeout: 10000 });
    // Formatting: the buttons add WhatsApp-style marks; out of editing the note shows formatted, and checkboxes tick.
    {
      const bodyBox = lists.getByLabel('תוכן הפתק', { exact: true });
      const before = await bodyBox.inputValue();
      await bodyBox.fill('# קודים\nשער חניה: 1234\n[ ] להחליף סוללה');
      await bodyBox.evaluate((el) => { const i = el.value.indexOf('1234'); el.setSelectionRange(i, i + 4); });
      await lists.getByRole('toolbar', { name: 'עיצוב טקסט' }).getByRole('button', { name: 'מודגש' }).click();
      assert.equal(await bodyBox.inputValue(), '# קודים\nשער חניה: *1234*\n[ ] להחליף סוללה');
      await bodyBox.blur();
      const view = lists.getByRole('button', { name: 'עריכת תוכן הפתק' });
      await view.locator('strong', { hasText: '1234' }).waitFor();
      await view.locator('.nf-h1', { hasText: 'קודים' }).waitFor();
      if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/note-format.png` });
      await view.getByRole('checkbox', { name: 'להחליף סוללה' }).click();
      await view.locator('[role="checkbox"][aria-checked="true"]').waitFor();
      assert.ok((await bodyBox.inputValue()).endsWith('[x] להחליף סוללה'), 'ticking the box changes the text');
      // Selecting a bold word on the formatted view (no editing) lights the buttons; bold again takes the bold off.
      // The selection wraps the bold element itself, as an iPhone makes it for a whole formatted word.
      // The bar keeps its place while nothing is selected, so selecting never moves the text (that made copying hard).
      const liveBar = lists.locator('.format-bar:not(.idle)');
      await lists.locator('.format-bar.idle').waitFor();
      const viewTop = () => view.evaluate((el) => el.getBoundingClientRect().top);
      const topBefore = await viewTop();
      await view.locator('strong', { hasText: '1234' }).evaluate((el) => {
        const r = document.createRange();
        r.selectNode(el);
        getSelection().removeAllRanges();
        getSelection().addRange(r);
      });
      await liveBar.waitFor();
      assert.equal(await viewTop(), topBefore, 'selecting a word does not move the note');
      // Above the note, not under it, where a long note would push it out of sight.
      const barBottom = await liveBar.evaluate((el) => el.getBoundingClientRect().bottom);
      assert.ok(barBottom <= (await view.evaluate((el) => el.getBoundingClientRect().top)), 'the buttons sit above the note');
      await liveBar.getByRole('button', { name: 'מודגש' }).click();
      await dad.page.waitForFunction(() => document.querySelector('textarea.note-body')?.value.includes('חניה: 1234\n'));
      // The buttons fade once used (on the selection change that follows the edit).
      await liveBar.waitFor({ state: 'detached', timeout: 5000 });
      await view.locator('.nf-h1').click();
      await bodyBox.evaluate((el) => document.activeElement === el);
      await dad.page.waitForTimeout(300);
      assert.equal(await liveBar.count(), 0, 'no live buttons while just typing');
      const boxTop = () => bodyBox.evaluate((el) => el.getBoundingClientRect().top);
      const boxBefore = await boxTop();
      await bodyBox.evaluate((el) => { const i = el.value.indexOf('קודים'); el.setSelectionRange(i, i + 5); });
      await liveBar.waitFor();
      assert.equal(await boxTop(), boxBefore, 'selecting while typing does not move the text box');
      if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/note-format-edit.png` });
      // With a phone keyboard open (simulated: the visible area shrinks by 300px) the bar sits right on top of it.
      const kbTop = await dad.page.evaluate(() => {
        const vv = window.visualViewport;
        const h = window.innerHeight - 300;
        Object.defineProperty(vv, 'height', { configurable: true, get: () => h });
        vv.dispatchEvent(new Event('resize'));
        return h;
      });
      const onKb = dad.page.locator('.format-bar.on-keyboard');
      await onKb.waitFor();
      assert.equal(await boxTop(), boxBefore, 'the bar moving onto the keyboard does not move the text box');
      const box = await onKb.boundingBox();
      assert.ok(Math.abs(box.y + box.height - kbTop) <= 1, `bar bottom ${box.y + box.height} at the keyboard top ${kbTop}`);
      if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/note-format-keyboard.png` });
      await onKb.getByRole('button', { name: 'מודגש' }).click();
      assert.equal(await lists.getByLabel('תוכן הפתק', { exact: true }).evaluate((el) => document.activeElement === el), true, 'the text box keeps the keyboard');
      await dad.page.evaluate(() => {
        delete window.visualViewport.height;
        window.visualViewport.dispatchEvent(new Event('resize'));
      });
      await onKb.waitFor({ state: 'detached' });
      // An English line runs left to right, its "!" at the end; a Hebrew line stays right to left.
      await bodyBox.fill('*קניות* לשבת!\nHello world!\n- Call the plumber.');
      assert.equal(await bodyBox.evaluate((el) => getComputedStyle(el).unicodeBidi), 'plaintext', 'each line in the text box takes its own direction');
      if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/note-english-edit.png` });
      await bodyBox.blur();
      const side = (p) => p.evaluate((el) => {
        const r = document.createRange();
        r.selectNodeContents(el);
        const t = r.getBoundingClientRect();
        const box = el.closest('.note-view').getBoundingClientRect();
        return t.left - box.left < box.right - t.right ? 'left' : 'right';
      });
      await view.locator('p', { hasText: 'Hello world!' }).waitFor();
      assert.equal(await side(view.locator('p', { hasText: 'Hello world!' })), 'left', 'an English line sits on the left');
      assert.equal(await side(view.locator('p', { hasText: 'Call the plumber.' })), 'left', 'an English bullet sits on the left');
      assert.equal(await side(view.locator('p', { hasText: 'לשבת' })), 'right', 'a Hebrew line stays on the right');
      if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/note-english.png` });
      // A web address shows as a link that opens in a new tab, without starting editing.
      await bodyBox.fill('מתכון: https://example.com/a_b_ נשמע טוב');
      await bodyBox.blur();
      const link = view.locator('a.nf-link');
      await link.waitFor();
      assert.equal(await link.getAttribute('href'), 'https://example.com/a_b_');
      assert.equal(await link.getAttribute('target'), '_blank');
      assert.equal(await view.locator('em').count(), 0, 'no italics inside the address');
      if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/note-link.png` });
      const [tab] = await Promise.all([dad.page.context().waitForEvent('page'), link.click()]);
      await tab.close();
      assert.equal(await bodyBox.evaluate((el) => document.activeElement === el), false, 'tapping the link does not start editing');
      await bodyBox.fill(before);
      await bodyBox.blur();
      await dad.page.waitForTimeout(1200);
      ok('note formatting: buttons add marks, the note shows formatted, checkboxes tick, addresses open');
    }
    await lists.getByRole('button', { name: 'מחיקת icon-pink-512.png' }).click();
    await lists.locator('.note-file').nth(1).waitFor({ state: 'detached' });
    await lists.getByRole('button', { name: '→ ביטוחים' }).click();
    await dad.page.getByRole('navigation', { name: 'ניווט' }).getByRole('button', { name: 'פתקים' }).click();
    await openSection(dad.page, 'פתקים');
    await lists.locator('.folder-card', { hasText: 'בית' }).waitFor();
    await dad.page.reload();
    await dad.page.getByRole('navigation', { name: 'ניווט' }).getByRole('button', { name: 'פתקים' }).click();
    await kidLists.getByRole('button', { name: '→ ביטוחים' }).click();
    await kid.page.getByRole('navigation', { name: 'ניווט' }).getByRole('button', { name: 'פתקים' }).click();
    ok('Dad made folders and a pinned note with a PDF and a photo; search finds it; the daughter edits it and moves it to a sub-folder');

    step('Private notes');
    await dad.page.getByRole('navigation', { name: 'ניווט' }).getByRole('button', { name: 'פתקים' }).click();
    await addNew(lists, 'פתק חדש');
    await lists.getByLabel('שם הפתק').fill('תעודות זהות');
    await lists.getByRole('button', { name: 'יצירת הפתק' }).click();
    await lists.getByLabel('תוכן הפתק').fill('אבא: 012345678');
    await lists.getByLabel('בחירת קובץ לפתק').setInputFiles('public/icon-pink-512.png');
    await lists.locator('.note-file').first().waitFor({ timeout: 20000 });
    await lists.getByLabel('תוכן הפתק').blur();
    await lists.locator('.who-sees').getByText('כל המשפחה').waitFor();
    await lists.locator('.who-sees').getByRole('button', { name: 'שינוי' }).click();
    await lists.getByRole('button', { name: 'רק מי שאבחר' }).click();
    if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/note-who-sees.png` });
    await lists.locator('.who-edit').getByRole('button', { name: 'שמירה', exact: true }).click();
    await lists.getByText('פתק פרטי').waitFor({ timeout: 10000 });
    await lists.locator('.who-sees').getByText('רק אני').waitFor();
    await lists.locator('.note-file').first().waitFor({ timeout: 10000 });
    assert.equal(await lists.getByLabel('תוכן הפתק').inputValue(), 'אבא: 012345678');
    await kid.page.reload();
    await kid.page.getByRole('navigation', { name: 'ניווט' }).getByRole('button', { name: 'פתקים' }).click();
    await kidLists.getByLabel('חיפוש בפתקים').fill('זהות');
    await kidLists.getByText(`לא נמצא כלום עם "זהות".`).waitFor();
    await lists.locator('.who-sees').getByRole('button', { name: 'שינוי' }).click();
    await lists.locator('.who-edit').getByRole('button', { name: 'kid' }).click();
    await lists.locator('.who-edit').getByRole('button', { name: 'שמירה', exact: true }).click();
    await lists.locator('.who-sees').getByText('אני, kid').waitFor({ timeout: 10000 });
    await kidLists.locator('.note-card', { hasText: 'תעודות זהות' }).click({ timeout: 10000 });
    await kidLists.locator('.note-file').first().waitFor({ timeout: 10000 });
    await kidLists.locator('.who-sees').getByText(/יכול לשנות/).waitFor();
    assert.equal(await kidLists.locator('.who-sees').getByRole('button', { name: 'שינוי' }).count(), 0, 'only the creator can change who sees');
    await kidLists.getByRole('button', { name: '→ כל הפתקים' }).click();
    await lists.locator('.who-sees').getByRole('button', { name: 'שינוי' }).click();
    await lists.locator('.who-edit').getByRole('button', { name: 'כל המשפחה' }).click();
    await lists.locator('.who-edit').getByRole('button', { name: 'שמירה', exact: true }).click();
    await lists.getByText('פתק משפחתי, כולם יכולים לערוך').waitFor({ timeout: 10000 });
    await lists.locator('.note-file').first().waitFor({ timeout: 10000 });
    await menu(lists, 'מחיקת הפתק');
    await dad.page.getByRole('alertdialog').getByRole('button', { name: 'כן, למחוק' }).click();
    await lists.getByRole('button', { name: 'הוספה', exact: true }).waitFor();
    await kidLists.getByLabel('חיפוש בפתקים').fill('');
    await dad.page.getByRole('navigation', { name: 'ניווט' }).getByRole('button', { name: 'בית' }).click();
    ok('Dad made a private note the daughter cannot see, shared it with her (she cannot change who sees it), then made it a family note again');

    step('Password-locked notes');
    await dad.page.getByRole('navigation', { name: 'ניווט' }).getByRole('button', { name: 'פתקים' }).click();
    await addNew(lists, 'פתק חדש');
    await lists.getByLabel('שם הפתק').fill('קוד אזעקה');
    await lists.getByRole('button', { name: 'יצירת הפתק' }).click();
    await lists.getByLabel('תוכן הפתק').fill('אזעקה: 9876');
    await lists.getByLabel('בחירת קובץ לפתק').setInputFiles('public/icon-pink-512.png');
    await lists.locator('.note-file img').first().waitFor({ timeout: 20000 });
    await lists.getByLabel('תוכן הפתק').blur();
    await menu(lists, 'נעילה בסיסמה');
    await lists.getByLabel('סיסמה חדשה').fill('levi1234');
    await lists.getByLabel('אימות הסיסמה').fill('levi1234');
    if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/note-lock.png` });
    await lists.locator('.note-lock').getByRole('button', { name: 'נעילה' }).click();
    await lists.getByText('נעול בסיסמה, פתוח כרגע').waitFor({ timeout: 15000 });
    await lists.locator('.note-file img').first().waitFor({ timeout: 15000 });
    assert.equal(await lists.getByLabel('תוכן הפתק').inputValue(), 'אזעקה: 9876');
    await lists.getByLabel('תוכן הפתק').fill('אזעקה: 9876\nכספת: 4321');
    await lists.getByLabel('תוכן הפתק').blur();
    await dad.page.waitForTimeout(1500);
    // On the server: only ciphertext, for the text and the file.
    const rest = async (path) => (await fetch(`http://127.0.0.1:8080/v1/projects/demo-family/databases/(default)/documents/${path}`, { headers: { Authorization: 'Bearer owner' } })).json();
    const fams = (await rest('families')).documents ?? [];
    let stored = null;
    let storedFiles = [];
    for (const f of fams) {
      const fid = f.name.split('/').pop();
      const docs = (await rest(`families/${fid}/lists?pageSize=300`)).documents ?? [];
      const hit = docs.find((d) => d.fields?.title?.stringValue === 'קוד אזעקה');
      if (hit) {
        stored = hit.fields;
        const id = hit.name.split('/').pop();
        storedFiles = ((await rest(`families/${fid}/noteFiles?pageSize=300`)).documents ?? []).filter((d) => d.fields.noteId.stringValue === id).map((d) => d.fields);
      }
    }
    assert.ok(stored, 'locked note found on the server');
    assert.equal(stored.locked.booleanValue, true);
    assert.ok(!stored.body.stringValue.includes('9876') && !stored.body.stringValue.includes('4321'), `server holds no plain text: ${stored.body.stringValue}`);
    assert.equal(storedFiles.length, 1, 'one file');
    assert.ok(storedFiles[0].secret && !storedFiles[0].image, 'the file is stored encrypted');
    // Open with its password, a locked note can be shared, after one more question.
    await dad.page.evaluate(() => { window.__shared = null; window.open = (url) => { window.__shared = String(url); return null; }; });
    await menu(lists, 'שיתוף בווטסאפ');
    const shareAsk = dad.page.getByRole('alertdialog', { name: 'הפתק נעול, לשתף בכל זאת?' });
    if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/locked-share.png` });
    await shareAsk.getByRole('button', { name: 'ביטול' }).click();
    assert.equal(await dad.page.evaluate(() => window.__shared), null, 'cancel shares nothing');
    await menu(lists, 'שיתוף בווטסאפ');
    await shareAsk.getByRole('button', { name: 'כן, לשתף' }).click();
    await dad.page.waitForFunction(() => window.__shared);
    assert.match(decodeURIComponent(await dad.page.evaluate(() => window.__shared)), /כספת: 4321/);
    ok('a locked note, once open, can be shared after a question');
    await menu(lists, 'נעילה עכשיו');
    await lists.getByLabel('סיסמת הפתק').waitFor();
    assert.equal(await lists.getByLabel('תוכן הפתק').count(), 0, 'locked: no text shown');
    await lists.getByRole('button', { name: '→ כל הפתקים' }).click();
    await openSection(dad.page, 'פתקים');
    await lists.locator('.note-card', { hasText: 'קוד אזעקה' }).getByText('נעול בסיסמה').waitFor();
    // The daughter needs the password; a wrong one is refused.
    await kid.page.getByRole('navigation', { name: 'ניווט' }).getByRole('button', { name: 'פתקים' }).click();
    await openSection(kid.page, 'פתקים');
    await kidLists.locator('.note-card', { hasText: 'קוד אזעקה' }).click({ timeout: 10000 });
    await kidLists.getByLabel('סיסמת הפתק').fill('nope');
    await kidLists.getByRole('button', { name: 'פתיחה', exact: true }).click();
    await kidLists.getByText('הסיסמה לא נכונה').waitFor({ timeout: 10000 });
    if (process.env.SCREENSHOT_DIR) await kid.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/note-gate.png` });
    await kidLists.getByLabel('סיסמת הפתק').fill('levi1234');
    await kidLists.getByRole('button', { name: 'פתיחה', exact: true }).click();
    await kid.page.waitForFunction(() => document.querySelector('.note-body')?.value.includes('כספת: 4321'), null, { timeout: 15000 });
    await kidLists.locator('.note-file img').first().waitFor({ timeout: 15000 });
    await kidLists.getByRole('button', { name: 'אפשרויות' }).click();
    await kidLists.getByRole('dialog', { name: /^אפשרויות/ }).getByRole('button', { name: 'נעילה עכשיו' }).waitFor();
    assert.equal(await kidLists.getByRole('dialog').getByRole('button', { name: 'הסרת הסיסמה' }).count(), 0, 'only the creator removes the password');
    await kid.page.keyboard.press('Escape'); // the ⋮ menu closes like any popup menu
    await kidLists.getByRole('button', { name: '→ כל הפתקים' }).click();
    await openSection(kid.page, 'פתקים');
    // Dad opens it again and removes the password.
    await lists.locator('.note-card', { hasText: 'קוד אזעקה' }).click();
    await lists.getByLabel('סיסמת הפתק').fill('levi1234');
    await lists.getByRole('button', { name: 'פתיחה', exact: true }).click();
    await menu(lists, 'הסרת הסיסמה');
    await lists.getByText('פתק משפחתי, כולם יכולים לערוך').waitFor({ timeout: 15000 });
    await lists.locator('.note-file img').first().waitFor({ timeout: 15000 });
    assert.equal(await lists.getByLabel('תוכן הפתק').inputValue(), 'אזעקה: 9876\nכספת: 4321');
    await menu(lists, 'מחיקת הפתק');
    await dad.page.getByRole('alertdialog').getByRole('button', { name: 'כן, למחוק' }).click();
    await lists.getByRole('button', { name: 'הוספה', exact: true }).waitFor();
    await dad.page.getByRole('navigation', { name: 'ניווט' }).getByRole('button', { name: 'בית' }).click();
    ok('Dad locked a note with a password: the server holds only ciphertext; the daughter opens it with the password; only Dad removes it');

    step('Password-locked folders');
    const serverNote = async (title) => {
      const rest = async (path) => (await fetch(`http://127.0.0.1:8080/v1/projects/demo-family/databases/(default)/documents/${path}`, { headers: { Authorization: 'Bearer owner' } })).json();
      for (const f of (await rest('families')).documents ?? []) {
        const fid = f.name.split('/').pop();
        const hit = ((await rest(`families/${fid}/lists?pageSize=300`)).documents ?? []).find((d) => d.fields?.title?.stringValue === title);
        if (hit) return hit.fields;
      }
      return null;
    };
    await dad.page.getByRole('navigation', { name: 'ניווט' }).getByRole('button', { name: 'פתקים' }).click();
    await openSection(dad.page, 'פתקים');
    await libFolder(lists, 'מסמכים');
    await lists.locator('.folder-card', { hasText: 'מסמכים' }).click();
    await addNew(lists, 'פתק חדש');
    await lists.getByLabel('שם הפתק').fill('דרכון');
    await lists.getByRole('button', { name: 'יצירת הפתק' }).click();
    await lists.getByLabel('תוכן הפתק').fill('דרכון: 111');
    await lists.getByLabel('בחירת קובץ לפתק').setInputFiles('public/icon-pink-512.png');
    await lists.locator('.note-file img').first().waitFor({ timeout: 20000 });
    await lists.getByLabel('תוכן הפתק').blur();
    await lists.getByRole('button', { name: '→ מסמכים' }).click();
    await kid.page.getByRole('navigation', { name: 'ניווט' }).getByRole('button', { name: 'פתקים' }).click();
    await openSection(kid.page, 'פתקים');
    await kidLists.locator('.folder-card', { hasText: 'מסמכים' }).click({ timeout: 10000 });
    await addNew(kidLists, 'פתק חדש');
    await kidLists.getByLabel('שם הפתק').fill('של הבת');
    await kidLists.getByRole('button', { name: 'יצירת הפתק' }).click();
    await kidLists.getByLabel('תוכן הפתק').fill('הבת: 222');
    await kidLists.getByLabel('תוכן הפתק').blur();
    await kidLists.getByRole('button', { name: '→ מסמכים' }).click();
    await lists.locator('.note-card', { hasText: 'של הבת' }).getByText('הבת: 222').waitFor({ timeout: 10000 });
    // Dad locks the folder: both notes, the daughter's too, are encrypted.
    await menu(lists, 'נעילת התיקייה בסיסמה');
    await lists.getByLabel('סיסמה חדשה לתיקייה').fill('docs5678');
    await lists.getByLabel('אימות סיסמת התיקייה').fill('docs5678');
    await lists.locator('.note-lock').getByRole('button', { name: 'נעילה' }).click();
    await lists.locator('.note-card', { hasText: 'של הבת' }).getByText('נעול בסיסמה').waitFor({ timeout: 20000 });
    await lists.locator('.note-card', { hasText: 'דרכון' }).getByText('נעול בסיסמה').waitFor({ timeout: 20000 });
    await lists.getByRole('status').waitFor({ state: 'detached', timeout: 20000 });
    for (const [t, secret] of [['דרכון', '111'], ['של הבת', '222']]) {
      const n = await serverNote(t);
      assert.ok(n.locked.booleanValue && n.lockFolder.stringValue && !n.body.stringValue.includes(secret), `${t} is encrypted on the server`);
    }
    if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/folder-locked-open.png` });
    await menu(lists, 'נעילה עכשיו');
    await lists.getByLabel('סיסמת התיקייה').waitFor();
    assert.equal(await lists.locator('.note-card').count(), 0, 'a shut folder shows no notes');
    await lists.getByRole('button', { name: '→ כל הפתקים' }).click();
    await openSection(dad.page, 'פתקים');
    await lists.locator('.folder-card', { hasText: 'מסמכים' }).getByLabel('נעולה').waitFor();
    // The daughter opens the folder with its password; her note opens with no extra password.
    await kidLists.getByLabel('סיסמת התיקייה').waitFor({ timeout: 10000 });
    await kidLists.getByLabel('סיסמת התיקייה').fill('wrong');
    await kidLists.getByRole('button', { name: 'פתיחה', exact: true }).click();
    await kidLists.getByText('הסיסמה לא נכונה').waitFor({ timeout: 10000 });
    if (process.env.SCREENSHOT_DIR) await kid.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/folder-gate.png` });
    await kidLists.getByLabel('סיסמת התיקייה').fill('docs5678');
    await kidLists.getByRole('button', { name: 'פתיחה', exact: true }).click();
    await kidLists.locator('.note-card', { hasText: 'של הבת' }).click({ timeout: 10000 });
    await kid.page.waitForFunction(() => document.querySelector('.note-body')?.value === 'הבת: 222', null, { timeout: 15000 });
    await kidLists.getByText('בתיקייה נעולה, פתוח כרגע').waitFor();
    // Moving it out of the folder opens it up.
    await kidLists.getByRole('button', { name: 'אפשרויות' }).click();
    await kidLists.getByRole('dialog', { name: /^אפשרויות/ }).getByRole('button', { name: 'העברה לתיקייה' }).click();
    await kidLists.getByRole('dialog', { name: /^העברה לתיקייה/ }).getByRole('button', { name: 'בלי תיקייה (ראשי)' }).click();
    await kidLists.getByText('פתק משפחתי, כולם יכולים לערוך').waitFor({ timeout: 15000 });
    await kid.page.waitForTimeout(1000);
    const out = await serverNote('של הבת');
    assert.ok(!out.locked.booleanValue && out.body.stringValue === 'הבת: 222', 'moved out: plain again');
    await kidLists.getByRole('button', { name: '→ כל הפתקים' }).click();
    await openSection(kid.page, 'פתקים');
    // Dad opens the folder and removes its password.
    await lists.locator('.folder-card', { hasText: 'מסמכים' }).click();
    await lists.getByLabel('סיסמת התיקייה').fill('docs5678');
    await lists.getByRole('button', { name: 'פתיחה', exact: true }).click();
    await menu(lists, 'הסרת הסיסמה');
    await lists.locator('.note-card', { hasText: 'דרכון' }).getByText('דרכון: 111').waitFor({ timeout: 20000 });
    await lists.getByRole('button', { name: 'אפשרויות' }).click();
    await lists.getByRole('dialog').getByRole('button', { name: 'נעילת התיקייה בסיסמה' }).waitFor();
    if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/folder-menu.png` });
    await dad.page.keyboard.press('Escape');
    await lists.getByRole('button', { name: '→ כל הפתקים' }).click();
    await dad.page.getByRole('navigation', { name: 'ניווט' }).getByRole('button', { name: 'בית' }).click();
    ok('Dad locked a folder: his note and the daughter\'s are encrypted; she opens the folder with its password, moves her note out (plain again); Dad removes the password');

    await planner(dad.page, 'schedule');
    await upcomingView(dad.page);
    await calMenu(dad.page, 'הוספה', 'אירוע חדש');
    await dad.page.getByPlaceholder('למשל: חוג כדורסל').fill('חוג ציור');
    await dad.page.locator('input[type=time]').fill('17:30');
    await dad.page.getByLabel('עד שעה (לא חובה)').fill('18:15');
    if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/event-end-time.png` });
    await dad.page.getByRole('group', { name: 'מי משתתף' }).getByRole('button', { name: 'kid' }).click();
    await dad.page.getByRole('button', { name: 'שמירה', exact: true }).click();
    await kid.page.reload();
    await planner(kid.page, 'schedule');
    await kid.page.locator('.row', { hasText: 'חוג ציור' }).getByText('17:30').waitFor({ timeout: 10000 });
    await kid.page.locator('.row', { hasText: 'חוג ציור' }).getByText('עד 18:15').waitFor();
    if (process.env.SCREENSHOT_DIR) await kid.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/event-end-row.png` });
    ok('event added by Dad (17:30 until 18:15) appears in the daughter\'s calendar');
    await calMenu(dad.page, 'הוספה', 'אירוע חדש');
    await dad.page.getByPlaceholder('למשל: חוג כדורסל').fill('טיול שנתי');
    await dad.page.getByLabel('כמה ימים').check();
    const dayLabelFor = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric' }); };
    const iso = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString('sv-SE'); };
    await dad.page.getByLabel('מתאריך').fill(iso(1));
    await dad.page.getByLabel('עד תאריך').fill(iso(3));
    await dad.page.getByRole('button', { name: 'שמירה', exact: true }).click();
    await dad.page.locator('.row', { hasText: 'טיול שנתי' }).locator('.until').waitFor();
    ok('multi-day event saved with an end date');
    await calMenu(dad.page, 'הוספה', 'אירוע חדש');
    await dad.page.getByPlaceholder('למשל: חוג כדורסל').fill('שיעור פרטי');
    await dad.page.getByLabel('תאריך', { exact: true }).fill(iso(1));
    await dad.page.locator('.sheet input[type=time]').fill('16:00');
    await dad.page.getByLabel('חוזר כל שבוע').check();
    await dad.page.getByRole('button', { name: 'שמירה', exact: true }).click();
    for (const n of [1, 8, 15]) {
      await dad.page.locator('.dept', { hasText: dayLabelFor(n) }).locator('.row', { hasText: 'שיעור פרטי' }).waitFor({ timeout: 5000 });
    }
    assert.ok(await dad.page.locator('.row', { hasText: 'שיעור פרטי' }).first().innerText().then((t) => t.includes('כל ')), 'weekly label');
    assert.equal(await dad.page.locator('.row', { hasText: 'שיעור פרטי' }).first().locator('.until .lead-icon svg').count() > 0, true, 'repeat icon');
    ok('a weekly event shows up every week');
    if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/icons-calendar.png` });
    await dad.page.getByRole('button', { name: 'לוח חודשי' }).click();
    for (const n of [1, 2, 3]) {
      const day = new Date(); day.setDate(day.getDate() + n);
      if (day.getMonth() !== new Date().getMonth()) continue;
      await dad.page.locator('.month-grid .day', { has: dad.page.locator('.num', { hasText: new RegExp(`^${day.getDate()}$`) }) }).locator('.mark.ev').waitFor();
    }
    await dad.page.locator('.month-grid .day.today .mark.ev').waitFor();
    await calMenu(dad.page, 'הוספה', 'משימה ליומן');
    await dad.page.getByPlaceholder('למשל: לקנות מתנה לסבתא').fill('לקנות מתנה');
    await dad.page.getByRole('dialog').getByRole('button', { name: 'kid' }).click();
    await dad.page.getByRole('dialog').getByRole('button', { name: 'הוספה' }).click();
    await dad.page.locator('.month .row', { hasText: 'לקנות מתנה' }).getByText('kid').waitFor();
    await dad.page.locator('.month-grid .day.today .mark.tk').waitFor();
    await kid.page.locator('.row', { hasText: 'לקנות מתנה' }).waitFor({ timeout: 10000 });
    ok('month view marks today; a task added on a calendar day shows there and in the daughter\'s calendar');
    // The "+" says it adds to the calendar (on the picked date, which can be changed), and can add a birthday on that day.
    {
      await dad.page.getByRole('button', { name: 'הוספה', exact: true }).click();
      const addMenu = dad.page.getByRole('dialog', { name: 'הוספה: הוספה ליומן' });
      await addMenu.getByText(/^תאריך: היום .*\(אפשר לשנות\)$/).waitFor();
      if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/calendar-add-menu.png` });
      await addMenu.getByRole('button', { name: 'יום הולדת' }).click();
      const book = dad.page.getByRole('dialog', { name: 'ימי הולדת' });
      const now = new Date();
      assert.equal(await book.locator('select').nth(0).inputValue(), String(now.getDate()), 'the birthday starts on the picked day');
      assert.equal(await book.locator('select').nth(1).inputValue(), String(now.getMonth() + 1), 'and month');
      await book.getByRole('button', { name: 'חזרה' }).click();
      await book.getByRole('button', { name: 'סגירה' }).click();
      ok('the calendar "+" adds an event, a task or a birthday on the picked date');
    }
    // The ⋮ menu opens as a small card at the top right, with quick lists of events and tasks.
    await dad.page.getByRole('button', { name: 'אפשרויות', exact: true }).click();
    const calMore = dad.page.getByRole('dialog', { name: /^אפשרויות/ });
    const box = await calMore.boundingBox();
    const pageW = dad.page.viewportSize().width;
    assert.ok(box.y < 200 && box.x + box.width > pageW - 20, `menu at the top right: ${JSON.stringify(box)}`);
    if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/calendar-menu.png` });
    await calMore.getByRole('button', { name: 'אירועים קרובים' }).click();
    const evSheet = dad.page.getByRole('dialog', { name: 'אירועים קרובים' });
    await evSheet.locator('.row', { hasText: 'טיול שנתי' }).waitFor();
    await evSheet.locator('.row', { hasText: 'שיעור פרטי' }).first().waitFor();
    assert.equal(await evSheet.locator('.row', { hasText: 'לקנות מתנה' }).count(), 0, 'no tasks in the events list');
    if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/calendar-events.png` });
    await evSheet.getByRole('button', { name: 'סגירה' }).click();
    // In another month "היום" shows; on a narrow phone it must not sit on top of the view switch.
    {
      const size = dad.page.viewportSize();
      await dad.page.setViewportSize({ width: 320, height: size.height });
      await dad.page.getByRole('button', { name: 'החודש הבא' }).click();
      const todayBtn = await dad.page.getByRole('button', { name: 'היום', exact: true }).boundingBox();
      const toggle = await dad.page.getByRole('button', { name: 'תצוגת רשימה' }).boundingBox();
      const apart = todayBtn.x + todayBtn.width <= toggle.x + 1 || toggle.x + toggle.width <= todayBtn.x + 1;
      assert.ok(apart, `"היום" and the view switch do not overlap (${JSON.stringify(todayBtn)} / ${JSON.stringify(toggle)})`);
      if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/calendar-other-month.png` });
      await dad.page.getByRole('button', { name: 'היום', exact: true }).click();
      await dad.page.setViewportSize(size);
      ok('in another month, "היום" and the view switch sit side by side, even on a narrow phone');
    }
    await calMenu(dad.page, 'אפשרויות', 'משימות');
    const taskSheet = dad.page.getByRole('dialog', { name: 'משימות' });
    await taskSheet.locator('.row', { hasText: 'לקנות מתנה' }).getByText('kid').waitFor();
    assert.equal(await taskSheet.locator('.row', { hasText: 'טיול שנתי' }).count(), 0, 'no events in the tasks list');
    if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/calendar-tasks.png` });
    await taskSheet.getByRole('button', { name: 'סגירה' }).click();
    ok('the calendar ⋮ menu opens at the top right and lists upcoming events and open tasks separately');
    if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/calendar-month.png` });
    if (process.env.SCREENSHOT_DIR) {
      await kid.page.getByRole('navigation').getByRole('button', { name: 'בית' }).click();
      await kid.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/home.png` });
    }

    step('Removed member loses access');
    await dad.page.getByLabel('הגדרות').click();
    // Long names stay on one line: rename and remove live in each person's ⋮ menu.
    await dad.page.locator('.person', { hasText: 'kid' }).getByRole('button', { name: 'אפשרויות' }).click();
    await dad.page.getByRole('dialog', { name: 'אפשרויות: kid' }).getByRole('button', { name: 'שינוי שם' }).waitFor();
    if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/member-menu.png` });
    await dad.page.getByRole('dialog', { name: 'אפשרויות: kid' }).getByRole('button', { name: 'הסרה מהמשפחה' }).click();
    await kid.page.getByText('אין לך גישה למשפחה הזו').waitFor({ timeout: 15000 }).catch(async (e) => {
      console.log('  [debug] kid page:', (await kid.page.locator('body').innerText()).slice(0, 300).replace(/\n/g, ' | '));
      throw e;
    });
    ok('daughter removed → access gone immediately');

    if (process.env.SCREENSHOT_DIR) {
      await dad.page.getByRole('dialog').getByRole('button', { name: 'סגירה' }).click().catch(() => {});
      await dad.page.getByRole('navigation').getByRole('button', { name: 'קניות' }).click();
      await goShop(dad, 'רשימת הקניות');
      await add(dad, 'עגבניות, מלפפונים, 2 אבוקדו, חצי קילו ענבים, בצל, שישייה מים\nחלב 3%, 10 ביצים, גבינה צהובה, קוטג׳\nפיתות, קילו חזה עוף, אורז, פסטה, במבה, שקיות זבל, נייר טואלט');
      await row(dad, 'נייר טואלט').waitFor();
      await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/list-long.png` });
      for (const [label, file] of [['צהוב ושחור', 'list-gold.png'], ['ירוק ולבן', 'list-green.png'], ['לבן וזהב', 'list-goldlight.png'], ['כתום ולבן', 'list-orange.png'], ['תכלת ולבן', 'list-sky.png'], ['ורוד ולבן', null]]) {
        await dad.page.getByRole('button', { name: 'הגדרות' }).click();
        const wide = await dad.page.evaluate(() => {
          const sheet = document.querySelector('.sheet');
          const w = document.documentElement.clientWidth;
          const out = [...sheet.querySelectorAll('*')]
            .filter((el) => { const r = el.getBoundingClientRect(); return r.right > w + 1 || r.left < -1; })
            .slice(0, 5)
            .map((el) => `${el.tagName}.${el.className} ${Math.round(el.getBoundingClientRect().left)}..${Math.round(el.getBoundingClientRect().right)}`);
          return { sheet: [sheet.scrollWidth, sheet.clientWidth], out };
        });
        assert.deepEqual(wide.out, [], `settings sheet overflows sideways: ${JSON.stringify(wide)}`);
        if (!file) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/settings.png` });
        await dad.page.getByRole('dialog').getByRole('button', { name: label }).click();
        await dad.page.getByRole('dialog').getByRole('button', { name: 'סגירה' }).click();
        if (file) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/${file}` });
        if (file) {
          // The top of the list: the logo and the WhatsApp button take the palette's colour.
          await dad.page.evaluate(() => window.scrollTo(0, 0));
          await dad.page.waitForTimeout(300);
          await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/top-${file}` });
        }
      }
      await planner(dad.page, 'tasks');
      await dad.page.getByRole('button', { name: 'רק שלי' }).waitFor();
      await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/tasks.png` });
    }
    if (process.env.STRESS) {
      await dad.page.setViewportSize({ width: 1280, height: 800 });
      await dad.page.reload();
      await dad.page.getByRole('navigation').waitFor();
      const errs = [];
      dad.page.on('pageerror', (e) => errs.push(e.message));
      const tabs = ['בית', 'קניות', 'יומן', 'רשימות', 'צ׳אט'];
      for (let i = 0; i < 200; i++) {
        const t = tabs[Math.floor(Math.random() * tabs.length)];
        await dad.page.getByRole('navigation').getByRole('button', { name: t }).click();
        if (t === 'יומן' && Math.random() < 0.5) await calMenu(dad.page, 'אפשרויות', 'משימות');
        if (t === 'רשימות' && Math.random() < 0.5) await dad.page.locator('.list-card').first().click().catch(() => {});
        await dad.page.waitForTimeout(Math.random() * 100);
        const st = await dad.page.evaluate(() => ({ app: !!document.querySelector('.app'), main: document.querySelector('main')?.innerText.length ?? -1 }));
        if (!st.app || st.main <= 0) console.log('BLANK', i, t, JSON.stringify(st));
      }
      console.log('stress errors:', JSON.stringify([...new Set(errs)]));
    }
    console.log('\nALL CHECKS PASSED');
  } catch (e) {
    // A picture of each phone at the moment it failed, for CI to keep.
    const dir = process.env.FAIL_SHOTS_DIR || process.env.SCREENSHOT_DIR;
    const pages = browser.contexts().flatMap((c) => c.pages());
    if (dir) for (const [i, pg] of pages.entries()) await pg.screenshot({ path: `${dir}/failed-${i}.png` }).catch(() => {});
    throw e;
  } finally {
    await browser.close();
  }
}

main().catch((e) => {
  console.error('\nFAILED:', e.message);
  process.exit(1);
});
