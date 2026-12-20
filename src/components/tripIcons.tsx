// The trip categories' line icons, drawn like the rest of the app's icons.
import { BedDouble, Car, FolderOpen, Images, Luggage, Map, Plane, ShieldCheck, Ticket, type LucideIcon } from 'lucide-react';

const ICONS: Record<string, LucideIcon> = {
  flights: Plane,
  stay: BedDouble,
  transport: Car,
  attractions: Ticket,
  insurance: ShieldCheck,
  itinerary: Map,
  photos: Images,
  other: FolderOpen,
  luggage: Luggage,
};

/** A category's icon, in the app's color or (a suitcase) in its list's color. */
export function TripIcon({ id, size = 40, color }: { id: string; size?: number; color?: string }) {
  const Svg = ICONS[id] ?? FolderOpen;
  return <Svg className="cat-svg" size={size} strokeWidth={1.8} style={color ? { color } : undefined} aria-hidden="true" />;
}
