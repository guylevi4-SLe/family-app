// The trip categories' pictures (Google's Noto emoji, Apache 2.0), bundled so they look the same on every phone.
import flights from '../assets/emoji/flights.svg';
import stay from '../assets/emoji/stay.svg';
import transport from '../assets/emoji/transport.svg';
import attractions from '../assets/emoji/attractions.svg';
import insurance from '../assets/emoji/insurance.svg';
import itinerary from '../assets/emoji/itinerary.svg';
import other from '../assets/emoji/other.svg';
import luggage from '../assets/emoji/luggage.svg';

export const TRIP_ICON: Record<string, string> = { flights, stay, transport, attractions, insurance, itinerary, other, luggage };

import luggageSvg from '../assets/emoji/luggage.svg?raw';

/** "#1e88e5" a little darker, for the suitcase's side. */
function darker(hex: string, by = 0.72) {
  const n = parseInt(hex.slice(1), 16);
  const ch = (s: number) => Math.round(((n >> s) & 255) * by).toString(16).padStart(2, '0');
  return `#${ch(16)}${ch(8)}${ch(0)}`;
}

const tinted = new Map<string, string>();
/** The suitcase picture with its body in the list's color; handle, wheels and stickers stay as drawn. */
export function luggageIn(color: string | undefined) {
  if (!color || !/^#[0-9a-f]{6}$/i.test(color)) return TRIP_ICON.luggage;
  let url = tinted.get(color);
  if (!url) {
    const svg = luggageSvg.replace(/#03A9F4/gi, color).replace(/#0277BD/gi, darker(color));
    url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    tinted.set(color, url);
  }
  return url;
}
