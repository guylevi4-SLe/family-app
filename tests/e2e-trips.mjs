// End-to-end check on two simulated phones: one week of a weekly event is
// cancelled offline on one phone, and the other phone sees it after reconnecting.
// Run like tests/run-e2e.sh does, with this file in place of e2e-offline-sync.mjs.
import { chromium, devices } from 'playwright';
import assert from 'node:assert/strict';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** A one-page PDF with a line of text, built by hand (offsets counted for the xref table). */
function tinyPdf(text) {
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    null,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  const stream = `BT /F1 24 Tf 30 100 Td (${text}) Tj ET`;
  objs[3] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  let out = '%PDF-1.4\n';
  const offsets = [];
  objs.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
const dir = mkdtempSync(join(tmpdir(), 'trip-docs-'));
const PDF = join(dir, 'boarding-pass.pdf');
const XLSX = join(dir, 'budget.xlsx');
writeFileSync(PDF, tinyPdf('BOARDING PASS LY541'));
writeFileSync(XLSX, Buffer.from('PK fake spreadsheet bytes'));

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
    assert.equal(await dad.page.locator('.cat-tile').count(), 9, 'the trip opens on a grid of 8 categories and the suitcase');
    await shot(dad, 'trip-page');
    const gcal = await dad.page.getByRole('group', { name: 'הוספה ליומן שלי' }).getByRole('link', { name: 'יומן Google' }).getAttribute('href');
    assert.ok(gcal.includes(`dates=${iso(12).replace(/-/g, '')}%2F`), 'the Google link covers the trip from the day it leaves');
    const [ics] = await Promise.all([dad.page.waitForEvent('download'), dad.page.getByRole('group', { name: 'הוספה ליומן שלי' }).getByRole('button', { name: 'יומן Apple' }).click()]);
    const icsBody = await (await import('node:fs/promises')).readFile(await ics.path(), 'utf8');
    assert.ok(icsBody.includes(`DTSTART;VALUE=DATE:${iso(12).replace(/-/g, '')}`) && icsBody.includes('LOCATION:אתונה'), 'the calendar file holds the trip');
    await dad.page.getByRole('button', { name: '→ כל הטיולים' }).click();
    await dad.page.locator('.trip-row', { hasText: 'יוון' }).waitFor();
    await shot(dad, 'trips-list');
    ok('the trip opens on its own page and stands in the list');

    step('The daughter sees it on her home square');
    await home(kid);
    await kid.page.locator('.tile', { hasText: 'יוון: בעוד 12 ימים' }).waitFor({ timeout: 15000 });
    await shot(kid, 'home-trip');
    ok('synced to the second phone');

    step('Dad adds a boarding pass (PDF) and a budget (Excel)');
    await dad.page.locator('.trip-row', { hasText: 'יוון' }).click();
    const addDoc = async (file, title, category, group) => {
      await openCat(dad, category);
      await dad.page.getByRole('button', { name: '+ הוספת מסמך' }).click();
      const sheet = dad.page.getByRole('dialog', { name: 'מסמך חדש' });
      const picked = sheet.getByRole('group', { name: 'קטגוריה' }).getByRole('button', { pressed: true });
      assert.equal((await picked.textContent()).trim().endsWith(category), true, 'the sheet opens on the category it was added from');
      await sheet.getByLabel('בחירת קובץ למסמך').setInputFiles(file);
      await sheet.getByLabel('שם המסמך').fill(title);
      if (group) await sheet.getByLabel('קבוצה (לא חובה)').fill(group);
      if (title === 'כרטיס עלייה') await shot(dad, 'doc-add');
      await sheet.getByRole('button', { name: 'העלאה' }).click();
      await sheet.waitFor({ state: 'detached', timeout: 20000 });
      await dad.page.locator(group ? '.cat-tile' : '.trip-cat .trip-doc', { hasText: group || title }).waitFor();
      if (title === 'תקציב') await shot(dad, 'trip-category');
      await backToTrip(dad);
    };
    await addDoc(PDF, 'כרטיס עלייה', 'טיסות', 'טיסות להודו וחזרה');
    await addDoc(XLSX, 'תקציב', 'אחר');
    await dad.page.locator('.trip-offline.ready').waitFor({ timeout: 20000 });
    await dad.page.locator('.cat-tile', { hasText: 'טיסות' }).locator('.cat-count', { hasText: '1' }).waitFor();
    await shot(dad, 'trip-grid');
    await dad.page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await dad.page.waitForTimeout(300);
    await shot(dad, 'trip-grid-bottom');
    await openCat(dad, 'טיסות');
    await shot(dad, 'flights-groups');
    await openGroup(dad, 'טיסות להודו וחזרה');
    await dad.page.locator('.trip-doc img.doc-thumb').waitFor({ timeout: 15000 });
    ok('both documents are in their categories (with a count on the tile), the PDF with its quick-look page');
    await dad.page.locator('.trip-doc', { hasText: 'כרטיס עלייה' }).click();
    const link = dad.page.getByRole('link', { name: 'פתיחת הקובץ המקורי' });
    await link.waitFor({ timeout: 15000 });
    const pdfBytes = await dad.page.evaluate(async (u) => (await (await fetch(u)).text()).slice(0, 8), await link.getAttribute('href'));
    assert.equal(pdfBytes, '%PDF-1.4', 'the link opens the original PDF itself');
    await dad.page.locator('.doc-page img').waitFor();
    await shot(dad, 'doc-sheet');
    // A second flight document: the group already used is offered as a button.
    const docSheet = dad.page.getByRole('dialog', { name: 'כרטיס עלייה' });
    await docSheet.getByRole('button', { name: 'שינוי שם, קטגוריה או קבוצה' }).click();
    await docSheet.getByLabel('קבוצה (לא חובה)').fill('טיסות פנים');
    await docSheet.getByRole('button', { name: 'שמירה' }).click();
    await docSheet.getByLabel('סגירה').click();
    await dad.page.locator('.trip-back').click();
    await openGroup(dad, 'טיסות פנים');
    await dad.page.locator('.trip-doc', { hasText: 'כרטיס עלייה' }).waitFor();
    await shot(dad, 'group-page');
    // Adding from inside a group puts the new document in it; the groups in use are offered as buttons.
    await dad.page.getByRole('button', { name: '+ הוספת מסמך' }).click();
    const again = dad.page.getByRole('dialog', { name: 'מסמך חדש' });
    assert.equal(await again.getByLabel('קבוצה (לא חובה)').inputValue(), 'טיסות פנים');
    await again.getByRole('group', { name: 'קבוצות קיימות' }).getByRole('button', { name: 'טיסות פנים', pressed: true }).waitFor();
    await shot(dad, 'doc-add-group');
    await again.getByRole('button', { name: 'ביטול' }).click();
    await backToTrip(dad);
    ok('the original file opens from its link; the quick look shows the page');

    step('Dad keeps a link to the live Google Sheets itinerary');
    const SHEET = 'https://docs.google.com/spreadsheets/d/abc123/edit';
    await openCat(dad, 'מסלול');
    await dad.page.getByRole('button', { name: '+ הוספת מסמך' }).click();
    const add = dad.page.getByRole('dialog', { name: 'מסמך חדש' });
    await add.getByRole('radio', { name: /קישור/ }).click();
    await add.getByLabel('כתובת הקישור').fill('docs.google.com/spreadsheets/d/abc123/edit');
    assert.equal(await add.getByLabel('שם הקישור').inputValue(), 'מסלול הטיול', 'a Sheets link gets a ready title');
    await shot(dad, 'link-add');
    await add.getByRole('button', { name: 'שמירת הקישור' }).click();
    const linkRow = (p) => p.page.locator('.trip-cat').getByRole('link', { name: /מסלול הטיול/ });
    await linkRow(dad).waitFor();
    assert.equal(await linkRow(dad).getAttribute('href'), SHEET);
    assert.equal(await linkRow(dad).getAttribute('target'), '_blank');
    assert.match(await linkRow(dad).textContent(), /גוגל שיטס/);
    await shot(dad, 'trip-with-link');
    ok('the link sits under "מסלול" and opens the live sheet');
    await dad.page.getByRole('button', { name: 'עריכת הקישור מסלול הטיול' }).click();
    const editLink = dad.page.getByRole('dialog', { name: 'עריכת קישור' });
    await editLink.getByLabel('שם הקישור').fill('מסלול יומי');
    await editLink.getByRole('button', { name: 'שמירה' }).click();
    await dad.page.getByRole('link', { name: /מסלול יומי/ }).waitFor();
    await backToTrip(dad);
    ok('renamed');

    step('Photos: a link to the Google Photos album, no uploads');
    const ALBUM = 'https://photos.app.goo.gl/AbC123xyz';
    await openCat(dad, 'תמונות');
    await dad.page.getByText('עוד אין כאן אלבומים').waitFor();
    await dad.page.getByRole('button', { name: '+ קישור לאלבום' }).click();
    const albumAdd = dad.page.getByRole('dialog', { name: 'אלבום חדש' });
    assert.equal(await albumAdd.getByRole('radio', { name: 'קובץ' }).count(), 0, 'no file upload for photos');
    await albumAdd.getByLabel('כתובת הקישור').fill(ALBUM);
    assert.equal(await albumAdd.getByLabel('שם האלבום').inputValue(), 'אלבום הטיול', 'an album link gets a ready title');
    await shot(dad, 'album-add');
    await albumAdd.getByRole('button', { name: 'שמירת האלבום' }).click();
    const albumRow = (p) => p.page.locator('.trip-cat').getByRole('link', { name: /אלבום הטיול/ });
    await albumRow(dad).waitFor();
    assert.equal(await albumRow(dad).getAttribute('href'), ALBUM);
    assert.match(await albumRow(dad).textContent(), /גוגל תמונות/);
    await shot(dad, 'trip-photos');
    await backToTrip(dad);
    assert.match(await dad.page.locator('.cat-tile', { hasText: 'תמונות' }).textContent(), /1/);
    await home(kid);
    await tile(kid).click();
    await kid.page.locator('.trip-row', { hasText: 'יוון' }).click();
    await openCat(kid, 'תמונות');
    await albumRow(kid).waitFor({ timeout: 15000 });
    await backToTrip(kid);
    await kid.page.getByRole('button', { name: '→ כל הטיולים' }).click();
    await home(kid);
    await dad.page.locator('.cat-tile', { hasText: 'אחר' }).click();
    await dad.page.getByRole('button', { name: '+ הוספת מסמך' }).click();
    const otherAdd = dad.page.getByRole('dialog', { name: 'מסמך חדש' });
    assert.equal(await otherAdd.getByRole('group', { name: 'קטגוריה' }).getByRole('button', { name: 'תמונות' }).count(), 0, 'a file cannot go under photos');
    await otherAdd.getByRole('button', { name: 'ביטול' }).click();
    await backToTrip(dad);
    ok('the album link opens Google Photos, on both phones');

    step('Sharing: the boarding pass file itself, and a link to all the flights');
    const fakeShare = (p) => p.page.evaluate(() => {
      window.__shared = null;
      navigator.canShare = () => true;
      navigator.share = async (d) => { window.__shared = { url: d.url, title: d.title, file: d.files?.[0] && { name: d.files[0].name, type: d.files[0].type, size: d.files[0].size } }; };
    });
    await fakeShare(dad);
    await openCat(dad, 'טיסות');
    await dad.page.getByRole('button', { name: 'שיתוף קישור לטיסות' }).click();
    const sharedLink = await dad.page.evaluate(() => window.__shared);
    assert.match(sharedLink.url, /\/\?open=trip&trip=[\w-]+&cat=flights$/, 'the link names the trip and its flights');
    assert.match(sharedLink.title, /טיסות · יוון/);
    // "שליחה לבן משפחה": the only other member is already picked; the request is accepted (no error banner).
    await dad.page.getByRole('button', { name: 'שליחה לבן משפחה' }).click();
    const sendSheet = dad.page.getByRole('dialog', { name: 'שליחה לבן משפחה' });
    await sendSheet.getByRole('heading', { name: 'שליחת הטיסות לבן משפחה' }).waitFor();
    assert.equal(await sendSheet.getByRole('button', { name: 'kid', pressed: true }).count(), 1, 'the daughter is picked');
    if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/trip-send.png` });
    await sendSheet.getByRole('button', { name: 'שליחה', exact: true }).click();
    await dad.page.getByRole('status').filter({ hasText: 'נשלחה התראה לkid' }).waitFor();
    if (process.env.SCREENSHOT_DIR) await dad.page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/trip-sent.png` });
    await waitSynced(dad);
    await dad.page.waitForTimeout(1000);
    assert.equal(await dad.page.locator('.error-banner').count(), 0, 'the send request was accepted');
    ok('"שליחה לבן משפחה" picks the family member and asks for the notification');
    await openGroup(dad, 'טיסות פנים');
    await dad.page.locator('.trip-doc', { hasText: 'כרטיס עלייה' }).click();
    const passSheet = dad.page.getByRole('dialog', { name: 'כרטיס עלייה' });
    await passSheet.getByRole('button', { name: /שליחת הקובץ/ }).click();
    await dad.page.waitForFunction(() => window.__shared?.file);
    const sharedFile = await dad.page.evaluate(() => window.__shared.file);
    assert.equal(sharedFile.type, 'application/pdf');
    assert.ok(sharedFile.name.endsWith('.pdf') && sharedFile.size > 0, 'the PDF itself goes to the share sheet');
    await passSheet.getByRole('button', { name: 'סגירה' }).click();
    await backToTrip(dad);
    // The daughter taps the link: the app opens on that trip's flights.
    await kid.page.goto(sharedLink.url);
    await kid.page.locator('.cat-head', { hasText: 'טיסות' }).waitFor({ timeout: 20000 });
    await kid.page.locator('.cat-tile', { hasText: 'טיסות פנים' }).waitFor();
    assert.equal(new URL(kid.page.url()).search, '', 'the address is cleaned after opening');
    await shot(kid, 'shared-flights-link');
    await backToTrip(kid);
    await kid.page.getByRole('button', { name: '→ כל הטיולים' }).click();
    await home(kid);
    ok('the file goes out as is, and the link opens the flights on the other phone');

    // In the family chat the link is tappable and opens in place, without leaving the app.
    await dad.page.getByRole('navigation').getByRole('button', { name: 'צ׳אט' }).click();
    await dad.page.getByLabel('כתיבת הודעה').fill(`הכרטיסים כאן: ${sharedLink.url}`);
    await dad.page.getByLabel('כתיבת הודעה').press('Enter');
    await kid.page.getByRole('navigation').getByRole('button', { name: 'צ׳אט' }).click();
    const chatLink = kid.page.locator('.comment a.msg-link.app-link', { hasText: 'פתיחה באפליקציה' });
    await chatLink.waitFor({ timeout: 15000 });
    assert.match(await chatLink.getAttribute('href'), /\?open=trip&trip=/);
    assert.equal(await chatLink.getAttribute('target'), null, 'an app link opens in place, not in a new tab');
    await shot(kid, 'chat-link');
    const pagesBefore = kid.page.context().pages().length;
    await chatLink.click();
    await kid.page.locator('.cat-head', { hasText: 'טיסות' }).waitFor({ timeout: 10000 });
    assert.equal(kid.page.context().pages().length, pagesBefore, 'no new tab');
    await backToTrip(kid);
    await kid.page.getByRole('button', { name: '→ כל הטיולים' }).click();
    await home(kid);
    await home(dad);
    await tile(dad).click();
    await dad.page.locator('.trip-row', { hasText: 'יוון' }).click();
    await dad.page.locator('.trip-card').waitFor();
    ok('in the chat the link opens the flights inside the app');

    step('Suitcase lists: each starts from the ready list, and all show together');
    await dad.page.locator('.cat-tile', { hasText: 'במזוודה' }).click();
    const newPack = async (name) => {
      await dad.page.getByRole('button', { name: '+ רשימה חדשה' }).click();
      await dad.page.getByLabel('שם הרשימה').fill(name);
      await dad.page.getByRole('button', { name: 'יצירת הרשימה' }).click();
      await dad.page.locator('.entry', { hasText: 'דרכון' }).waitFor();
    };
    await newPack('המזוודה של גיא');
    assert.ok((await dad.page.locator('.entry').count()) >= 20, 'the ready list is there');
    await dad.page.locator('.entry', { hasText: 'דרכון' }).getByRole('button').first().click();
    await dad.page.getByLabel('הוספת שורות').fill('משקפי שמש');
    await dad.page.getByRole('button', { name: 'הוספה לרשימה' }).click();
    await dad.page.locator('.entry', { hasText: 'משקפי שמש' }).waitFor();
    await dad.page.getByRole('button', { name: 'עריכת בגד ים' }).click();
    await dad.page.getByRole('button', { name: 'מחיקה', exact: true }).click();
    await dad.page.locator('.entry', { hasText: 'בגד ים' }).waitFor({ state: 'detached' });
    await shot(dad, 'pack-list');
    // The last section is not hidden under the add row at the bottom.
    await dad.page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await dad.page.waitForTimeout(300);
    const last = await dad.page.locator('.entry', { hasText: 'פלסטרים' }).boundingBox();
    const bar = await dad.page.locator('.list-add').boundingBox();
    assert.ok(last && bar && last.y + last.height <= bar.y + 1, `the last line shows above the add row (${last?.y}+${last?.height} vs ${bar?.y})`);
    await shot(dad, 'pack-list-bottom');
    await dad.page.getByRole('button', { name: '→ במזוודה' }).click();
    await newPack('המזוודה של רומי');
    await dad.page.getByRole('button', { name: '→ במזוודה' }).click();
    await dad.page.locator('.trip-doc', { hasText: 'המזוודה של גיא' }).getByText('1 מתוך').waitFor();
    await shot(dad, 'pack-menu');
    // Each list has its own color, and anyone can change it.
    const colorOf = (name) => dad.page.locator('.trip-doc', { hasText: name }).locator('.pack-thumb').evaluate((e) => getComputedStyle(e).borderTopColor);
    assert.notEqual(await colorOf('המזוודה של גיא'), await colorOf('המזוודה של רומי'), 'two lists, two colors');
    await dad.page.locator('.trip-doc', { hasText: 'המזוודה של רומי' }).click();
    await dad.page.locator('.list-hero').getByRole('button', { name: 'אפשרויות' }).click();
    await dad.page.getByRole('button', { name: 'צבע המזוודה' }).click();
    await shot(dad, 'pack-color');
    await dad.page.getByRole('dialog', { name: 'צבע המזוודה' }).getByRole('button', { name: 'סגול' }).click();
    await dad.page.getByRole('button', { name: '→ במזוודה' }).click();
    // The new color lands a moment after the tap (on a slow machine, after the list shows).
    for (let i = 0; i < 50 && (await colorOf('המזוודה של רומי')) !== 'rgb(142, 36, 170)'; i++) await dad.page.waitForTimeout(100);
    assert.equal(await colorOf('המזוודה של רומי'), 'rgb(142, 36, 170)', 'Romi\'s suitcase is now purple');
    const romiPic = await dad.page.locator('.trip-doc', { hasText: 'המזוודה של רומי' }).locator('.pack-thumb svg').evaluate((el) => getComputedStyle(el).color);
    assert.equal(romiPic, 'rgb(142, 36, 170)', 'the suitcase itself is drawn in purple');
    await shot(dad, 'pack-menu-colors');
    await dad.page.getByRole('button', { name: 'כל המזוודות ברשימה אחת' }).click();
    const guy = dad.page.getByRole('region', { name: 'המזוודה של גיא' });
    await guy.locator('.entry', { hasText: 'משקפי שמש' }).waitFor();
    assert.equal(await guy.locator('.entry', { hasText: 'בגד ים' }).count(), 0, 'removed only from Guy\'s list');
    await dad.page.getByRole('region', { name: 'המזוודה של רומי' }).locator('.entry', { hasText: 'בגד ים' }).waitFor();
    assert.equal(await guy.locator('.entry.checked', { hasText: 'דרכון' }).count(), 1, 'the passport shows as packed');
    await shot(dad, 'pack-all');
    await backToTrip(dad);
    await dad.page.locator('.cat-tile', { hasText: 'במזוודה' }).locator('.cat-count', { hasText: '2' }).waitFor();
    ok('two lists from the ready list, edited apart, shown together under their names');
    await dad.page.getByRole('navigation').getByRole('button', { name: 'פתקים' }).click();
    await openSection(dad.page, 'רשימות');
    await dad.page.waitForTimeout(500);
    assert.equal(await dad.page.getByText('המזוודה של גיא').count(), 0, 'suitcase lists stay inside the trip, not among the notes');
    await home(dad);
    await tile(dad).click();
    await dad.page.locator('.trip-row', { hasText: 'יוון' }).click();
    ok('they do not show among the family notes and lists');

    step('The daughter gets the documents, then opens them with no connection');
    await tile(kid).click();
    await kid.page.locator('.trip-row', { hasText: 'יוון' }).click();
    await kid.page.locator('.trip-offline.ready').waitFor({ timeout: 30000 });
    await openCat(kid, 'מסלול');
    await kid.page.getByRole('link', { name: /מסלול יומי/ }).waitFor({ timeout: 15000 });
    await backToTrip(kid);
    await kid.page.locator('.cat-tile', { hasText: 'במזוודה' }).click();
    await kid.page.locator('.trip-doc', { hasText: 'המזוודה של רומי' }).waitFor({ timeout: 15000 });
    await kid.page.locator('.trip-back').click();
    ok('saved on her phone too, and she has the itinerary link');
    await kid.page.waitForFunction(() => navigator.serviceWorker?.controller != null, null, { timeout: 15000 }).catch(async () => {
      await kid.page.reload();
      await kid.page.waitForFunction(() => navigator.serviceWorker?.controller != null);
    });
    await kid.context.setOffline(true);
    await kid.page.reload();
    await home(kid);
    await tile(kid).click();
    await kid.page.locator('.trip-row', { hasText: 'יוון' }).click();
    await openCat(kid, 'טיסות');
    await openGroup(kid, 'טיסות פנים');
    await kid.page.locator('.trip-doc', { hasText: 'כרטיס עלייה' }).click();
    await kid.page.locator('.doc-page img').waitFor({ timeout: 15000 });
    await shot(kid, 'offline-doc');
    ok('offline after a restart: the boarding pass page shows');
    const [pdfDl] = await Promise.all([kid.page.waitForEvent('download', { timeout: 10000 }), kid.page.getByRole('button', { name: 'פתיחת הקובץ המקורי' }).click()]);
    assert.equal(pdfDl.suggestedFilename(), 'boarding-pass.pdf');
    await kid.page.getByRole('dialog', { name: 'כרטיס עלייה' }).getByLabel('סגירה').click();
    await backToTrip(kid);
    await openCat(kid, 'אחר');
    await kid.page.locator('.trip-doc', { hasText: 'תקציב' }).click();
    const [xlsDl] = await Promise.all([kid.page.waitForEvent('download', { timeout: 10000 }), kid.page.getByRole('button', { name: 'פתיחת הקובץ המקורי' }).click()]);
    assert.equal(xlsDl.suggestedFilename(), 'budget.xlsx');
    await kid.page.getByRole('dialog', { name: 'תקציב' }).getByLabel('סגירה').click();
    await backToTrip(kid);
    await kid.page.getByRole('button', { name: '→ כל הטיולים' }).click();
    await home(kid);
    await kid.context.setOffline(false);
    ok('offline: both originals (PDF and Excel) open from the phone');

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
    // She also packs her passport, offline, in her suitcase list.
    await kid.page.locator('.cat-tile', { hasText: 'במזוודה' }).click();
    await kid.page.locator('.trip-doc', { hasText: 'המזוודה של רומי' }).click();
    await kid.page.locator('.entry', { hasText: 'דרכון' }).getByRole('button').first().click();
    await kid.page.locator('.entry.checked', { hasText: 'דרכון' }).waitFor();
    await kid.page.getByRole('button', { name: '→ במזוודה' }).click();
    await kid.page.locator('.trip-doc', { hasText: 'המזוודה של רומי' }).getByText('1 מתוך').waitFor();
    ok('offline edit shows at once on her phone (destination and packing)');
    await kid.page.reload();
    await kid.page.getByRole('navigation').getByRole('button', { name: 'בית' }).waitFor({ timeout: 15000 });
    await home(kid);
    await tile(kid).click();
    await kid.page.locator('.trip-row', { hasText: 'כרתים' }).waitFor({ timeout: 15000 });
    ok('offline: the trip and the edit survive an app restart');
    await dad.page.waitForTimeout(1500);
    assert.equal(await dad.page.locator('.trip-card, .trip-row', { hasText: 'כרתים' }).count(), 0, 'Dad does not see it while she is offline');
    await kid.context.setOffline(false);
    await dad.page.locator('.trip-card, .trip-row', { hasText: 'כרתים' }).first().waitFor({ timeout: 20000 });
    await dad.page.locator('.trip-card', { hasText: 'כרתים' }).waitFor();
    await dad.page.locator('.cat-tile', { hasText: 'במזוודה' }).click();
    await dad.page.locator('.trip-doc', { hasText: 'המזוודה של רומי' }).getByText('1 מתוך').waitFor({ timeout: 20000 });
    await dad.page.locator('.trip-back').click();
    ok('after reconnecting, Dad sees the new destination and what she packed');

    step('Tasks are still in the calendar');
    await planner(dad.page, 'tasks');
    const tasks = dad.page.getByRole('dialog', { name: /משימות/ });
    await tasks.getByText('אין משימות פתוחות').waitFor({ timeout: 5000 });
    await shot(dad, 'calendar-tasks');
    await tasks.getByRole('button', { name: /סגירה/ }).first().click();
    ok('the tasks open from the calendar');

    step('The trip shows in the calendar on its days, and opens from there');
    await planner(kid.page);
    await kid.page.getByRole('button', { name: 'תצוגת רשימה' }).click();
    const tripDay = kid.page.locator('.trip-day-row', { hasText: 'כרתים' });
    await tripDay.waitFor({ timeout: 15000 });
    assert.match(await tripDay.textContent(), /יציאה/);
    await shot(kid, 'calendar-trip-list');
    await kid.page.getByRole('button', { name: 'לוח חודשי' }).click();
    const leave = iso(12);
    const [ly, lm] = leave.split('-').map(Number);
    const now = new Date();
    if (ly * 12 + lm !== now.getFullYear() * 12 + now.getMonth() + 1) await kid.page.getByRole('button', { name: 'החודש הבא' }).click();
    await kid.page.locator(`.month-grid .day`).filter({ has: kid.page.locator('.num', { hasText: new RegExp(`^${Number(leave.slice(8))}$`) }) }).click();
    await kid.page.locator('.trip-day-row', { hasText: 'כרתים' }).waitFor();
    await shot(kid, 'calendar-trip-month');
    await kid.page.locator('.trip-day-row', { hasText: 'כרתים' }).click();
    await kid.page.locator('.trip-card', { hasText: 'כרתים' }).waitFor();
    ok('the trip is in the calendar, and tapping it opens the trip');

    step('Dad deletes the trip');
    await home(dad);
    await tile(dad).click();
    await dad.page.locator('.trip-row', { hasText: 'כרתים' }).click();
    await dad.page.getByRole('button', { name: 'מחיקת הטיול' }).click();
    await dad.page.getByRole('alertdialog').getByRole('button', { name: /מחיקה|למחוק|כן/ }).first().click();
    await dad.page.locator('.trip-row').waitFor({ state: 'detached' });
    await home(kid);
    await kid.page.locator('.tile', { hasText: 'אין טיולים קרובים' }).waitFor({ timeout: 15000 });
    const left = await dad.page.evaluate(async () => (await (await caches.open('trip-files-v1')).keys()).length);
    assert.equal(left, 0, 'no copies left on the phone');
    await planner(kid.page);
    await kid.page.getByRole('button', { name: 'תצוגת רשימה' }).click();
    await kid.page.locator('.trip-day-row').waitFor({ state: 'detached', timeout: 15000 });
    ok('deleted on both phones, documents and copies too');
    console.log('\nALL TRIP CHECKS PASSED');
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

async function openCat(who, name) {
  await who.page.locator('.cat-tile', { hasText: name }).click();
  await who.page.locator('.cat-head', { hasText: name }).waitFor();
}

async function openGroup(who, name) {
  await who.page.locator('.cat-tile', { hasText: name }).click();
  await who.page.locator('.cat-head', { hasText: name }).waitFor();
}

async function backToTrip(who) {
  for (let i = 0; i < 3 && !(await who.page.locator('.trip-card').isVisible()); i++) {
    await who.page.locator('.trip-back').click();
    await who.page.waitForTimeout(150);
  }
  await who.page.locator('.trip-card').waitFor();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
