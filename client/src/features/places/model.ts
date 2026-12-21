export type Coordinate = { lat: number; lon: number };
export type Device = {
  id: string;
  name: string;
  tracker: string;
  sourceKind: "owntracks" | "shortcut";
  linkedDeviceId: string | null;
  createdAt: number;
  revokedAt: number | null;
  lastReceived: number | null;
  lastLocation:
    (Coordinate & { stamp: number; accuracy: number | null }) | null;
  battery: { battery: number; charging: number | null } | null;
  syncEnabled: boolean;
  syncRequested: number | null;
  syncSent: number | null;
  syncVerified: number | null;
  syncRemovals?: number;
  status: string;
};
export type ZoneDraft = Coordinate & {
  name: string;
  address: string | null;
  category: string;
  radius: number;
  color: string;
  icon: string;
  notes: string;
  enabled: boolean;
  sync: boolean;
  commute: boolean;
};
export type Zone = ZoneDraft & { id: string; waypoint_name: string };
export type Reconstruction = {
  bridgeMinutes: number;
  ongoingMinutes: number;
  geofenceHours: number;
};
export const defaultReconstruction: Reconstruction = {
  bridgeMinutes: 1440,
  ongoingMinutes: 360,
  geofenceHours: 24,
};
export type Settings = {
  timezone: string;
  retentionDays: number | null;
  streetMap: boolean;
  reconstruction?: Reconstruction;
};
export type Config = {
  settings: Settings;
  today: string;
  zones: Zone[];
  categories: string[];
  devices: Device[];
  trainingAvailable: boolean;
};
export type Bounds = {
  south: number;
  north: number;
  west: number;
  east: number;
};
export type Point = Coordinate & { id: number; stamp: number };
export type Geometry = { points: Point[]; segments: Point[][] };
export type Visit = {
  start: number;
  end: number;
  zoneId: string;
  deviceId: string;
  method: "inferred" | "confirmed";
  open: boolean;
  reconstructed?: { start: number; end: number }[];
};
export type Trip = {
  start: number;
  end: number;
  from: string;
  to: string;
  commute: boolean;
};
export type Span = {
  start: number;
  end: number;
  type: "known" | "movement" | "unknown" | "unclassified" | "uncertain";
  standalone?: boolean;
  area?: { id: string; name: string; country: string; state?: string };
  destination?: { id: string; name: string; country: string; state?: string };
  sampleCount?: number;
  parts?: Span[];
  reconstructedMilliseconds?: number;
  zoneId?: string;
  method?: Visit["method"];
  reconstructed?: boolean;
};
export type TimelineItem =
  (Visit & { type: "visit" }) | (Trip & { type: "trip" }) | Span;
export type Distribution = { name: string; duration: number };
type Totals = {
  known: number;
  movement: number;
  unknown: number;
  unclassified?: number;
  uncertain?: number;
};
export type Mobility = {
  observedMeters: number | null;
  legCount: number;
  tripCount: number;
  travelDuration: number;
  commuteDuration: number;
  pairs: {
    from: string;
    to: string;
    count: number;
    average: number;
    departure: string | null;
  }[];
};
type Summary = {
  sampleCount: number;
  totals: Totals;
  reconstructedDuration?: number;
  byCategory: Distribution[];
  mobility: Mobility;
};
export type Analysis = Summary & {
  timezone: string;
  from: string;
  to: string;
  today: string;
  start: number;
  end: number;
  calendarEnd: number;
  last?: Coordinate & { stamp: number; accuracy: number | null };
  current: Visit | null;
  lastPlace: Visit | null;
  spans: Span[];
  byMunicipality?: Distribution[];
  byZone: (Distribution & {
    id: string;
    category: string;
    count: number;
    average: number;
    arrival: string | null;
    departure: string | null;
  })[];
  periods: {
    daily: (Totals & { day: string })[];
    weeks: [string, number][];
    months: [string, number][];
    weekdayAverage: number | null;
    weekendAverage: number | null;
    count: number;
  };
};
export type Overview = {
  today: Analysis;
  weekly: Summary;
  recentVisits: Visit[];
  map: Geometry;
};
export type Measurement = {
  id: number;
  kind: string;
  stamp: number;
  device_id: string;
  lat: number | null;
  lon: number | null;
  accuracy: number | null;
  transition: string | null;
  region: string | null;
};
export const emptyGeometry: Geometry = { points: [], segments: [] };
export const daysAfter = (day: string, delta: number) =>
  new Date(Date.parse(day + "T00:00:00Z") + delta * 86400_000)
    .toISOString()
    .slice(0, 10);
export function duration(ms: number) {
  const minutes = Math.round(ms / 60_000);
  return minutes >= 60
    ? `${Math.floor(minutes / 60)} h ${minutes % 60} min`
    : `${minutes} min`;
}
export const coordinate = ({ lat, lon }: Coordinate) =>
  `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
export const stampLabel = (stamp: number, timezone: string) =>
  new Intl.DateTimeFormat(undefined, {
    timeZone: timezone,
    dateStyle: "medium",
    timeStyle: "short",
  }).format(stamp);

export function reconstructedTime(visit: Visit) {
  return (visit.reconstructed ?? []).reduce(
    (sum, gap) => sum + gap.end - gap.start,
    0,
  );
}
export function coveragePercent(totals: Totals, reconstructed = 0) {
  const elapsed =
    totals.known +
    totals.movement +
    totals.unknown +
    (totals.unclassified ?? 0) +
    (totals.uncertain ?? 0);
  return elapsed > 0
    ? Math.round(
        (Math.max(
          0,
          totals.known +
            totals.movement +
            (totals.unclassified ?? 0) -
            reconstructed,
        ) *
          100) /
          elapsed,
      )
    : 0;
}
export function ongoingVisit(analysis?: Analysis): Visit | undefined {
  const visit = analysis?.current;
  if (
    !analysis ||
    !visit?.open ||
    analysis.to !== analysis.today ||
    analysis.end - visit.end <= 0 ||
    !analysis.spans.some(
      (span) =>
        span.type === "unknown" &&
        span.start === visit.end &&
        span.end === analysis.end,
    )
  )
    return undefined;
  return visit;
}
export function isTrailingUnknown(
  item: TimelineItem,
  visit: Visit,
  end: number,
) {
  return (
    item.type === "unknown" &&
    item.start === visit.end &&
    item.end > item.start &&
    Math.abs(item.end - end) <= 60_000
  );
}
export function canCreateZoneAt(
  point: { lat: number | null; lon: number | null },
  zones: readonly Zone[],
) {
  const { lat, lon } = point;
  if (
    lat === null ||
    lon === null ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lon)
  )
    return false;
  const rad = Math.PI / 180;
  return !zones.some((zone) => {
    if (!zone.enabled) return false;
    const hav =
      Math.sin(((zone.lat - lat) * rad) / 2) ** 2 +
      Math.cos(lat * rad) *
        Math.cos(zone.lat * rad) *
        Math.sin(((zone.lon - lon) * rad) / 2) ** 2;
    return 2 * 6371000 * Math.asin(Math.sqrt(Math.min(1, hav))) <= zone.radius;
  });
}

export function locationSegmentLabel(span: Span, filtered = false) {
  if (span.type === "movement") {
    if (span.area && span.destination)
      return span.area.name + " → " + span.destination.name;
    return span.area ? "Moving within " + span.area.name : "Estimated movement";
  }
  if (span.type === "unclassified")
    return span.area
      ? "Unassigned location in " + span.area.name
      : "Unclassified location";
  if (span.type === "uncertain") return "Insufficient location evidence";
  return filtered ? "No data or outside filters" : "No location data";
}

export function segmentDuration(ms: number) {
  return ms > 0 && ms < 60_000 ? "<1 min" : duration(ms);
}
export function segmentEvidence(span: Span) {
  return span.reconstructedMilliseconds
    ? segmentDuration(span.reconstructedMilliseconds) + " reconstructed"
    : span.type === "movement"
      ? "Estimated movement"
      : "";
}

export type HistoryDeletion =
  { all: true } | { all: false; from: string; to: string };
