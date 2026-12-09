import { priceDate, priceLabel, priceSummary, type PriceEntry } from '../data/prices';

/**
 * A tap on a row's price: every price paid for the product, newest first,
 * with the cheapest and the average on top. Editing is a tap further.
 */
export function PriceHistorySheet({ name, history, onEdit, onClose }: { name: string; history: PriceEntry[]; onEdit: () => void; onClose: () => void }) {
  const sum = priceSummary(history);
  if (!sum) return null;
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet price-sheet" role="dialog" aria-label={`מחירים של ${name}`} onClick={(e) => e.stopPropagation()}>
        <h2 className="sheet-title">{name}</h2>
        <dl className="price-summary">
          <div className="last">
            <dt>אחרון</dt>
            <dd>{priceLabel(sum.last)}</dd>
            {sum.last.store && <dd className="muted">{sum.last.store}</dd>}
          </div>
          <div className="cheapest">
            <dt>הכי זול</dt>
            <dd>{priceLabel(sum.cheapest)}</dd>
            {sum.cheapest.store && <dd className="muted">{sum.cheapest.store}</dd>}
          </div>
          <div>
            <dt>ממוצע</dt>
            <dd>{priceLabel({ price: sum.average, unit: sum.unit })}</dd>
            <dd className="muted">{sum.count === 1 ? 'מחיר אחד' : `מ־${sum.count} מחירים`}</dd>
          </div>
        </dl>
        {sum.aboveCheapest && (
          <p className="small-text price-up-note">
            המחיר האחרון יקר ב־{priceLabel({ price: Math.round((sum.last.price - sum.cheapest.price) * 100) / 100, unit: sum.unit })} מהזול ביותר ששילמתם.
          </p>
        )}
        <ul className="price-history" aria-label="היסטוריית מחירים">
          {history.map((h) => (
            <li key={h.id} className={sum.count > 1 && h === sum.cheapest ? 'cheapest' : ''}>
              <strong>{priceLabel(h)}</strong>
              <span>{h.store || 'בלי חנות'}</span>
              <span className="muted">{priceDate(h)}</span>
            </li>
          ))}
        </ul>
        <div className="sheet-actions">
          <button onClick={onEdit}>עריכת המוצר</button>
          <button onClick={onClose}>סגירה</button>
        </div>
      </div>
    </div>
  );
}
