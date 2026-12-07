import { distance, minute, type Event, type Zone } from "./model.js";

export const inferenceGap = 30 * minute;
export const explicitGap = 24 * 60 * minute;
export const dwell = 4 * minute;
const tripGap = 120 * minute;
export type Visit = { start: number; end: number; zoneId: string; deviceId: string; method: "confirmed" | "inferred"; open: boolean };
export type Trip = { start: number; end: number; from: string; to: string; commute: boolean };
type Position = { lat: number; lon: number };

export function reliable(event: Event): (Event & Position) | null {
  return event.lat !== null && event.lon !== null && event.accuracy !== null && event.accuracy <= 100
    ? event as Event & Position : null;
}

export function geographicZone(event: Event, zones: Zone[], current?: string) {
  const fix = reliable(event);
  if (!fix) return undefined;
  const matches = [];
  for (const zone of zones) {
    const meters = distance(zone, fix);
    const uncertainty = Math.max(5, fix.accuracy!);
    if (uncertainty > Math.min(100, zone.radius * .65)) continue;
    if (zone.id === current && meters - uncertainty <= zone.radius * 1.18) return zone;
    if (meters + uncertainty <= zone.radius) matches.push({ zone, meters });
  }
  return matches.sort((a, b) => a.zone.radius - b.zone.radius || a.meters - b.meters || a.zone.id.localeCompare(b.zone.id))[0]?.zone;
}

function matchTransition(event: Event, zones: Zone[], aliases: Map<string, string>) {
  const stable = zones.find(zone => zone.waypoint_stamp === event.waypoint_stamp && zone.waypoint_name === event.region);
  if (stable) return stable;
  if (event.region_id && aliases.has(event.region_id)) return zones.find(zone => zone.id === aliases.get(event.region_id!));
  return undefined;
}

export function deriveDevice(events: Event[], zones: Zone[], now: number): Visit[] {
  const ordered = events.filter(event => event.stamp <= now).sort((a, b) => a.stamp - b.stamp || a.id - b.id);
  const visits: Visit[] = [];
  const active = new Map<string, { start: number; evidence: number; outside: number | null }>();
  const aliases = new Map<string, string>();
  let inferred: { zone: Zone; start: number; last: number } | undefined;
  function flush(open = false) {
    if (inferred && inferred.last - inferred.start >= dwell)
      visits.push({ start: inferred.start, end: inferred.last, zoneId: inferred.zone.id, deviceId: ordered[0].device_id,
        method: "inferred", open: open && now - inferred.last <= inferenceGap });
    inferred = undefined;
  }
  for (const event of ordered) {
    if (event.kind === "waypoint") {
      const match = zones.find(zone => zone.waypoint_stamp === event.waypoint_stamp && zone.waypoint_name === event.region);
      if (match && event.region_id) aliases.set(event.region_id, match.id);
      continue;
    }
    const at = event.stamp;
    if (event.kind === "transition") {
      const zone = matchTransition(event, zones, aliases);
      if (!zone) continue;
      const previous = active.get(zone.id);
      if (event.transition === "enter") {
        if (previous && at - previous.start <= explicitGap && previous.outside === null) continue;
        if (previous && previous.evidence - previous.start >= dwell)
          visits.push({ start: previous.start, end: previous.evidence, zoneId: zone.id, deviceId: event.device_id, method: "inferred", open: false });
        active.set(zone.id, { start: at, evidence: at, outside: null });
      } else if (previous) {
        const confirmed = at - previous.start <= explicitGap && (previous.outside === null || at - previous.outside <= inferenceGap);
        const end = confirmed ? at : previous.evidence;
        if (end - previous.start >= dwell) visits.push({ start: previous.start, end, zoneId: zone.id, deviceId: event.device_id,
          method: confirmed ? "confirmed" : "inferred", open: false });
        active.delete(zone.id);
      }
      continue;
    }
    const fix = reliable(event);
    if (!fix) continue;
    const zone = geographicZone(event, zones, inferred?.zone.id);
    if (inferred && (at - inferred.last > inferenceGap || zone?.id !== inferred.zone.id)) flush();
    if (zone) {
      if (!inferred) inferred = { zone, start: at, last: at };
      else inferred.last = at;
    }
    for (const target of zones) {
      const state = active.get(target.id);
      if (!state || state.outside !== null || at - state.start > explicitGap) continue;
      const meters = distance(target, fix);
      if (meters + fix.accuracy! <= target.radius) state.evidence = at;
      if (meters - fix.accuracy! > target.radius * 1.18) state.outside = at;
    }
  }
  flush(true);
  for (const [zoneId, state] of active) {
    const open = state.outside === null && now - state.evidence <= inferenceGap;
    // An unpaired enter gives a current-place hint, but elapsed history stops at its last evidence.
    if (open || state.evidence - state.start >= dwell)
      visits.push({ start: state.start, end: state.evidence, zoneId, deviceId: ordered[0].device_id, method: "inferred", open });
  }
  return visits;
}

export function resolveOverlaps(visits: Visit[], zones: Zone[]): Visit[] {
  const size = new Map(zones.map(zone => [zone.id, zone.radius]));
  const priority = (a: Visit, b: Visit) => Number(b.method === "confirmed") - Number(a.method === "confirmed") ||
    size.get(a.zoneId)! - size.get(b.zoneId)! || a.zoneId.localeCompare(b.zoneId) || a.deviceId.localeCompare(b.deviceId);
  const edges = visits.flatMap(visit => visit.end > visit.start
    ? [{ at: visit.start, visit, start: true }, { at: visit.end, visit, start: false }] : []).sort((a, b) => a.at - b.at);
  const active = new Set<Visit>();
  const result: Visit[] = [];
  let previous: number | undefined;
  for (const edge of edges) {
    if (previous !== undefined && edge.at > previous && active.size) {
      const winner = [...active].sort(priority)[0];
      const last = result.at(-1);
      const open = winner.open && edge.at === winner.end;
      if (last && last.end === previous && last.zoneId === winner.zoneId && last.deviceId === winner.deviceId && last.method === winner.method) {
        last.end = edge.at;
        last.open = open;
      } else result.push({ ...winner, start: previous, end: edge.at, open });
    }
    previous = edge.at;
    if (edge.start) active.add(edge.visit);
    else active.delete(edge.visit);
  }
  return result;
}

export function observedLeg(a: Event, b: Event) {
  const first = reliable(a), last = reliable(b);
  const duration = b.stamp - a.stamp;
  if (!first || !last || a.device_id !== b.device_id || duration <= 0 || duration > 15 * minute) return null;
  const meters = distance(first, last);
  if (meters > duration / 1000 * 50) return null;
  return meters <= Math.max(20, first.accuracy! + last.accuracy!) ? 0 : meters;
}

export function tripsFrom(visits: Visit[], byDevice: Map<string, Event[]>, zones: Zone[]) {
  const trips: Trip[] = [];
  const commuting = new Set(zones.filter(zone => zone.commute).map(zone => zone.id));
  const home = new Set(zones.filter(zone => zone.category === "Home").map(zone => zone.id));
  const cursor = new Map<string, number>();
  for (let index = 1; index < visits.length; index++) {
    const from = visits[index - 1], to = visits[index];
    const elapsed = to.start - from.end;
    if (elapsed < minute || elapsed > tripGap || from.zoneId === to.zoneId || from.deviceId !== to.deviceId) continue;
    const events = byDevice.get(from.deviceId) ?? [];
    let ix = cursor.get(from.deviceId) ?? 0;
    while (ix < events.length && events[ix].stamp < from.end) ix++;
    cursor.set(from.deviceId, ix);
    let prior: Event | undefined;
    let moving = false;
    for (; ix < events.length && events[ix].stamp <= to.start; ix++) {
      const point = events[ix];
      if (point.kind !== "location" || !reliable(point)) continue;
      if ((prior && (observedLeg(prior, point) ?? 0) >= 60) || (point.velocity ?? 0) >= 8) moving = true;
      prior = point;
    }
    if (moving) trips.push({ start: from.end, end: to.start, from: from.zoneId, to: to.zoneId,
      commute: (home.has(from.zoneId) && commuting.has(to.zoneId)) || (home.has(to.zoneId) && commuting.has(from.zoneId)) });
  }
  return trips;
}
