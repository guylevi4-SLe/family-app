import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { BellRing, CloudOff, FileText, Link2, Pencil, Plane, Share2 } from 'lucide-react';
import { TripIcon } from './tripIcons';
import { addTrip, deleteTrip, sendTripCategory, splitTrips, tripAsEvent, tripCategoryLink, tripDates, tripWhen, updateTrip, validTrip, type Trip, type TripFields } from '../data/trips';
import { downloadIcs, googleCalendarLink } from '../data/events';
import {
  ACCEPT,
  MAX_FILE_MB,
  TRIP_CATEGORIES,
  byGroup,
  categoryLabel,
  cleanGroup,
  groupsIn,
  deleteTripDoc,
  deleteTripDocs,
  fileFromDevice,
  fileToShare,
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
import { addTripLink, cleanUrl, deleteTripLink, deleteTripLinks, linkKind, titleFromUrl, updateTripLink, type TripLink } from '../data/tripLinks';
import { useFamily } from './FamilyContext';
import { InlineIcon } from './ChatIcons';
import { confirmDelete } from './ConfirmSheet';
import { ZoomViewer } from './ZoomViewer';
import { ListDetail } from './ListsView';
import { setEntryDone, type FamilyList, type ListEntry } from '../data/lists';
import { PACK_COLORS, createPackingList, deleteTripLists, inListOrder, nextPackColor, packColors, packedLabel } from '../data/packing';

/** The family's trips abroad: those ahead first, a trip opens on its own page. */
export function TripsView({ trips, docs, links, packLists, entries, openId, setOpenId, openCat = null }: { trips: Trip[] | undefined; docs: TripDoc[] | undefined; links: TripLink[] | undefined; packLists: FamilyList[] | undefined; entries: ListEntry[] | undefined; openId: string | null; setOpenId: (id: string | null) => void; /** A shared link's category, opened with the trip. */ openCat?: string | null }) {
  const [editing, setEditing] = useState<Trip | 'new' | null>(null);
  const [showPast, setShowPast] = useState(false);
  const open = openId ? trips?.find((t) => t.id === openId) : undefined;
  const { ahead, past } = splitTrips(trips ?? []);

  return (
    <main className="list-page trips-page">
      {open ? (
        <TripPage key={`${open.id}:${openCat ?? ''}`} trip={open} startCat={TRIP_CATEGORIES.some((c) => c.id === openCat) ? (openCat as TripCategory) : null} docs={(docs ?? []).filter((d) => d.tripId === open.id)} links={(links ?? []).filter((l) => l.tripId === open.id)} packLists={(packLists ?? []).filter((l) => l.tripId === open.id)} entries={entries ?? []} onBack={() => setOpenId(null)} onEdit={() => setEditing(open)} />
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

function TripPage({ trip, startCat = null, docs, links, packLists, entries, onBack, onEdit }: { trip: Trip; startCat?: TripCategory | null; docs: TripDoc[]; links: TripLink[]; packLists: FamilyList[]; entries: ListEntry[]; onBack: () => void; onEdit: () => void }) {
  const { familyId, me, members } = useFamily();
  const online = useOnline();
  const pages = useTripPages(familyId, trip.id);
  const { have, total } = useKeepOnDevice(trip.id, docs);
  const [adding, setAdding] = useState(false);
  const [openDoc, setOpenDoc] = useState<string | null>(null);
  const [editLink, setEditLink] = useState<string | null>(null);
  // The trip opens on a grid of categories; a tap opens that category with its documents.
  const [cat, setCat] = useState<TripCategory | null>(startCat);
  const [shareNote, setShareNote] = useState('');
  const [sending, setSending] = useState(false);
  const others = members.filter((m) => m.id !== me.id);
  const catInfo = TRIP_CATEGORIES.find((c) => c.id === cat);
  const groupsFor = (c: TripCategory) => groupsIn([...docs, ...links], c);
  // A category's (or a group's) documents and links, in one list.
  const itemsOf = (c: TripCategory, g: string | null) =>
    [
      ...links.filter((l) => l.category === c).map((l) => ({ title: l.title, group: l.group, l, d: undefined })),
      ...docs.filter((d) => d.category === c).map((d) => ({ title: d.title, group: d.group, d, l: undefined })),
    ].filter((it) => g === null || cleanGroup(it.group) === g);
  const list = (items: ReturnType<typeof itemsOf>, label?: string) => (
    <ul className="trip-docs" aria-label={label}>
      {items.map(({ l, d }) =>
        l ? (
          <li key={l.id} className="trip-link-item">
            {/* Opens the live file or site itself (in Google Sheets, on a phone that has it). */}
            <a className="trip-doc trip-link" href={l.url} target="_blank" rel="noopener noreferrer">
              <span className="doc-thumb doc-kind" aria-hidden="true">
                <Link2 size={22} />
                <span>קישור</span>
              </span>
              <span className="bday-main">
                <strong>{l.title}</strong>
                <span className="muted">{linkKind(l.url)}{online ? '' : ' · צריך קליטה'}</span>
              </span>
              {l.pending && <span className="pending-dot" aria-label="ממתין לסנכרון" />}
            </a>
            <button className="icon-button link-edit" aria-label={`עריכת הקישור ${l.title}`} onClick={() => setEditLink(l.id)}>
              <Pencil size={18} />
            </button>
          </li>
        ) : d ? (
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
        ) : null,
      )}
    </ul>
  );
  const [grp, setGrp] = useState<string | null>(null);
  // The suitcase lists: their menu, all of them together, or one list (by id).
  const [pack, setPack] = useState<'menu' | 'all' | string | null>(null);
  const packOpen = packLists.find((l) => l.id === pack);
  const grouped = cat ? byGroup(itemsOf(cat, null)) : [];
  const groups = grouped.filter((x) => x.group !== '');
  const loose = grouped.find((x) => x.group === '')?.items ?? [];
  const count = (id: string) => docs.filter((d) => d.category === id).length + links.filter((l) => l.category === id).length;
  const linkShown = links.find((l) => l.id === editLink);
  const shown = docs.find((d) => d.id === openDoc);
  // Links to the originals, fetched while online so a tap opens them at once (also in a new tab on a computer).
  const urls = useOriginalUrls(docs, online);

  if (pack !== null)
    return (
      <section className="trip-page" aria-label={trip.title}>
        {packOpen ? (
          <ListDetail list={packOpen} entries={entries.filter((e) => e.listId === packOpen.id).sort((a, b) => a.order - b.order)} onBack={() => setPack('menu')} backLabel="במזוודה" color={packColors(packLists).get(packOpen.id)} colors={PACK_COLORS} picture={<TripIcon id="luggage" size={30} color={packColors(packLists).get(packOpen.id)} />} />
        ) : (
          <PackingPage trip={trip} lists={packLists} entries={entries} showAll={pack === 'all'} onOpen={setPack} onBack={() => setPack(pack === 'menu' ? null : 'menu')} />
        )}
      </section>
    );

  return (
    <section className="trip-page" aria-label={trip.title}>
      <button className="link muted trip-back" onClick={() => (grp !== null ? setGrp(null) : cat ? setCat(null) : onBack())}>
        → {grp !== null ? catInfo?.label : cat ? trip.title : 'כל הטיולים'}
      </button>
      {cat === null ? (
        <>
          <div className="card trip-card">
            <h2>
              <InlineIcon icon={Plane} size={20} />
              {trip.title}
            </h2>
            {trip.destination && <span>{trip.destination}</span>}
            <span className="muted">
              {tripDates(trip)} · {tripWhen(trip)}
            </span>
            <div className="trip-cal" role="group" aria-label="הוספה ליומן שלי">
              <span className="muted">הוספה ליומן שלי:</span>
              <a className="button-link" href={googleCalendarLink(tripAsEvent(trip), false)} target="_blank" rel="noopener noreferrer">
                יומן Google
              </a>
              <button type="button" className="small" onClick={() => downloadIcs(tripAsEvent(trip), false)}>
                יומן Apple
              </button>
            </div>
          </div>
          {total > 0 && (
            <p className={`muted trip-offline${have === total ? ' ready' : ''}`} role="status">
              {have === total ? '✓ כל המסמכים שמורים בטלפון הזה, וזמינים גם בלי קליטה' : online ? `שומר את המסמכים בטלפון לשימוש בלי קליטה… (${have}/${total})` : `${have} מתוך ${total} המסמכים שמורים בטלפון הזה`}
            </p>
          )}
          <ul className="cat-grid" aria-label="קטגוריות">
            {TRIP_CATEGORIES.map((c) => {
              const n = count(c.id);
              return (
                <li key={c.id}>
                  <button className="cat-tile" onClick={() => { setCat(c.id); setGrp(null); }}>
                    <span className="cat-icon" aria-hidden="true">
                      <TripIcon id={c.id} />
                      {n > 0 && <span className="cat-count">{n}</span>}
                    </span>
                    <span className="cat-label">{c.label}</span>
                    <span className="visually-hidden">{n ? (n === 1 ? ', פריט אחד' : `, ${n} פריטים`) : ', ריק'}</span>
                  </button>
                </li>
              );
            })}
            <li>
              <button className="cat-tile" onClick={() => setPack('menu')}>
                <span className="cat-icon" aria-hidden="true">
                  <TripIcon id="luggage" />
                  {packLists.length > 0 && <span className="cat-count">{packLists.length}</span>}
                </span>
                <span className="cat-label">במזוודה</span>
                <span className="visually-hidden">{packLists.length ? `, ${packLists.length === 1 ? 'רשימה אחת' : `${packLists.length} רשימות`}` : ', ריק'}</span>
              </button>
            </li>
          </ul>
          <div className="sheet-actions">
            <button onClick={onEdit}>עריכת הטיול</button>
            <button
              className="danger"
              onClick={async () => {
                const n = docs.length + links.length + packLists.length;
                const more = n ? ` יחד עם ${n === 1 ? 'המסמך שלו' : `${n} המסמכים, הקישורים והרשימות שלו`}` : '';
                if (await confirmDelete(`למחוק את הטיול "${trip.title}"${more}?`)) {
                  deleteTripDocs(familyId, trip.id).catch(() => {});
                  deleteTripLinks(familyId, trip.id).catch(() => {});
                  deleteTripLists(familyId, trip.id).catch(() => {});
                  deleteTrip(familyId, trip.id);
                  onBack();
                }
              }}
            >
              מחיקת הטיול
            </button>
          </div>
        </>
      ) : (
        <div className="trip-cat">
          <h2 className="cat-head">
            <span className="cat-icon small" aria-hidden="true">{cat && <TripIcon id={cat} size={22} />}</span>
            {grp ?? catInfo?.label}
          </h2>
          <button className="primary" onClick={() => setAdding(true)}>
            {cat === 'photos' ? '+ קישור לאלבום' : '+ הוספת מסמך'}
          </button>
          <button
            className="share-cat"
            onClick={async () => {
              const url = tripCategoryLink(location.origin, trip.id, cat);
              setShareNote(await shareLink(`${catInfo?.label ?? ''} · ${trip.title}`, url));
            }}
          >
            <InlineIcon icon={Share2} size={18} />
            שיתוף קישור ל{catInfo?.label ?? 'קטגוריה'}
          </button>
          {others.length > 0 && (
            <button className="share-cat" onClick={() => setSending(true)}>
              <InlineIcon icon={BellRing} size={18} />
              שליחה לבן משפחה
            </button>
          )}
          {shareNote && <p className="muted share-note" role="status">{shareNote}</p>}
          {sending && (
            <SendSheet
              what={catInfo?.label ?? ''}
              onClose={() => setSending(false)}
              onSend={(to) => {
                sendTripCategory(familyId, trip.id, cat, to);
                setSending(false);
                const names = others.filter((m) => to.includes(m.id)).map((m) => m.displayName.split(' ')[0]).join(', ');
                setShareNote(`${online ? 'נשלחה התראה' : 'ההתראה תישלח כשתחזור הקליטה'} ל${names}. היא מגיעה לטלפון שהופעלו בו התראות, ולחיצה עליה פותחת כאן את ה${catInfo?.label ?? 'קטגוריה'}.`);
              }}
            />
          )}
          {(grp !== null ? itemsOf(cat, grp).length : count(cat)) === 0 && (
            <p className="empty">
              {cat === 'photos'
                ? 'עוד אין כאן אלבומים. מדביקים קישור לאלבום משותף בגוגל תמונות, והוא נפתח באפליקציה של גוגל תמונות.'
                : cat === 'itinerary'
                  ? 'עוד אין כאן כלום. אפשר לצרף קובץ, או קישור למסלול החי בגוגל שיטס.'
                  : 'עוד אין כאן מסמכים. מצרפים קובץ (PDF, אקסל, וורד או צילום) או קישור.'}
            </p>
          )}
          {grp !== null ? (
            list(byGroup(itemsOf(cat, grp)).flatMap((x) => x.items), grp)
          ) : (
            <>
              {groups.length > 0 && (
                <ul className="cat-grid" aria-label="קבוצות">
                  {groups.map(({ group, items }) => (
                    <li key={group}>
                      <button className="cat-tile" onClick={() => setGrp(group)}>
                        <span className="cat-icon" aria-hidden="true">
                          {cat && <TripIcon id={cat} />}
                          <span className="cat-count">{items.length}</span>
                        </span>
                        <span className="cat-label">{group}</span>
                        <span className="visually-hidden">{items.length === 1 ? ', פריט אחד' : `, ${items.length} פריטים`}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {loose.length > 0 && list(loose, groups.length ? 'בלי קבוצה' : catInfo?.label)}
            </>
          )}
        </div>
      )}

      {adding && cat && <AddDocSheet tripId={trip.id} category={cat} group={grp ?? ''} groupsFor={groupsFor} online={online} onClose={() => setAdding(false)} />}
      {linkShown && <LinkSheet link={linkShown} groupsFor={groupsFor} onClose={() => setEditLink(null)} />}
      {shown && <DocSheet doc={shown} groupsFor={groupsFor} pages={(pages ?? []).filter((p) => p.docId === shown.id).sort((a, b) => a.n - b.n)} url={urls.get(shown.id)} online={online} onClose={() => setOpenDoc(null)} />}
    </section>
  );
}

/** Opens the phone's share sheet with a link, or copies it where there is none. Returns what to tell the person. */
/** Picks who gets a notification about this category ("שליחה לבן משפחה"). */
function SendSheet({ what, onSend, onClose }: { what: string; onSend: (to: string[]) => void; onClose: () => void }) {
  const { me, members } = useFamily();
  const others = members.filter((m) => m.id !== me.id);
  // With one other person in the family, they are already picked.
  const [to, setTo] = useState<string[]>(others.length === 1 ? [others[0].id] : []);
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <form className="sheet" role="dialog" aria-label="שליחה לבן משפחה" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); if (to.length) onSend(to); }}>
        <h2>שליחת ה{what} לבן משפחה</h2>
        <p className="muted">ההתראה מגיעה לטלפון, ולחיצה עליה פותחת את האפליקציה ישר כאן.</p>
        <div className="chips" role="group" aria-label="למי לשלוח">
          {others.map((m) => {
            const on = to.includes(m.id);
            return (
              <button type="button" key={m.id} className={on ? 'chip on' : 'chip'} aria-pressed={on} onClick={() => setTo(on ? to.filter((x) => x !== m.id) : [...to, m.id])}>
                {m.displayName.split(' ')[0]}
              </button>
            );
          })}
        </div>
        <div className="sheet-actions">
          <button className="primary" disabled={to.length === 0}>שליחה</button>
          <button type="button" onClick={onClose}>ביטול</button>
        </div>
      </form>
    </div>
  );
}

async function shareLink(title: string, url: string) {
  if (navigator.share) {
    try {
      await navigator.share({ title, text: `${title}\n(נפתח באפליקציה למי שבמשפחה)`, url });
      return '';
    } catch (e) {
      if ((e as Error).name === 'AbortError') return '';
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    return 'הקישור הועתק. אפשר להדביק אותו בוואטסאפ או בצ׳אט. הוא נפתח רק למי שבמשפחה.';
  } catch {
    return url;
  }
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

function AddDocSheet({ tripId, category: start, group: startGroup, groupsFor, online, onClose }: { tripId: string; category: TripCategory; group: string; groupsFor: (c: TripCategory) => string[]; online: boolean; onClose: () => void }) {
  const { familyId } = useFamily();
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<TripCategory>(start);
  const [group, setGroup] = useState(startGroup);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // A file to upload, or a link (e.g. the live Google Sheets itinerary) to keep.
  const [mode, setMode] = useState<'file' | 'link'>(start === 'photos' ? 'link' : 'file');
  const [url, setUrl] = useState('');
  const goodUrl = cleanUrl(url);
  // Photos stay in Google Photos: that category holds album links only.
  const album = start === 'photos';
  const photos = category === 'photos';

  const saveLink = () => {
    if (!goodUrl) return setError('צריך כתובת מלאה שמתחילה ב־https://');
    addTripLink(familyId, tripId, { url: goodUrl, title: title || titleFromUrl(goodUrl), category, group });
    onClose();
  };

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
      await uploadTripDoc(familyId, tripId, file, category, title, group);
      onClose();
    } catch {
      setError('ההעלאה לא הצליחה. בדקו את החיבור ונסו שוב.');
      setBusy(false);
    }
  };

  return (
    <div className="sheet-backdrop" onClick={busy ? undefined : onClose}>
      <form className="sheet trip-form" role="dialog" aria-label={album ? 'אלבום חדש' : 'מסמך חדש'} onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); if (mode === 'link') saveLink(); else upload(); }}>
        <div className="sheet-head">
          <h2>{album ? 'אלבום חדש' : 'מסמך חדש'}</h2>
          <button type="button" className="icon-button" aria-label="סגירה" onClick={onClose} disabled={busy}>
            ✕
          </button>
        </div>
        {!album && <div className="chips" role="radiogroup" aria-label="מה מוסיפים">
          {(['file', 'link'] as const).map((m) => (
            <button
              type="button"
              key={m}
              role="radio"
              aria-checked={mode === m}
              className={mode === m ? 'chip on' : 'chip'}
              onClick={() => {
                setMode(m);
                setError('');
                if (m === 'file' && category === 'photos') setCategory('other');
              }}
            >
              {m === 'file' ? 'קובץ' : 'קישור (למשל גוגל שיטס)'}
            </button>
          ))}
        </div>}
        {mode === 'link' ? (
          <label>
            <span className="field-label">כתובת הקישור</span>
            <input
              dir="ltr"
              type="text"
              inputMode="url"
              value={url}
              placeholder={photos ? 'https://photos.app.goo.gl/…' : 'https://docs.google.com/spreadsheets/…'}
              onChange={(e) => {
                setUrl(e.target.value);
                setError('');
                const u = cleanUrl(e.target.value);
                if (u && !title) setTitle(titleFromUrl(u));
              }}
            />
            <span className="muted link-hint">
              {photos
                ? 'מדביקים קישור לאלבום משותף (בגוגל תמונות: שיתוף ← יצירת קישור), כדי שכל המשפחה תוכל לפתוח אותו. התמונות נשארות בגוגל.'
                : 'הקישור פותח את הקובץ החי, כך שכולם רואים ומעדכנים את אותו קובץ. ההרשאות נשארות של גוגל.'}
            </span>
          </label>
        ) : (
          <>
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
          </>
        )}
        <label>
          <span className="field-label">{photos ? 'שם האלבום' : mode === 'link' ? 'שם הקישור' : 'שם המסמך'}</span>
          <input value={title} maxLength={60} placeholder={photos ? 'למשל: כל הטיול' : mode === 'link' ? 'למשל: מסלול הטיול' : 'למשל: כרטיסי טיסה הלוך'} onChange={(e) => setTitle(e.target.value)} />
        </label>
        {!album && (
          <div>
            <span className="field-label">קטגוריה</span>
            <CategoryPicker value={category} onChange={setCategory} links={mode === 'link'} />
          </div>
        )}
        <GroupPicker value={group} onChange={setGroup} groups={groupsFor(category)} />
        {error && <p className="error">{error}</p>}
        <div className="sheet-actions">
          {mode === 'link' ? (
            <button className="primary" disabled={!url.trim()}>
              {photos ? 'שמירת האלבום' : 'שמירת הקישור'}
            </button>
          ) : (
            <button className="primary" disabled={!file || !online || busy}>
              {busy ? 'מעלה…' : 'העלאה'}
            </button>
          )}
          <button type="button" onClick={onClose} disabled={busy}>
            ביטול
          </button>
        </div>
      </form>
    </div>
  );
}

function DocSheet({ doc, groupsFor, pages, url, online, onClose }: { doc: TripDoc; groupsFor: (c: TripCategory) => string[]; pages: QuickPage[]; url?: string; online: boolean; onClose: () => void }) {
  const { familyId } = useFamily();
  const [zoom, setZoom] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(doc.title);
  const [category, setCategory] = useState<TripCategory>(doc.category);
  const [group, setGroup] = useState(doc.group ?? '');
  const [note, setNote] = useState('');
  // Ready before the tap: phones only open the share sheet straight from a tap.
  const [file, setFile] = useState<File | null>(null);
  useEffect(() => {
    let live = true;
    fileToShare(doc).then((f) => live && setFile(f));
    return () => {
      live = false;
    };
  }, [doc.id, doc.path, online]);
  const shareFile = async () => {
    setNote('');
    if (!file) return setNote(online ? 'רגע, הקובץ עוד נטען…' : 'הקובץ לא שמור בטלפון הזה. צריך קליטה כדי לשלוח אותו.');
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: doc.title });
      } catch {
        /* closed without sending */
      }
      return;
    }
    // No share sheet (most computers): save the file, to send from there.
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = doc.fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
    setNote('הקובץ נשמר במכשיר, ואפשר לשלוח אותו משם.');
  };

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
          {[categoryLabel(doc.category), doc.group].filter(Boolean).join(' · ')} · {kindLabel(doc.contentType)} · {sizeLabel(doc.size)}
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
        <button className="share-cat" onClick={shareFile}>
          <InlineIcon icon={Share2} size={18} />
          שליחת הקובץ (וואטסאפ, מייל…)
        </button>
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
          <form className="trip-form" onSubmit={(e) => { e.preventDefault(); if (title.trim()) { updateTripDoc(familyId, doc.id, { title, category, group }); setEditing(false); } }}>
            <label>
              <span className="field-label">שם המסמך</span>
              <input value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} />
            </label>
            <CategoryPicker value={category} onChange={setCategory} />
            <GroupPicker value={group} onChange={setGroup} groups={groupsFor(category)} />
            <div className="sheet-actions">
              <button className="primary" disabled={!title.trim()}>שמירה</button>
              <button type="button" onClick={() => setEditing(false)}>ביטול</button>
            </div>
          </form>
        ) : (
          <div className="sheet-actions">
            <button onClick={() => setEditing(true)}>שינוי שם, קטגוריה או קבוצה</button>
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

function LinkSheet({ link, groupsFor, onClose }: { link: TripLink; groupsFor: (c: TripCategory) => string[]; onClose: () => void }) {
  const { familyId } = useFamily();
  const [title, setTitle] = useState(link.title);
  const [url, setUrl] = useState(link.url);
  const [category, setCategory] = useState<TripCategory>(link.category);
  const [group, setGroup] = useState(link.group ?? '');
  const good = cleanUrl(url);
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <form
        className="sheet trip-form"
        role="dialog"
        aria-label="עריכת קישור"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          if (!good || !title.trim()) return;
          updateTripLink(familyId, link.id, { title, url: good, category, group });
          onClose();
        }}
      >
        <div className="sheet-head">
          <h2>עריכת קישור</h2>
          <button type="button" className="icon-button" aria-label="סגירה" onClick={onClose}>
            ✕
          </button>
        </div>
        <label>
          <span className="field-label">שם הקישור</span>
          <input value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label>
          <span className="field-label">כתובת הקישור</span>
          <input dir="ltr" type="text" inputMode="url" value={url} onChange={(e) => setUrl(e.target.value)} />
        </label>
        {!good && url.trim() !== '' && <p className="error">צריך כתובת מלאה שמתחילה ב־https://</p>}
        <CategoryPicker value={category} onChange={setCategory} links />
        <GroupPicker value={group} onChange={setGroup} groups={groupsFor(category)} />
        <div className="sheet-actions">
          <button className="primary" disabled={!good || !title.trim()}>שמירה</button>
          <button
            type="button"
            className="danger"
            onClick={async () => {
              if (await confirmDelete(`למחוק את הקישור "${link.title}"?`, 'הקובץ עצמו בגוגל לא נמחק, רק הקישור אליו מהטיול.')) {
                deleteTripLink(familyId, link.id);
                onClose();
              }
            }}
          >
            מחיקת הקישור
          </button>
        </div>
      </form>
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

/** The categories as a grid of tiles, each with its picture. */
/** `links`: photos (album links only) can be picked too. */
function CategoryPicker({ value, onChange, links = false }: { value: TripCategory; onChange: (c: TripCategory) => void; links?: boolean }) {
  return (
    <div className="cat-pick" role="group" aria-label="קטגוריה">
      {TRIP_CATEGORIES.filter((c) => links || c.id !== 'photos').map((c) => (
        <button type="button" key={c.id} className={value === c.id ? 'on' : ''} aria-pressed={value === c.id} onClick={() => onChange(c.id)}>
          <span className="cat-icon small" aria-hidden="true">
            <TripIcon id={c.id} size={20} />
          </span>
          {c.label}
        </button>
      ))}
    </div>
  );
}

/** An optional group inside the category ("טיסות פנים"): typed once, then picked from those already used. */
function GroupPicker({ value, onChange, groups }: { value: string; onChange: (g: string) => void; groups: string[] }) {
  return (
    <div className="group-pick">
      <label>
        <span className="field-label">קבוצה (לא חובה)</span>
        <input value={value} maxLength={40} placeholder="למשל: טיסות פנים" onChange={(e) => onChange(e.target.value)} />
      </label>
      {groups.length > 0 && (
        <div className="chips" role="group" aria-label="קבוצות קיימות">
          {groups.map((g) => (
            <button type="button" key={g} className={value.trim() === g ? 'chip on' : 'chip'} aria-pressed={value.trim() === g} onClick={() => onChange(value.trim() === g ? '' : g)}>
              {g}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** "במזוודה": each one's suitcase list, a new one from the ready list, or all of them together. */
function PackingPage({ trip, lists, entries, showAll, onOpen, onBack }: { trip: Trip; lists: FamilyList[]; entries: ListEntry[]; showAll: boolean; onOpen: (id: string) => void; onBack: () => void }) {
  const { familyId } = useFamily();
  const [name, setName] = useState<string | null>(null);
  const sorted = [...lists].sort((a, b) => a.title.localeCompare(b.title, 'he', { numeric: true }));
  const colors = packColors(lists);
  const rowsOf = (l: FamilyList) => inListOrder(l, entries.filter((e) => e.listId === l.id));

  return (
    <div className="trip-cat packing">
      <button className="link muted trip-back" onClick={onBack}>
        → {showAll ? 'במזוודה' : trip.title}
      </button>
      <h2 className="cat-head">
        <span className="cat-icon small" aria-hidden="true"><TripIcon id="luggage" size={22} /></span>
        {showAll ? 'כל המזוודות' : 'במזוודה'}
      </h2>
      {showAll ? (
        sorted.map((l) => {
          const rows = rowsOf(l);
          return (
            <section key={l.id} className="pack-all" aria-label={l.title} style={{ '--list-color': colors.get(l.id) } as CSSProperties}>
              <h3>
                <span className="pack-swatch" aria-hidden="true"><TripIcon id="luggage" size={24} color={colors.get(l.id)} /></span>
                <bdi>{l.title}</bdi>
                <span className="muted">{packedLabel(rows)}</span>
              </h3>
              {rows.length > 0 && (
                <ul className="entries">
                  {rows.map((e) => (
                    <li key={e.id} className={`entry ${e.done ? 'checked' : ''}`}>
                      <button className="entry-check" aria-pressed={e.done} onClick={() => setEntryDone(familyId, e.id, !e.done)}>
                        <span className="box" aria-hidden="true">{e.done ? '✓' : ''}</span>
                        <span className="name">{e.text}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })
      ) : (
        <>
          {name === null ? (
            <button className="primary" onClick={() => setName('')}>
              + רשימה חדשה
            </button>
          ) : (
            <form
              className="card trip-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (!name.trim()) return;
                onOpen(createPackingList(familyId, trip.id, name, nextPackColor(lists)));
              }}
            >
              <label>
                <span className="field-label">שם הרשימה</span>
                <input value={name} maxLength={60} autoFocus placeholder="למשל: המזוודה של גיא" onChange={(e) => setName(e.target.value)} />
              </label>
              <span className="muted link-hint">הרשימה נפתחת עם רשימה מוכנה של דברים לארוז. אפשר להוסיף, למחוק ולשנות.</span>
              <div className="sheet-actions">
                <button className="primary" disabled={!name.trim()}>יצירת הרשימה</button>
                <button type="button" onClick={() => setName(null)}>ביטול</button>
              </div>
            </form>
          )}
          {lists.length === 0 ? (
            <p className="empty">עוד אין רשימות. כל אחד יכול לפתוח רשימה משלו, למשל "המזוודה של גיא".</p>
          ) : (
            <>
              <ul className="trip-docs" aria-label="רשימות למזוודה">
                {sorted.map((l) => (
                  <li key={l.id}>
                    <button className="trip-doc" onClick={() => onOpen(l.id)}>
                      <span className="doc-thumb pack-thumb" aria-hidden="true" style={{ '--list-color': colors.get(l.id) } as CSSProperties}>
                        <TripIcon id="luggage" size={28} color={colors.get(l.id)} />
                      </span>
                      <span className="bday-main">
                        <strong><bdi>{l.title}</bdi></strong>
                        <span className="muted">{packedLabel(rowsOf(l))}</span>
                      </span>
                      {l.pending && <span className="pending-dot" aria-label="ממתין לסנכרון" />}
                    </button>
                  </li>
                ))}
              </ul>
              {lists.length > 1 && (
                <button onClick={() => onOpen('all')}>כל המזוודות ברשימה אחת</button>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
