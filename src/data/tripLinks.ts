import { addDoc, collection, deleteDoc, doc, getDocs, query, serverTimestamp, updateDoc, where, type Timestamp } from 'firebase/firestore';
import { auth, db } from '../firebase';
import { reportWriteError } from './items';
import { cleanGroup, type TripCategory } from './tripDocs';

/** A link kept with a trip, e.g. the family's live Google Sheets itinerary. It opens the real thing, always current. */
export interface TripLink {
  id: string;
  tripId: string;
  category: TripCategory;
  group?: string;
  title: string;
  url: string;
  createdBy: string;
  createdAt?: Timestamp | null;
  pending: boolean;
}

export type TripLinkFields = Pick<TripLink, 'category' | 'title' | 'url'> & { group?: string };

const col = (fid: string) => collection(db, 'families', fid, 'tripLinks');

/** A web address as typed or pasted: "https://…" kept, "www.…" gets https; anything else is not a link. */
export function cleanUrl(raw: string): string | null {
  const t = raw.trim();
  const withScheme = /^https:\/\//i.test(t) ? t : /^http:\/\//i.test(t) ? null : /^[\w-]+(\.[\w-]+)+([/?#].*)?$/.test(t) ? `https://${t}` : null;
  if (!withScheme || withScheme.length > 1000) return null;
  try {
    const u = new URL(withScheme);
    return u.protocol === 'https:' && u.hostname.includes('.') ? u.href : null;
  } catch {
    return null;
  }
}

/** What the link is, for its row: "גוגל שיטס", "גוגל דרייב"… or the site's name. */
export function linkKind(url: string) {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return 'קישור';
  }
  const host = u.hostname.replace(/^www\./, '');
  if (host === 'docs.google.com') {
    if (u.pathname.startsWith('/spreadsheets')) return 'גוגל שיטס';
    if (u.pathname.startsWith('/document')) return 'גוגל דוקס';
    if (u.pathname.startsWith('/presentation')) return 'גוגל מצגות';
    return 'גוגל';
  }
  if (host === 'drive.google.com') return 'גוגל דרייב';
  if (host === 'photos.app.goo.gl' || host === 'photos.google.com') return 'גוגל תמונות';
  if (host === 'maps.google.com' || host === 'maps.app.goo.gl' || (host.endsWith('google.com') && u.pathname.startsWith('/maps'))) return 'גוגל מפות';
  return host;
}

/** A starting title from the address. */
export function titleFromUrl(url: string) {
  const kind = linkKind(url);
  return kind === 'גוגל שיטס' ? 'מסלול הטיול' : kind === 'גוגל תמונות' ? 'אלבום הטיול' : kind;
}

const clean = (f: TripLinkFields) => ({ category: f.category, group: cleanGroup(f.group), title: f.title.trim().slice(0, 60) || titleFromUrl(f.url), url: f.url });

export function addTripLink(fid: string, tripId: string, f: TripLinkFields) {
  addDoc(col(fid), { tripId, ...clean(f), createdBy: auth.currentUser!.uid, createdAt: serverTimestamp() }).catch(reportWriteError);
}
export function updateTripLink(fid: string, id: string, f: TripLinkFields) {
  updateDoc(doc(col(fid), id), clean(f)).catch(reportWriteError);
}
export function deleteTripLink(fid: string, id: string) {
  deleteDoc(doc(col(fid), id)).catch(reportWriteError);
}
/** All of a trip's links, when the trip itself goes. */
export async function deleteTripLinks(fid: string, tripId: string) {
  const snap = await getDocs(query(col(fid), where('tripId', '==', tripId)));
  await Promise.all(snap.docs.map((s) => deleteDoc(s.ref).catch(reportWriteError)));
}
