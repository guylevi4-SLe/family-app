import { useEffect, useRef, useState } from 'react';
import { CloudOff, FileText, Plane } from 'lucide-react';
import { addTrip, deleteTrip, splitTrips, tripDates, tripWhen, updateTrip, validTrip, type Trip, type TripFields } from '../data/trips';
import {
  ACCEPT,
  MAX_FILE_MB,
  TRIP_CATEGORIES,
  categoryLabel,
  deleteTripDoc,
  deleteTripDocs,
  fileFromDevice,
  fileType,
  keepTripOnDevice,
  kindLabel,
  originalUrl,
  sizeLabel,
  titleFromName,
  updateTripDoc,
  uploadTripDoc,
  type TripCategory,
  type TripDoc,
  type TripPage as QuickPage,
} from '../data/tripDocs';
import { useOnline, useTripPages } from '../data/hooks';
import { useFamily } from './FamilyContext';
import { InlineIcon } from './ChatIcons';
import { confirmDelete } from './ConfirmSheet';
import { ZoomViewer } from './ZoomViewer';

/** The family's trips abroad: those ahead first, a trip opens on its own page. */
export function TripsView({ trips, docs, openId, setOpenId }: { trips: Trip[] | undefined; docs: TripDoc[] | undefined; openId: string | null; setOpenId: (id: string | null) => void }) {
  const [editing, setEditing] = useState<Trip | 'new' | null>(null);
  const [showPast, setShowPast] = useState(false);
  const open = openId ? trips?.find((t) => t.id === openId) : undefined;
  const { ahead, past } = splitTrips(trips ?? []);

  return (
    <main className="list-page trips-page">
      {open ? (
        <TripPage trip={open} docs={(docs ?? []).filter((d) => d.tripId === open.id)} onBack={() => setOpenId(null)} onEdit={() => setEditing(open)} />
      ) : (
        <>
          <button className="primary" onClick={() => setEditing('new')}>
            + טיול חדש
          </button>
          {trips !== undefined && trips.length === 0 && (
            <p className="empty">עוד אין טיולים. פותחים טיול עם יעד ותאריכים, ובהמשך מצרפים אליו את כרטיסי הטיסה, ההזמנות והמסלול.</p>
          )}
          <ul className="trip-list" aria-label="טיולים קרובים">
            {ahead.map((t) => (
              <TripRow key={t.id} trip={t} onOpen={() => setOpenId(t.id)} />
            ))}
          </ul>
          {past.length > 0 && (
            <>
              <button className="link muted past-toggle" aria-expanded={showPast} onClick={() => setShowPast(!showPast)}>
                {showPast ? 'הסתרת טיולים שעברו' : `טיולים שעברו (${past.length})`}
              </button>
              {showPast && (
                <ul className="trip-list past" aria-label="טיולים שעברו">
                  {past.map((t) => (
                    <TripRow key={t.id} trip={t} onOpen={() => setOpenId(t.id)} />
                  ))}
                </ul>
              )}
            </>
          )}
        </>
      )}
      {editing && (
        <TripForm
          trip={editing === 'new' ? null : editing}
          onDone={(id) => {
            setEditing(null);
            if (id) setOpenId(id);
          }}
        />
      )}
    </main>
  );
}

function TripRow({ trip, onOpen }: { trip: Trip; onOpen: () => void }) {
  const [, m, d] = trip.startDate.split('-').map(Number);
  const when = tripWhen(trip);
  return (
    <li>
      <button className={`trip-row${when.startsWith('בטיול') || when === 'היום יוצאים' ? ' now' : ''}`} onClick={onOpen}>
        <span className="bday-date">
          <strong>{d}</strong>
          <span>{MONTHS[m - 1]}</span>
        </span>
        <span className="bday-main">
          <strong>{trip.title}</strong>
          <span className="muted">
            {[trip.destination, tripDates(trip), when].filter(Boolean).join(' · ')}
          </span>
        </span>
        {trip.pending && <span className="pending-dot" aria-label="ממתין לסנכרון" />}
      </button>
    </li>
  );
}

function TripPage({ trip, docs, onBack, onEdit }: { trip: Trip; docs: TripDoc[]; onBack: () => void; onEdit: () => void }) {
  const { familyId } = useFamily();
  const online = useOnline();
  const pages = useTripPages(familyId, trip.id);
  const { have, total } = useKeepOnDevice(trip.id, docs);
  const [adding, setAdding] = useState(false);
  const [openDoc, setOpenDoc] = useState<string | null>(null);
  const shown = docs.find((d) => d.id === openDoc);
  // Links to the originals, fetched while online so a tap opens them at once (also in a new tab on a computer).
  const urls = useOriginalUrls(docs, online);

  return (
    <section className="trip-page" aria-label={trip.title}>
      <button className="link muted trip-back" onClick={onBack}>
        → כל הטיולים
      </button>
      <div className="card trip-card">
        <h2>
          <InlineIcon icon={Plane} size={20} />
          {trip.title}
        </h2>
        {trip.destination && <span>{trip.destination}</span>}
        <span className="muted">
          {tripDates(trip)} · {tripWhen(trip)}
        </span>
      </div>

      <button className="primary" onClick={() => setAdding(true)}>
        + הוספת מסמך
      </button>
      {total > 0 && (
        <p className={`muted trip-offline${have === total ? ' ready' : ''}`} role="status">
          {have === total ? '✓ כל המסמכים שמורים בטלפון הזה, וזמינים גם בלי קליטה' : online ? `שומר את המסמכים בטלפון לשימוש בלי קליטה… (${have}/${total})` : `${have} מתוך ${total} המסמכים שמורים בטלפון הזה`}
        </p>
      )}
      {docs.length === 0 && <p className="empty">עוד אין מסמכים. מצרפים כרטיסי טיסה, הזמנות, מסלול או כל קובץ אחר: PDF, אקסל, וורד או צילום.</p>}
      {TRIP_CATEGORIES.filter((c) => docs.some((d) => d.category === c.id)).map((c) => (
        <div key={c.id} className="trip-cat">
          <h3>{c.label}</h3>
          <ul className="trip-docs">
            {docs
              .filter((d) => d.category === c.id)
              .sort((x, y) => x.title.localeCompare(y.title, 'he'))
              .map((d) => (
                <li key={d.id}>
                  <button className="trip-doc" onClick={() => setOpenDoc(d.id)}>
                    <DocThumb doc={d} page={pages?.find((p) => p.docId === d.id && p.n === 0)} />
                    <span className="bday-main">
                      <strong>{d.title}</strong>
                      <span className="muted">
                        {kindLabel(d.contentType)} · {sizeLabel(d.size)}
                      </span>
                    </span>
                    {d.pending && <span className="pending-dot" aria-label="ממתין לסנכרון" />}
                  </button>
                </li>
              ))}
          </ul>
        </div>
      ))}

      <div className="sheet-actions">
        <button onClick={onEdit}>עריכת הטיול</button>
        <button
          className="danger"
          onClick={async () => {
            const more = docs.length ? ` יחד עם ${docs.length === 1 ? 'המסמך שלו' : `${docs.length} המסמכים שלו`}` : '';
            if (await confirmDelete(`למחוק את הטיול "${trip.title}"${more}?`)) {
              deleteTripDocs(familyId, trip.id).catch(() => {});
              deleteTrip(familyId, trip.id);
              onBack();
            }
          }}
        >
          מחיקת הטיול
        </button>
      </div>

      {adding && <AddDocSheet tripId={trip.id} online={online} onClose={() => setAdding(false)} />}
      {shown && <DocSheet doc={shown} pages={(pages ?? []).filter((p) => p.docId === shown.id).sort((a, b) => a.n - b.n)} url={urls.get(shown.id)} online={online} onClose={() => setOpenDoc(null)} />}
    </section>
  );
}

function DocThumb({ doc, page }: { doc: TripDoc; page?: QuickPage }) {
  return page ? (
    <img className="doc-thumb" src={page.image} alt="" />
  ) : (
    <span className="doc-thumb doc-kind" aria-hidden="true">
      <FileText size={22} />
      <span>{kindLabel(doc.contentType)}</span>
    </span>
  );
}

/** Keeps a trip's originals on this phone (and its quick-look pages in the local database), so they open offline. */
export function useKeepOnDevice(tripId: string, docs: TripDoc[]) {
  const { familyId } = useFamily();
  const online = useOnline();
  useTripPages(familyId, tripId);
  const [have, setHave] = useState(0);
  const key = docs.map((d) => `${d.id}${d.pending ? '*' : ''}`).join(',');
  useEffect(() => {
    let live = true;
    keepTripOnDevice(docs).then((n) => live && setHave(n));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, online]);
  return { have, total: docs.length };
}

/** Quietly keeps a trip that starts within a week (or is under way) ready for use offline. */
export function TripPrefetch({ trip, docs }: { trip: Trip; docs: TripDoc[] }) {
  useKeepOnDevice(trip.id, docs);
  return null;
}

function useOriginalUrls(docs: TripDoc[], online: boolean) {
  const [urls, setUrls] = useState<Map<string, string>>(new Map());
  const key = docs.filter((d) => !d.pending).map((d) => d.id).join(',');
  useEffect(() => {
    if (!online) return;
    let live = true;
    Promise.all(docs.filter((d) => !d.pending).map(async (d) => [d.id, await originalUrl(d.path).catch(() => '')] as const)).then(
      (pairs) => live && setUrls(new Map(pairs.filter(([, u]) => u))),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, online]);
  return urls;
}

function AddDocSheet({ tripId, online, onClose }: { tripId: string; online: boolean; onClose: () => void }) {
  const { familyId } = useFamily();
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<TripCategory>('flights');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const pick = (f: File | undefined) => {
    if (!f) return;
    setError('');
    if (!fileType(f)) return setError('אפשר לצרף PDF, אקסל, וורד, קובץ טקסט או תמונה.');
    if (f.size > MAX_FILE_MB * 1024 * 1024) return setError(`הקובץ גדול מ־${MAX_FILE_MB} מ״ב.`);
    setFile(f);
    if (!title) setTitle(titleFromName(f.name));
  };

  const upload = async () => {
    if (!file || busy) return;
    setBusy(true);
    setError('');
    try {
      await uploadTripDoc(familyId, tripId, file, category, title);
      onClose();
    } catch {
      setError('ההעלאה לא הצליחה. בדקו את החיבור ונסו שוב.');
      setBusy(false);
    }
  };

  return (
    <div className="sheet-backdrop" onClick={busy ? undefined : onClose}>
      <form className="sheet trip-form" role="dialog" aria-label="מסמך חדש" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); upload(); }}>
        <div className="sheet-head">
          <h2>מסמך חדש</h2>
          <button type="button" className="icon-button" aria-label="סגירה" onClick={onClose} disabled={busy}>
            ✕
          </button>
        </div>
        {!online && (
          <p className="error">
            <InlineIcon icon={CloudOff} size={16} />
            אין חיבור. העלאת מסמך צריכה קליטה; המסמכים שכבר שמורים נפתחים גם בלי.
          </p>
        )}
        <input ref={fileRef} type="file" accept={ACCEPT} hidden aria-label="בחירת קובץ למסמך" onChange={(e) => pick(e.target.files?.[0])} />
        <button type="button" className="pick-file" onClick={() => fileRef.current?.click()} disabled={busy}>
          {file ? `${file.name} · ${sizeLabel(file.size)}` : 'בחירת קובץ: PDF, אקסל, וורד או צילום'}
        </button>
        <label>
          <span className="field-label">שם המסמך</span>
          <input value={title} maxLength={60} placeholder="למשל: כרטיסי טיסה הלוך" onChange={(e) => setTitle(e.target.value)} />
        </label>
        <div>
          <span className="field-label">קטגוריה</span>
          <div className="chips" role="group" aria-label="קטגוריה">
            {TRIP_CATEGORIES.map((c) => (
              <button type="button" key={c.id} className={category === c.id ? 'chip on' : 'chip'} aria-pressed={category === c.id} onClick={() => setCategory(c.id)}>
                {c.label}
              </button>
            ))}
          </div>
        </div>
        {error && <p className="error">{error}</p>}
        <div className="sheet-actions">
          <button className="primary" disabled={!file || !online || busy}>
            {busy ? 'מעלה…' : 'העלאה'}
          </button>
          <button type="button" onClick={onClose} disabled={busy}>
            ביטול
          </button>
        </div>
      </form>
    </div>
  );
}

function DocSheet({ doc, pages, url, online, onClose }: { doc: TripDoc; pages: QuickPage[]; url?: string; online: boolean; onClose: () => void }) {
  const { familyId } = useFamily();
  const [zoom, setZoom] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(doc.title);
  const [category, setCategory] = useState<TripCategory>(doc.category);
  const [note, setNote] = useState('');

  // Without a connection the original comes from this phone's copy.
  const openSaved = async () => {
    setNote('');
    const blob = await fileFromDevice(doc.id);
    if (!blob) return setNote(online ? 'רגע, הקובץ עוד נטען…' : 'הקובץ לא שמור בטלפון הזה. צריך קליטה כדי לפתוח אותו.');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = doc.fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
  };

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet tall doc-sheet" role="dialog" aria-label={doc.title} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <h2>{doc.title}</h2>
          <button className="icon-button" aria-label="סגירה" onClick={onClose}>
            ✕
          </button>
        </div>
        <span className="muted">
          {categoryLabel(doc.category)} · {kindLabel(doc.contentType)} · {sizeLabel(doc.size)}
        </span>
        {url && online ? (
          <a className="button-link primary-link" href={url} target="_blank" rel="noopener">
            פתיחת הקובץ המקורי
          </a>
        ) : (
          <button className="primary" onClick={openSaved}>
            פתיחת הקובץ המקורי
          </button>
        )}
        {note && <p className="muted">{note}</p>}
        {pages.length > 0 ? (
          <div className="doc-pages">
            {pages.map((p) => (
              <button key={p.id} className="doc-page" aria-label={`עמוד ${p.n + 1}, לחיצה להגדלה`} onClick={() => setZoom(p.image)}>
                <img src={p.image} alt={`${doc.title}, עמוד ${p.n + 1}`} />
              </button>
            ))}
          </div>
        ) : (
          doc.pages > 0 ? <p className="muted">התצוגה המהירה נטענת…</p> : <p className="muted">לקובץ מסוג {kindLabel(doc.contentType)} אין תצוגה מהירה. הוא נפתח בתוכנה המתאימה.</p>
        )}

        {editing ? (
          <form className="trip-form" onSubmit={(e) => { e.preventDefault(); if (title.trim()) { updateTripDoc(familyId, doc.id, { title, category }); setEditing(false); } }}>
            <label>
              <span className="field-label">שם המסמך</span>
              <input value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} />
            </label>
            <div className="chips" role="group" aria-label="קטגוריה">
              {TRIP_CATEGORIES.map((c) => (
                <button type="button" key={c.id} className={category === c.id ? 'chip on' : 'chip'} aria-pressed={category === c.id} onClick={() => setCategory(c.id)}>
                  {c.label}
                </button>
              ))}
            </div>
            <div className="sheet-actions">
              <button className="primary" disabled={!title.trim()}>שמירה</button>
              <button type="button" onClick={() => setEditing(false)}>ביטול</button>
            </div>
          </form>
        ) : (
          <div className="sheet-actions">
            <button onClick={() => setEditing(true)}>שינוי שם או קטגוריה</button>
            <button
              className="danger"
              onClick={async () => {
                if (await confirmDelete(`למחוק את "${doc.title}"?`, 'המסמך יימחק לכל המשפחה. אי אפשר לבטל את המחיקה.')) {
                  deleteTripDoc(familyId, doc).catch(() => {});
                  onClose();
                }
              }}
            >
              מחיקה
            </button>
          </div>
        )}
      </div>
      {zoom && <ZoomViewer src={zoom} alt={doc.title} onClose={() => setZoom(null)} />}
    </div>
  );
}

function TripForm({ trip, onDone }: { trip: Trip | null; onDone: (openId?: string) => void }) {
  const { familyId } = useFamily();
  const [f, setF] = useState<TripFields>(
    trip ? { title: trip.title, destination: trip.destination, startDate: trip.startDate, endDate: trip.endDate } : { title: '', destination: '', startDate: '', endDate: '' },
  );
  const valid = validTrip(f);
  const datesWrong = f.startDate !== '' && f.endDate !== '' && f.endDate < f.startDate;

  const save = () => {
    if (!valid) return;
    if (trip) {
      updateTrip(familyId, trip.id, f);
      onDone();
    } else onDone(addTrip(familyId, f));
  };

  return (
    <div className="sheet-backdrop" onClick={() => onDone()}>
      <form className="sheet trip-form" role="dialog" aria-label={trip ? 'עריכת טיול' : 'טיול חדש'} onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); save(); }}>
        <div className="sheet-head">
          <h2>
            <InlineIcon icon={Plane} size={20} />
            {trip ? 'עריכת טיול' : 'טיול חדש'}
          </h2>
          <button type="button" className="icon-button" aria-label="סגירה" onClick={() => onDone()}>
            ✕
          </button>
        </div>
        <label>
          <span className="field-label">שם הטיול</span>
          <input value={f.title} maxLength={60} autoFocus={!trip} placeholder="למשל: יוון בחנוכה" onChange={(e) => setF({ ...f, title: e.target.value })} />
        </label>
        <label>
          <span className="field-label">יעד (לא חובה)</span>
          <input value={f.destination} maxLength={60} placeholder="למשל: אתונה וכרתים" onChange={(e) => setF({ ...f, destination: e.target.value })} />
        </label>
        <div className="trip-date-row">
          <label>
            <span className="field-label">יציאה</span>
            <input
              type="date"
              value={f.startDate}
              onChange={(e) => {
                const startDate = e.target.value;
                // A return date before the new departure moves along with it.
                setF({ ...f, startDate, endDate: f.endDate && f.endDate < startDate ? startDate : f.endDate });
              }}
            />
          </label>
          <label>
            <span className="field-label">חזרה</span>
            <input type="date" value={f.endDate} min={f.startDate || undefined} onChange={(e) => setF({ ...f, endDate: e.target.value })} />
          </label>
        </div>
        {datesWrong && <p className="error">תאריך החזרה לפני תאריך היציאה.</p>}
        <div className="sheet-actions">
          <button className="primary" disabled={!valid}>
            {trip ? 'שמירה' : 'יצירת הטיול'}
          </button>
          <button type="button" onClick={() => onDone()}>
            ביטול
          </button>
        </div>
      </form>
    </div>
  );
}

const MONTHS = Array.from({ length: 12 }, (_, i) => new Date(2024, i, 1).toLocaleDateString('he-IL', { month: 'long' }));
