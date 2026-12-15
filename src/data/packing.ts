import { collection, doc, getDocs, query, serverTimestamp, setDoc, where, writeBatch } from 'firebase/firestore';
import { auth, db } from '../firebase';
import { reportWriteError } from './items';
import type { FamilyList, ListEntry } from './lists';

/** The ready list every new suitcase list starts from; each list is then edited on its own. */
export const PACKING_TEMPLATE: { category: string; items: string[] }[] = [
  { category: 'מסמכים', items: ['דרכון', 'ביטוח נסיעות', 'כרטיס אשראי', 'רישיון נהיגה'] },
  { category: 'ביגוד', items: ['חולצות', 'מכנסיים', 'תחתונים', 'גרביים', "פיג'מה", 'נעליים', 'בגד ים', 'מעיל'] },
  { category: 'רחצה', items: ['מברשת שיניים', 'משחת שיניים', 'שמפו', 'דאודורנט', 'קרם הגנה'] },
  { category: 'אלקטרוניקה', items: ['מטען לטלפון', 'מתאם לשקע', 'אוזניות', 'סוללה ניידת'] },
  { category: 'בריאות', items: ['תרופות קבועות', 'משככי כאבים', 'פלסטרים'] },
];

export const PACKING_ICON = 'i:luggage';

/** The suitcase colors: each new list takes one not yet used in its trip; anyone can change it. */
export const PACK_COLORS = [
  { name: 'כחול', value: '#1e88e5' },
  { name: 'ורוד', value: '#d81b60' },
  { name: 'ירוק', value: '#43a047' },
  { name: 'כתום', value: '#fb8c00' },
  { name: 'סגול', value: '#8e24aa' },
  { name: 'טורקיז', value: '#00897b' },
  { name: 'אדום', value: '#e53935' },
  { name: 'צהוב', value: '#f9a825' },
  { name: 'שחור', value: '#333333' },
] as const;
const isPackColor = (c: string | undefined) => PACK_COLORS.some((p) => p.value === c);

/** Each list's color: its own if chosen, else (lists from before colors) the first one still free, in name order. */
export function packColors(lists: Pick<FamilyList, 'id' | 'title' | 'color'>[]) {
  const out = new Map<string, string>();
  const used = new Set<string>();
  for (const l of lists) if (isPackColor(l.color)) (out.set(l.id, l.color!), used.add(l.color!));
  const rest = lists.filter((l) => !out.has(l.id)).sort((a, b) => a.title.localeCompare(b.title, 'he', { numeric: true }) || a.id.localeCompare(b.id));
  rest.forEach((l, i) => {
    const free = PACK_COLORS.find((p) => !used.has(p.value))?.value ?? PACK_COLORS[(lists.length + i) % PACK_COLORS.length].value;
    out.set(l.id, free);
    used.add(free);
  });
  return out;
}

/** The color a new list gets: the first one no list in the trip has. */
export function nextPackColor(lists: Pick<FamilyList, 'id' | 'title' | 'color'>[]) {
  const used = new Set(packColors(lists).values());
  return PACK_COLORS.find((p) => !used.has(p.value))?.value ?? PACK_COLORS[lists.length % PACK_COLORS.length].value;
}

const listsCol = (fid: string) => collection(db, 'families', fid, 'lists');
const entriesCol = (fid: string) => collection(db, 'families', fid, 'listEntries');
const stamp = () => ({ updatedAt: serverTimestamp(), updatedBy: auth.currentUser!.uid });

/** A trip's suitcase list ("המזוודה של גיא"), a checklist filled from the ready list. Works offline. */
export function createPackingList(fid: string, tripId: string, title: string, color: string = PACK_COLORS[0].value) {
  const ref = doc(listsCol(fid));
  setDoc(ref, {
    title: title.trim().slice(0, 60),
    emoji: PACKING_ICON,
    tripId,
    color,
    categories: PACKING_TEMPLATE.map((c) => c.category),
    createdBy: auth.currentUser!.uid,
    createdAt: serverTimestamp(),
    ...stamp(),
  }).catch(reportWriteError);
  // The lines go after the list itself (the rules check that their list exists).
  const b = writeBatch(db);
  let order = 0;
  for (const c of PACKING_TEMPLATE)
    for (const text of c.items) b.set(doc(entriesCol(fid)), { listId: ref.id, text, done: false, order: ++order, category: c.category, ...stamp() });
  b.commit().catch(reportWriteError);
  return ref.id;
}

/** "3 מתוך 25 נארזו". */
export function packedLabel(rows: Pick<ListEntry, 'done'>[]) {
  const done = rows.filter((r) => r.done).length;
  if (rows.length === 0) return 'ריקה';
  return done === rows.length ? `הכול ארוז ✓ (${rows.length})` : `${done} מתוך ${rows.length} נארזו`;
}

/** A list's lines in reading order: by its categories (those without one first), then as added. */
export function inListOrder(list: Pick<FamilyList, 'categories'>, rows: ListEntry[]) {
  const cats = list.categories ?? [];
  const rank = (e: ListEntry) => (e.category && cats.includes(e.category) ? cats.indexOf(e.category) + 1 : 0);
  return [...rows].sort((a, b) => rank(a) - rank(b) || a.order - b.order);
}

/** All of a trip's suitcase lists and their lines, when the trip itself goes. */
export async function deleteTripLists(fid: string, tripId: string) {
  const lists = await getDocs(query(listsCol(fid), where('tripId', '==', tripId)));
  for (const l of lists.docs) {
    const rows = await getDocs(query(entriesCol(fid), where('listId', '==', l.id)));
    const b = writeBatch(db);
    rows.docs.forEach((r) => b.delete(r.ref));
    b.delete(l.ref);
    await b.commit().catch(reportWriteError);
  }
}
