import { useState } from 'react';
import { Plane } from 'lucide-react';
import { addTrip, deleteTrip, splitTrips, tripDates, tripWhen, updateTrip, validTrip, type Trip, type TripFields } from '../data/trips';
import { useFamily } from './FamilyContext';
import { InlineIcon } from './ChatIcons';
import { confirmDelete } from './ConfirmSheet';

/** The family's trips abroad: those ahead first, a trip opens on its own page. */
export function TripsView({ trips, openId, setOpenId }: { trips: Trip[] | undefined; openId: string | null; setOpenId: (id: string | null) => void }) {
  const [editing, setEditing] = useState<Trip | 'new' | null>(null);
  const [showPast, setShowPast] = useState(false);
  const open = openId ? trips?.find((t) => t.id === openId) : undefined;
  const { ahead, past } = splitTrips(trips ?? []);

  return (
    <main className="list-page trips-page">
      {open ? (
        <TripPage trip={open} onBack={() => setOpenId(null)} onEdit={() => setEditing(open)} />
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

function TripPage({ trip, onBack, onEdit }: { trip: Trip; onBack: () => void; onEdit: () => void }) {
  const { familyId } = useFamily();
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
      <p className="muted trip-soon">בקרוב: מצרפים לטיול את המסמכים, לפי קטגוריה (טיסות, לינה, רכב, אטרקציות, ביטוח, מסלול), והם זמינים גם בלי קליטה.</p>
      <div className="sheet-actions">
        <button onClick={onEdit}>עריכת הטיול</button>
        <button
          className="danger"
          onClick={async () => {
            if (await confirmDelete(`למחוק את הטיול "${trip.title}"?`)) {
              deleteTrip(familyId, trip.id);
              onBack();
            }
          }}
        >
          מחיקה
        </button>
      </div>
    </section>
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
