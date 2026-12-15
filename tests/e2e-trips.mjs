// End-to-end check on two simulated phones: one week of a weekly event is
// cancelled offline on one phone, and the other phone sees it after reconnecting.
// Run like tests/run-e2e.sh does, with this file in place of e2e-offline-sync.mjs.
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


// Trips: the home square, a new trip on one phone shows on the other, an offline edit syncs, tasks stay in the calendar.
async function main() {
  const browser = await chromium.launch({ executablePath });
  const shot = (p, n) => process.env.SCREENSHOT_DIR && p.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/${n}.png` });
  try {
    step('Dad creates the family and approves the daughter');
    const dad = await newPhone(browser, 'dad');
    await dad.page.getByRole('button', { name: /ליצור משפחה חדשה/ }).click();
    await dad.page.getByLabel('שם המשפחה').fill('משפחת בדיקה');
    await dad.page.getByRole('button', { name: 'יצירת משפחה' }).click();
    await dad.page.getByRole('navigation').getByRole('button', { name: 'יומן' }).waitFor({ timeout: 20000 });
    await dad.page.getByLabel('הגדרות').click();
    await dad.page.getByLabel('תפקיד').selectOption('child');
    await dad.page.getByRole('button', { name: 'יצירת הזמנה' }).click();
    const code = (await dad.page.locator('.invite code').first().textContent()).trim();
    const kid = await newPhone(browser, 'kid');
    await kid.page.getByLabel('קוד הזמנה').fill(code);
    await kid.page.getByRole('button', { name: 'שליחת בקשה להצטרפות' }).click();
    await kid.page.getByText('ממתין לאישור').waitFor();
    await dad.page.getByRole('button', { name: 'אישור', exact: true }).click();
    await dad.page.getByRole('dialog').getByLabel('סגירה').click();
    await kid.page.getByRole('navigation').getByRole('button', { name: 'יומן' }).waitFor({ timeout: 15000 });
    ok('two phones in one family');

    step('The home screen has "טיולים" in place of "משימות"');
    const home = (p) => p.page.getByRole('navigation').getByRole('button', { name: 'בית' }).click();
    await home(dad);
    const tile = (p) => p.page.locator('.tile', { hasText: 'טיולים' });
    await tile(dad).waitFor();
    assert.equal(await dad.page.locator('.tile', { hasText: 'משימות' }).count(), 0, 'no tasks square');
    assert.match(await tile(dad).textContent(), /אין טיולים קרובים/);
    await shot(dad, 'home-empty');
    ok('trips square, no tasks square');

    step('Dad opens a trip with dates');
    const iso = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString('sv-SE'); };
    await tile(dad).click();
    await dad.page.getByRole('button', { name: '+ טיול חדש' }).click();
    const form = dad.page.getByRole('dialog', { name: 'טיול חדש' });
    await form.getByLabel('שם הטיול').fill('יוון');
    await form.getByLabel('יעד (לא חובה)').fill('אתונה');
    await form.getByLabel('יציאה').fill(iso(12));
    await form.getByLabel('חזרה').fill(iso(5));
    await form.getByText('תאריך החזרה לפני תאריך היציאה').waitFor();
    assert.equal(await form.getByRole('button', { name: 'יצירת הטיול' }).isDisabled(), true, 'a return before the departure cannot be saved');
    await form.getByLabel('חזרה').fill(iso(18));
    await shot(dad, 'trip-form');
    await form.getByRole('button', { name: 'יצירת הטיול' }).click();
    await dad.page.locator('.trip-card', { hasText: 'יוון' }).waitFor();
    assert.match(await dad.page.locator('.trip-card').textContent(), /בעוד 12 ימים/);
    await shot(dad, 'trip-page');
    await dad.page.getByRole('button', { name: '→ כל הטיולים' }).click();
    await dad.page.locator('.trip-row', { hasText: 'יוון' }).waitFor();
    await shot(dad, 'trips-list');
    ok('the trip opens on its own page and stands in the list');

    step('The daughter sees it on her home square');
    await home(kid);
    await kid.page.locator('.tile', { hasText: 'יוון: בעוד 12 ימים' }).waitFor({ timeout: 15000 });
    await shot(kid, 'home-trip');
    ok('synced to the second phone');

    step('The daughter, offline, changes the destination; Dad sees it after she reconnects');
    // The app itself must be installed on the phone (service worker) to open offline after a restart.
    await kid.page.waitForFunction(() => navigator.serviceWorker?.controller != null, null, { timeout: 15000 }).catch(async () => {
      await kid.page.reload();
      await kid.page.waitForFunction(() => navigator.serviceWorker?.controller != null);
      await home(kid);
    });
    await kid.context.setOffline(true);
    await tile(kid).click();
    await kid.page.locator('.trip-row', { hasText: 'יוון' }).click();
    await kid.page.getByRole('button', { name: 'עריכת הטיול' }).click();
    const edit = kid.page.getByRole('dialog', { name: 'עריכת טיול' });
    await edit.getByLabel('יעד (לא חובה)').fill('כרתים');
    await edit.getByRole('button', { name: 'שמירה' }).click();
    await kid.page.locator('.trip-card', { hasText: 'כרתים' }).waitFor();
    ok('offline edit shows at once on her phone');
    await kid.page.reload();
    await kid.page.getByRole('navigation').getByRole('button', { name: 'בית' }).waitFor({ timeout: 15000 });
    await home(kid);
    await tile(kid).click();
    await kid.page.locator('.trip-row', { hasText: 'כרתים' }).waitFor({ timeout: 15000 });
    ok('offline: the trip and the edit survive an app restart');
    await dad.page.waitForTimeout(1500);
    assert.equal(await dad.page.locator('.trip-row', { hasText: 'כרתים' }).count(), 0, 'Dad does not see it while she is offline');
    await kid.context.setOffline(false);
    await dad.page.locator('.trip-row', { hasText: 'כרתים' }).waitFor({ timeout: 20000 });
    ok('after reconnecting, Dad sees the new destination');

    step('Tasks are still in the calendar');
    await planner(dad.page, 'tasks');
    const tasks = dad.page.getByRole('dialog', { name: /משימות/ });
    await tasks.getByText('אין משימות פתוחות').waitFor({ timeout: 5000 });
    await shot(dad, 'calendar-tasks');
    await tasks.getByRole('button', { name: /סגירה/ }).first().click();
    ok('the tasks open from the calendar');

    step('Dad deletes the trip');
    await home(dad);
    await tile(dad).click();
    await dad.page.locator('.trip-row', { hasText: 'כרתים' }).click();
    await dad.page.getByRole('button', { name: 'מחיקה' }).click();
    await dad.page.getByRole('alertdialog').getByRole('button', { name: /מחיקה|למחוק|כן/ }).first().click();
    await dad.page.locator('.trip-row').waitFor({ state: 'detached' });
    await home(kid);
    await kid.page.locator('.tile', { hasText: 'אין טיולים קרובים' }).waitFor({ timeout: 15000 });
    ok('deleted on both phones');
    console.log('\nALL TRIP CHECKS PASSED');
  } finally {
    await browser.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
