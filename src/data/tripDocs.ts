import { collection, deleteDoc, doc, getDocs, query, serverTimestamp, setDoc, updateDoc, where, type Timestamp } from 'firebase/firestore';
import { deleteObject, getBlob, getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { auth, db, storage } from '../firebase';
import { reportWriteError } from './items';
import { loadImage, renderPdf } from './schedules';

export const TRIP_CATEGORIES = [
  { id: 'flights', label: 'טיסות', icon: '✈️' },
  { id: 'stay', label: 'לינה', icon: '🏨' },
  { id: 'transport', label: 'רכב ותחבורה', icon: '🚗' },
  { id: 'attractions', label: 'אטרקציות וכרטיסים', icon: '🎟️' },
  { id: 'insurance', label: 'ביטוח', icon: '🛡️' },
  { id: 'itinerary', label: 'מסלול', icon: '🗺️' },
  { id: 'photos', label: 'תמונות', icon: '🖼️' }, // links to Google Photos albums only, no uploads
  { id: 'other', label: 'אחר', icon: '📎' },
] as const;
export type TripCategory = (typeof TRIP_CATEGORIES)[number]['id'];
export const categoryLabel = (c: string) => TRIP_CATEGORIES.find((x) => x.id === c)?.label ?? 'אחר';

/** A document of a trip: the original file lives in file storage, its details (and quick-look pages) here. */
export interface TripDoc {
  id: string;
  tripId: string;
  category: TripCategory;
  /** An optional group inside the category, e.g. "טיסות פנים". */
  group?: string;
  title: string;
  fileName: string;
  /** Where the original file sits in file storage. */
  path: string;
  contentType: string;
  size: number;
  /** How many quick-look pages (JPEG) were saved: PDF pages or the photo itself; 0 for Excel, Word… */
  pages: number;
  createdBy: string;
  createdAt?: Timestamp | null;
  pending: boolean;
}

/** One quick-look page of a document, a JPEG that opens without a connection. */
export interface TripPage {
  id: string;
  tripId: string;
  docId: string;
  n: number;
  image: string;
}

export const MAX_FILE_MB = 20;
const MAX_PAGES = 10;
const MAX_CHARS = 900_000; // well inside Firestore's 1 MB document limit

/** The file types a trip document may be. Anything else is refused (also by the storage rules). */
export const ACCEPT = [
  'application/pdf',
  'image/*',
  '.xlsx', '.xls', '.docx', '.doc', '.csv', '.txt',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/msword',
].join(',');

const TYPES_BY_EXT: Record<string, string> = {
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  doc: 'application/msword',
  csv: 'text/csv',
  txt: 'text/plain',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  heic: 'image/heic',
  webp: 'image/webp',
};
const ALLOWED = /^(application\/pdf|image\/[a-z0-9.+-]+|application\/vnd\.openxmlformats-officedocument\.(spreadsheetml\.sheet|wordprocessingml\.document)|application\/vnd\.ms-excel|application\/msword|text\/csv|text\/plain)$/;

/** The file's type, from the browser or else from its extension; null when it isn't a kind we keep. */
export function fileType(file: Pick<File, 'name' | 'type'>): string | null {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  const t = file.type || TYPES_BY_EXT[ext] || '';
  return ALLOWED.test(t) ? t : null;
}

export const isPdf = (t: string) => t === 'application/pdf';
export const isImage = (t: string) => t.startsWith('image/');

/** "Excel", "PDF"…: a short word for the kind of file. */
export function kindLabel(contentType: string) {
  if (isPdf(contentType)) return 'PDF';
  if (isImage(contentType)) return 'תמונה';
  if (/spreadsheet|ms-excel|csv/.test(contentType)) return 'אקסל';
  if (/word/.test(contentType)) return 'וורד';
  return 'קובץ';
}

export function sizeLabel(bytes: number) {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} מ״ב` : `${Math.max(1, Math.round(bytes / 1024))} ק״ב`;
}

/** The name without its extension, as a starting title. */
export const titleFromName = (name: string) => name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 60);

/** File names in storage paths: keep letters (any language), digits, dot, dash; the rest becomes "_". */
export const safeName = (name: string) => name.normalize('NFC').replace(/[^\p{L}\p{N}.-]+/gu, '_').slice(-100) || 'file';

/** A group's name as typed: trimmed, single spaces, up to 40 characters; '' means no group. */
export const cleanGroup = (g: string | undefined) => (g ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);

/** A category's items by group: those without a group first (named ''), then the groups by name. */
export function byGroup<T extends { group?: string; title: string }>(items: T[]): { group: string; items: T[] }[] {
  const m = new Map<string, T[]>();
  for (const it of items) {
    const g = cleanGroup(it.group);
    m.set(g, [...(m.get(g) ?? []), it]);
  }
  return [...m.entries()]
    .sort(([a], [b]) => (a === '' ? -1 : b === '' ? 1 : a.localeCompare(b, 'he', { numeric: true })))
    .map(([group, list]) => ({ group, items: list.sort((x, y) => x.title.localeCompare(y.title, 'he', { numeric: true })) }));
}

/** The group names already used in a category, to pick from. */
export const groupsIn = (items: { category: string; group?: string }[], category: string) =>
  [...new Set(items.filter((i) => i.category === category).map((i) => cleanGroup(i.group)).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'he', { numeric: true }));

const docsCol = (fid: string) => collection(db, 'families', fid, 'tripDocs');
const pagesCol = (fid: string) => collection(db, 'families', fid, 'tripPages');
export const tripPagesQuery = (fid: string, tripId: string) => query(pagesCol(fid), where('tripId', '==', tripId));

/** Quick-look pages: a PDF's first pages, or the photo itself, each a JPEG small enough for the database. */
async function quickLook(file: File, contentType: string): Promise<string[]> {
  const canvases = isPdf(contentType) ? await renderPdf(file, MAX_PAGES) : isImage(contentType) ? [await loadImage(file)] : [];
  return canvases.map(toJpeg).filter((x): x is string => x !== null);
}

function toJpeg(src: HTMLCanvasElement): string | null {
  for (const [maxW, quality] of [[1600, 0.85], [1400, 0.78], [1200, 0.72], [1000, 0.65], [800, 0.6]] as const) {
    const scale = Math.min(1, maxW / src.width);
    const c = document.createElement('canvas');
    c.width = Math.round(src.width * scale);
    c.height = Math.round(src.height * scale);
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(src, 0, 0, c.width, c.height);
    const data = c.toDataURL('image/jpeg', quality);
    if (data.length <= MAX_CHARS) return data;
  }
  return null;
}

/**
 * Uploads the original file, then its details and quick-look pages. Needs a connection
 * (file storage has no offline queue); the file is also kept on this phone at once.
 */
export async function uploadTripDoc(fid: string, tripId: string, file: File, category: TripCategory, title: string, group = '') {
  const contentType = fileType(file);
  if (!contentType) throw new Error('type');
  if (file.size > MAX_FILE_MB * 1024 * 1024) throw new Error('size');
  const me = auth.currentUser!.uid;
  const docRef = doc(docsCol(fid));
  const path = `families/${fid}/trips/${tripId}/${docRef.id}/${safeName(file.name)}`;
  // PDFs and photos open in the browser; anything else downloads under its own name.
  const inline = isPdf(contentType) || isImage(contentType);
  await uploadBytes(ref(storage, path), file, {
    contentType,
    contentDisposition: `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.name)}`,
  });
  const pages = await quickLook(file, contentType).catch(() => [] as string[]);
  await setDoc(docRef, {
    tripId,
    category,
    ...(cleanGroup(group) ? { group: cleanGroup(group) } : {}),
    title: title.trim().slice(0, 60) || titleFromName(file.name) || 'מסמך',
    fileName: file.name.slice(0, 120),
    path,
    contentType,
    size: file.size,
    pages: pages.length,
    createdBy: me,
    createdAt: serverTimestamp(),
  });
  await Promise.all(pages.map((image, n) => setDoc(doc(pagesCol(fid), `${docRef.id}_${n}`), { tripId, docId: docRef.id, n, image })));
  await keepOnDevice(docRef.id, file, contentType).catch(() => {});
  return docRef.id;
}

export function updateTripDoc(fid: string, id: string, f: { title: string; category: TripCategory; group: string }) {
  return updateDoc(doc(docsCol(fid), id), { title: f.title.trim().slice(0, 60), category: f.category, group: cleanGroup(f.group) }).catch(reportWriteError);
}

/** Removes the document everywhere: its pages, its details, the original file and this phone's copy. */
export async function deleteTripDoc(fid: string, d: Pick<TripDoc, 'id' | 'path' | 'pages'>) {
  forgetOnDevice(d.id);
  await Promise.all(Array.from({ length: d.pages }, (_, n) => deleteDoc(doc(pagesCol(fid), `${d.id}_${n}`)).catch(reportWriteError)));
  await deleteDoc(doc(docsCol(fid), d.id)).catch(reportWriteError);
  // A file already gone (or never fully uploaded) is fine.
  await deleteObject(ref(storage, d.path)).catch(() => {});
}

/** All of a trip's documents, when the trip itself goes. */
export async function deleteTripDocs(fid: string, tripId: string) {
  const snap = await getDocs(query(docsCol(fid), where('tripId', '==', tripId)));
  await Promise.all(snap.docs.map((s) => deleteTripDoc(fid, { id: s.id, path: String(s.get('path')), pages: Number(s.get('pages') ?? 0) })));
}

/** A link that opens the original (online only); the same link for every member of the family. */
export const originalUrl = (path: string) => getDownloadURL(ref(storage, path));

// ---------- this phone's copies, for use without a connection ----------

const CACHE = 'trip-files-v1';
const cacheKey = (id: string) => `/__trip-files/${id}`;
const hasCaches = () => typeof caches !== 'undefined';

async function keepOnDevice(id: string, blob: Blob, contentType: string) {
  if (!hasCaches()) return;
  const c = await caches.open(CACHE);
  await c.put(cacheKey(id), new Response(blob, { headers: { 'Content-Type': contentType } }));
}

function forgetOnDevice(id: string) {
  if (hasCaches()) caches.open(CACHE).then((c) => c.delete(cacheKey(id))).catch(() => {});
}

/** Which of these documents already sit on this phone. */
export async function onDevice(ids: string[]): Promise<Set<string>> {
  if (!hasCaches()) return new Set();
  const c = await caches.open(CACHE);
  const found = await Promise.all(ids.map(async (id) => ((await c.match(cacheKey(id))) ? id : null)));
  return new Set(found.filter((x): x is string => x !== null));
}

/** Downloads the originals that aren't on this phone yet; returns how many are there now. */
export async function keepTripOnDevice(docs: Pick<TripDoc, 'id' | 'path' | 'contentType' | 'pending'>[]): Promise<number> {
  const have = await onDevice(docs.map((d) => d.id));
  for (const d of docs) {
    if (have.has(d.id) || d.pending) continue;
    try {
      await keepOnDevice(d.id, await getBlob(ref(storage, d.path)), d.contentType);
      have.add(d.id);
    } catch {
      /* offline, or the file is gone: try again next time */
    }
  }
  return have.size;
}

/** The original from this phone's copy (works without a connection), or null if it isn't here. */
export async function fileFromDevice(id: string): Promise<Blob | null> {
  if (!hasCaches()) return null;
  const res = await (await caches.open(CACHE)).match(cacheKey(id));
  return res ? res.blob() : null;
}

/** The original as a file to send on (WhatsApp, mail…): this phone's copy, else from storage. */
export async function fileToShare(d: Pick<TripDoc, 'id' | 'path' | 'contentType' | 'fileName'>): Promise<File | null> {
  let blob = await fileFromDevice(d.id);
  if (!blob) {
    try {
      blob = await getBlob(ref(storage, d.path));
    } catch {
      return null;
    }
  }
  return new File([blob], d.fileName, { type: d.contentType });
}
