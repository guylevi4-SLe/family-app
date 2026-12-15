import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/firebase', () => ({ auth: {}, db: {} }));
import { splitTrips, tripDates, tripWhen, validTrip, type Trip } from '../src/data/trips';

const t = (id: string, startDate: string, endDate: string): Trip => ({ id, title: id, destination: '', startDate, endDate, pending: false });

describe('trips', () => {
  it('counts down, then counts the days of the trip', () => {
    const trip = t('a', '2027-01-03', '2027-01-09');
    expect(tripWhen(trip, '2026-12-22')).toBe('בעוד 12 ימים');
    expect(tripWhen(trip, '2027-01-02')).toBe('מחר');
    expect(tripWhen(trip, '2027-01-03')).toBe('היום יוצאים');
    expect(tripWhen(trip, '2027-01-05')).toBe('בטיול · יום 3 מתוך 7');
    expect(tripWhen(trip, '2027-01-10')).toBe('הסתיים');
  });
  it('splits trips ahead (soonest first) from past ones (latest first)', () => {
    const { ahead, past } = splitTrips([t('far', '2027-08-01', '2027-08-10'), t('old', '2025-07-01', '2025-07-05'), t('now', '2026-12-10', '2026-12-20'), t('older', '2024-01-01', '2024-01-02')], '2026-12-15');
    expect(ahead.map((x) => x.id)).toEqual(['now', 'far']);
    expect(past.map((x) => x.id)).toEqual(['old', 'older']);
  });
  it('shows short dates and checks the return is not before the departure', () => {
    expect(tripDates(t('a', '2027-01-03', '2027-01-10'))).toBe('\u20663.1–10.1.2027\u2069');
    expect(tripDates(t('a', '2026-12-28', '2027-01-04'))).toBe('\u206628.12.2026–4.1.2027\u2069');
    expect(validTrip({ title: 'x', destination: '', startDate: '2027-01-03', endDate: '2027-01-02' })).toBe(false);
    expect(validTrip({ title: ' ', destination: '', startDate: '2027-01-03', endDate: '2027-01-03' })).toBe(false);
    expect(validTrip({ title: 'x', destination: '', startDate: '2027-01-03', endDate: '2027-01-03' })).toBe(true);
  });
});

import { cleanUrl, linkKind, titleFromUrl } from '../src/data/tripLinks';

describe('trip links', () => {
  it('keeps https addresses, adds https to a bare one, refuses the rest', () => {
    expect(cleanUrl(' https://docs.google.com/spreadsheets/d/abc/edit ')).toBe('https://docs.google.com/spreadsheets/d/abc/edit');
    expect(cleanUrl('www.booking.com/hotel')).toBe('https://www.booking.com/hotel');
    expect(cleanUrl('http://example.com')).toBeNull();
    expect(cleanUrl('javascript:alert(1)')).toBeNull();
    expect(cleanUrl('מסלול')).toBeNull();
  });
  it('names Google files by kind', () => {
    expect(linkKind('https://docs.google.com/spreadsheets/d/abc/edit')).toBe('גוגל שיטס');
    expect(linkKind('https://drive.google.com/file/d/x')).toBe('גוגל דרייב');
    expect(linkKind('https://www.booking.com/x')).toBe('booking.com');
    expect(titleFromUrl('https://docs.google.com/spreadsheets/d/abc')).toBe('מסלול הטיול');
  });
});
