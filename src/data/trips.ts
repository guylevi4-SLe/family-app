import { collection, deleteDoc, doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { auth, db } from '../firebase';
import { reportWriteError } from './items';
import { isoDate, type FamilyEvent } from './events';
import { daysUntil } from './birthdays';

/** A family trip abroad: where, and from when to when (its documents come later). */
export interface Trip {
  id: string;
  title: string;
  destination: string;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD, never before startDate
  pending: boolean;
}

export type TripFields = Pick<Trip, 'title' | 'destination' | 'startDate' | 'endDate'>;

const col = (fid: string) => collection(db, 'families', fid, 'trips');
const clean = (f: TripFields) => ({
  title: f.title.trim().slice(0, 60),
  destination: f.destination.trim().slice(0, 60),
  startDate: f.startDate,
  endDate: f.endDate,
  updatedAt: serverTimestamp(),
  updatedBy: auth.currentUser!.uid,
});

export function addTrip(fid: string, f: TripFields) {
  // The id is known at once, so the new trip can open even offline (the write waits in the local queue).
  const ref = doc(col(fid));
  setDoc(ref, { ...clean(f), createdBy: auth.currentUser!.uid, createdAt: serverTimestamp() }).catch(reportWriteError);
  return ref.id;
}
export function updateTrip(fid: string, id: string, f: TripFields) {
  updateDoc(doc(col(fid), id), clean(f)).catch(reportWriteError);
}
export function deleteTrip(fid: string, id: string) {
  deleteDoc(doc(col(fid), id)).catch(reportWriteError);
}

export const validTrip = (f: TripFields) =>
  f.title.trim().length > 0 && /^\d{4}-\d{2}-\d{2}$/.test(f.startDate) && /^\d{4}-\d{2}-\d{2}$/.test(f.endDate) && f.endDate >= f.startDate;

/** Trips still ahead or under way (soonest first), and those already over (latest first). */
export function splitTrips(trips: Trip[], today = isoDate(new Date())) {
  const ahead = trips.filter((t) => t.endDate >= today).sort((a, b) => a.startDate.localeCompare(b.startDate) || a.title.localeCompare(b.title, 'he'));
  const past = trips.filter((t) => t.endDate < today).sort((a, b) => b.startDate.localeCompare(a.startDate));
  return { ahead, past };
}

/** "בעוד 12 ימים", "מחר", "היום יוצאים", "בטיול · יום 3 מתוך 7", or "הסתיים". */
export function tripWhen(t: Pick<Trip, 'startDate' | 'endDate'>, today = isoDate(new Date())) {
  const n = daysUntil(t.startDate, today);
  if (n > 1) return `בעוד ${n} ימים`;
  if (n === 1) return 'מחר';
  if (n === 0) return 'היום יוצאים';
  if (t.endDate < today) return 'הסתיים';
  const total = daysUntil(t.endDate, t.startDate) + 1;
  return `בטיול · יום ${1 - n} מתוך ${total}`;
}

/** "3.1–10.1.2027": the trip's dates, short, kept left to right inside Hebrew text. */
export function tripDates(t: Pick<Trip, 'startDate' | 'endDate'>) {
  return `\u2066${datesText(t)}\u2069`;
}

function datesText(t: Pick<Trip, 'startDate' | 'endDate'>) {
  const [y1, m1, d1] = t.startDate.split('-').map(Number);
  const [y2, m2, d2] = t.endDate.split('-').map(Number);
  if (t.startDate === t.endDate) return `${d1}.${m1}.${y1}`;
  return y1 === y2 ? `${d1}.${m1}–${d2}.${m2}.${y2}` : `${d1}.${m1}.${y1}–${d2}.${m2}.${y2}`;
}

/** True when the trip takes place on the given day (YYYY-MM-DD). */
export const tripOnDay = (t: Pick<Trip, 'startDate' | 'endDate'>, day: string) => t.startDate <= day && day <= t.endDate;

/** The trips shown in the calendar's upcoming list, under the day they start (today once they started). */
export function upcomingTrips<T extends Pick<Trip, 'startDate' | 'endDate'>>(trips: T[], today: string, until: string) {
  return trips.filter((t) => t.endDate >= today && t.startDate <= until).map((trip) => ({ trip, day: trip.startDate < today ? today : trip.startDate }));
}

/** The trip as an all-day calendar event, for "add to my calendar" (a one-time copy). */
export function tripAsEvent(t: Trip): FamilyEvent {
  return { id: `trip-${t.id}`, title: t.title, date: t.startDate, endDate: t.endDate, time: '', endTime: '', location: t.destination, people: [], deleted: false, pending: false };
}

/** A link that opens the app on one category of a trip (e.g. all its flights). Only family members can see it. */
export const tripCategoryLink = (origin: string, tripId: string, category: string) =>
  `${origin}/?open=trip&trip=${encodeURIComponent(tripId)}&cat=${encodeURIComponent(category)}`;

/** The trip and category a link names, or null. */
export function readTripLink(href: string): { trip: string; cat: string | null } | null {
  let q: URLSearchParams;
  try {
    q = new URL(href).searchParams;
  } catch {
    return null;
  }
  const trip = q.get('trip');
  if (q.get('open') !== 'trip' || !trip || !/^[\w-]{1,64}$/.test(trip)) return null;
  const cat = q.get('cat');
  return { trip, cat: cat && /^[a-z]{1,20}$/.test(cat) ? cat : null };
}

/**
 * "שליחה לבן משפחה": asks the notification function to tell these family members about a
 * trip category; tapping the notification opens the app on it. Offline, it waits for the line.
 */
export function sendTripCategory(fid: string, tripId: string, category: string, to: string[]) {
  const u = auth.currentUser!;
  setDoc(doc(collection(db, 'families', fid, 'sends')), {
    tripId,
    category,
    to: to.slice(0, 20),
    authorUid: u.uid,
    authorName: (u.displayName || u.email || '').split(' ')[0].slice(0, 80),
    createdAt: serverTimestamp(),
  }).catch(reportWriteError);
}
