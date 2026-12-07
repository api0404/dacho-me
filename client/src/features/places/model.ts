export type Coordinate = { lat: number; lon: number };
export type Device = {
  id: string; name: string; tracker: string; createdAt: number; revokedAt: number | null; lastReceived: number | null;
  lastLocation: (Coordinate & { stamp: number; accuracy: number | null }) | null;
  battery: { battery: number; charging: number | null } | null;
  syncEnabled: boolean; syncRequested: number | null; syncSent: number | null; syncVerified: number | null; syncRemovals?: number; status: string;
};
export type ZoneDraft = Coordinate & {
  name: string; address: string | null; category: string; radius: number; color: string; icon: string; notes: string;
  enabled: boolean; sync: boolean; commute: boolean;
};
export type Zone = ZoneDraft & { id: string; waypoint_name: string };
export type Settings = { timezone: string; retentionDays: number | null; streetMap: boolean };
export type Config = { settings: Settings; today: string; zones: Zone[]; categories: string[]; devices: Device[]; trainingAvailable: boolean };
export type Bounds = { south: number; north: number; west: number; east: number };
export type Point = Coordinate & { id: number; stamp: number };
export type Geometry = { points: Point[]; segments: Point[][] };
export type Visit = { start: number; end: number; zoneId: string; deviceId: string; method: "inferred" | "confirmed"; open: boolean };
export type Trip = { start: number; end: number; from: string; to: string; commute: boolean };
export type Span = { start: number; end: number; type: "known" | "movement" | "unknown"; zoneId?: string; method?: Visit["method"] };
export type TimelineItem = (Visit & { type: "visit" }) | (Trip & { type: "trip" }) | Span;
export type Distribution = { name: string; duration: number };
type Totals = { known: number; movement: number; unknown: number };
export type Mobility = {
  observedMeters: number | null; legCount: number; tripCount: number; travelDuration: number; commuteDuration: number;
  pairs: { from: string; to: string; count: number; average: number; departure: string | null }[];
};
type Summary = { sampleCount: number; totals: Totals; byCategory: Distribution[]; mobility: Mobility };
export type Analysis = Summary & {
  timezone: string; from: string; to: string; today: string; start: number; end: number; calendarEnd: number;
  last?: Coordinate & { stamp: number; accuracy: number | null }; current: Visit | null; lastPlace: Visit | null;
  spans: Span[];
  byZone: (Distribution & { id: string; category: string; count: number; average: number; arrival: string | null; departure: string | null })[];
  periods: { daily: (Totals & { day: string })[]; weeks: [string, number][]; months: [string, number][];
    weekdayAverage: number | null; weekendAverage: number | null; count: number };
};
export type Overview = { today: Analysis; weekly: Summary; recentVisits: Visit[]; map: Geometry };
export type Measurement = { id: number; kind: string; stamp: number; device_id: string; lat: number | null; lon: number | null;
  accuracy: number | null; transition: string | null; region: string | null };
export const emptyGeometry: Geometry = { points: [], segments: [] };
export const daysAfter = (day: string, delta: number) => new Date(Date.parse(day + "T00:00:00Z") + delta * 86400_000).toISOString().slice(0, 10);
export function duration(ms: number) {
  const minutes = Math.round(ms / 60_000);
  return minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} min`;
}
export const coordinate = ({ lat, lon }: Coordinate) => `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
export const stampLabel = (stamp: number, timezone: string) => new Intl.DateTimeFormat(undefined, { timeZone: timezone, dateStyle: "medium", timeStyle: "short" }).format(stamp);
