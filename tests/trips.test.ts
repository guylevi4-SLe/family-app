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

import { byGroup, cleanGroup, groupsIn } from '../src/data/tripDocs';

describe('groups inside a category', () => {
  it('tidies a typed group name', () => {
    expect(cleanGroup('  טיסות   פנים ')).toBe('טיסות פנים');
    expect(cleanGroup(undefined)).toBe('');
    expect(cleanGroup('x'.repeat(50))).toHaveLength(40);
  });
  it('lists items without a group first, then each group by name', () => {
    const g = byGroup([
      { title: 'ב', group: 'טיסות פנים' },
      { title: 'כרטיס', group: '' },
      { title: 'א', group: 'טיסות להודו וחזרה' },
      { title: 'ג', group: 'טיסות פנים ' },
    ]);
    expect(g.map((x) => x.group)).toEqual(['', 'טיסות להודו וחזרה', 'טיסות פנים']);
    expect(g[2].items.map((x) => x.title)).toEqual(['ב', 'ג']);
  });
  it('offers the groups already used in the same category', () => {
    const items = [
      { category: 'flights', group: 'טיסות פנים' },
      { category: 'flights', group: 'טיסות פנים' },
      { category: 'flights' },
      { category: 'stay', group: 'דלהי' },
    ];
    expect(groupsIn(items, 'flights')).toEqual(['טיסות פנים']);
    expect(groupsIn(items, 'stay')).toEqual(['דלהי']);
  });
});

import { PACK_COLORS, nextPackColor, packColors } from '../src/data/packing';

describe('suitcase colors', () => {
  it('a chosen color stays; lists from before get the free ones, each different', () => {
    const m = packColors([
      { id: 'a', title: 'רומי', color: PACK_COLORS[0].value },
      { id: 'b', title: 'גיא' },
      { id: 'c', title: 'אמא', color: 'not-a-color' },
    ]);
    expect(m.get('a')).toBe(PACK_COLORS[0].value);
    expect(new Set(m.values()).size).toBe(3);
  });
  it('a new list takes the first color no list has', () => {
    expect(nextPackColor([])).toBe(PACK_COLORS[0].value);
    expect(nextPackColor([{ id: 'a', title: 'x', color: PACK_COLORS[0].value }])).toBe(PACK_COLORS[1].value);
  });
});


describe('suitcase colors', () => {
  it('offers black, in a shade that still shows the suitcase', () => {
    const black = PACK_COLORS.find((c) => c.name === 'שחור');
    expect(black?.value).toBe('#333333');
    expect(new Set(PACK_COLORS.map((c) => c.value)).size).toBe(PACK_COLORS.length);
  });
});

import { tripOnDay, upcomingTrips } from '../src/data/trips';

describe('trips in the calendar', () => {
  const t = { startDate: '2027-01-10', endDate: '2027-01-14' };
  it('covers every day from leaving to coming back', () => {
    expect(tripOnDay(t, '2027-01-09')).toBe(false);
    expect(tripOnDay(t, '2027-01-10')).toBe(true);
    expect(tripOnDay(t, '2027-01-14')).toBe(true);
    expect(tripOnDay(t, '2027-01-15')).toBe(false);
  });
  it('lists a trip under its first day, or today once it started, and drops past ones', () => {
    expect(upcomingTrips([t], '2027-01-01', '2027-04-01')[0].day).toBe('2027-01-10');
    expect(upcomingTrips([t], '2027-01-12', '2027-04-01')[0].day).toBe('2027-01-12');
    expect(upcomingTrips([t], '2027-01-15', '2027-04-01')).toEqual([]);
    expect(upcomingTrips([t], '2026-06-01', '2026-09-01')).toEqual([]);
  });
});

import { tripAsEvent } from '../src/data/trips';
import { googleCalendarLink, icsText } from '../src/data/events';

describe('a trip in my own calendar', () => {
  const trip = { id: 't1', title: 'יוון', destination: 'אתונה', startDate: '2027-01-10', endDate: '2027-01-14', pending: false };
  it('is one all-day event from leaving to coming back, with the destination', () => {
    const ics = icsText(tripAsEvent(trip), false);
    expect(ics).toContain('DTSTART;VALUE=DATE:20270110');
    expect(ics).toContain('DTEND;VALUE=DATE:20270115');
    expect(ics).toContain('SUMMARY:יוון');
    expect(ics).toContain('LOCATION:אתונה');
    expect(ics).toContain('TRANSP:OPAQUE');
    expect(decodeURIComponent(googleCalendarLink(tripAsEvent(trip), false))).toContain('dates=20270110/20270115');
  });
});

import { readTripLink, tripCategoryLink } from '../src/data/trips';

describe('a link to a trip category', () => {
  it('names the trip and the category, and reads back', () => {
    const url = tripCategoryLink('https://app.example', 'abc_123', 'flights');
    expect(url).toBe('https://app.example/?open=trip&trip=abc_123&cat=flights');
    expect(readTripLink(url)).toEqual({ trip: 'abc_123', cat: 'flights' });
  });
  it('ignores anything else', () => {
    expect(readTripLink('https://app.example/?open=chat')).toBeNull();
    expect(readTripLink('https://app.example/?open=trip')).toBeNull();
    expect(readTripLink('https://app.example/?open=trip&trip=a/b')).toBeNull();
    expect(readTripLink('https://app.example/?open=trip&trip=t1&cat=<x>')).toEqual({ trip: 't1', cat: null });
  });
});

import { isAppLink, splitLinks } from '../src/data/links';

describe('links in a chat message', () => {
  it('finds addresses and leaves the sentence around them', () => {
    expect(splitLinks('הכרטיסים כאן: https://a.web.app/?open=trip&trip=t1&cat=flights.')).toEqual([
      { text: 'הכרטיסים כאן: ' },
      { text: 'https://a.web.app/?open=trip&trip=t1&cat=flights', href: 'https://a.web.app/?open=trip&trip=t1&cat=flights' },
      { text: '.' },
    ]);
    expect(splitLinks('בלי קישור')).toEqual([{ text: 'בלי קישור' }]);
  });
  it('knows a link to the app itself', () => {
    expect(isAppLink('https://a.web.app/?open=trip', 'https://a.web.app')).toBe(true);
    expect(isAppLink('https://evil.example/?open=trip', 'https://a.web.app')).toBe(false);
  });
});
