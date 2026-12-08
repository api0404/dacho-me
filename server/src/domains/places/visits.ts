import { distance, minute, defaultReconstruction, type Reconstruction, type Event, type Zone } from "./model.js";

export const inferenceGap = 30 * minute;
export const explicitGap = 24 * 60 * minute;
export const dwell = 4 * minute;
const tripGap = 120 * minute;
export type Interval = { start: number; end: number };
export type Visit = Interval & { zoneId: string; deviceId: string; method: "confirmed" | "inferred"; open: boolean; reconstructed: Interval[] };
export function clipReconstruction(intervals: Interval[], start: number, end: number) {
  return intervals.map(interval => ({ start: Math.max(start, interval.start), end: Math.min(end, interval.end) })).filter(interval => interval.end > interval.start);
}
export function crossesDeletion(ranges: Interval[], start: number, end: number) {
  return ranges.some(range => range.start < end && range.end > start);
}
function extendEvidence(gaps: Interval[], last: number, at: number, weak = false) {
  if (at > last && (weak || at - last > inferenceGap)) gaps.push({ start: last, end: at });
}
export type Trip = { start: number; end: number; from: string; to: string; commute: boolean };
type Position = { lat: number; lon: number };

export function reliable(event: Event): (Event & Position) | null {
  return event.lat !== null && event.lon !== null && event.accuracy !== null && event.accuracy >= 0 && event.accuracy <= 100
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

export function deriveDevice(events: Event[], zones: Zone[], now: number, config: Reconstruction = defaultReconstruction, deleted: Interval[] = []): Visit[] {
  const ordered = events.filter(event => event.stamp <= now).sort((a, b) => a.stamp - b.stamp || a.id - b.id);
  const visits: Visit[] = [];
  const active = new Map<string, { start: number; evidence: number; outside: number | null; gaps: Interval[]; weak?: boolean }>();
  const bridge = config.bridgeMinutes * minute, ongoing = config.ongoingMinutes * minute, geofence = config.geofenceHours * 60 * minute;
  let priorStamp: number | undefined;
  const aliases = new Map<string, string>();
  let inferred: { zone: Zone; start: number; last: number; gaps: Interval[]; weak?: boolean } | undefined;
  function flush(open = false) {
    if (inferred && inferred.last - inferred.start >= dwell)
      visits.push({ start: inferred.start, end: inferred.last, zoneId: inferred.zone.id, deviceId: ordered[0].device_id,
        method: "inferred", open: open && ongoing > 0 && now - inferred.last <= ongoing, reconstructed: inferred.gaps });
    inferred = undefined;
  }
  function closeActive(zoneId: string, state: { start: number; evidence: number; gaps: Interval[] }, deviceId: string) {
    if (state.evidence - state.start >= dwell)
      visits.push({ start: state.start, end: state.evidence, zoneId, deviceId, method: "inferred", open: false, reconstructed: state.gaps });
  }
  for (const event of ordered) {
    if (priorStamp !== undefined && crossesDeletion(deleted, priorStamp, event.stamp)) {
      flush();
      for (const [zoneId, state] of active) closeActive(zoneId, state, event.device_id);
      active.clear();
    }
    priorStamp = event.stamp;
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
      // A matched exit or a new arrival is a boundary even without GPS.
      if (inferred && (event.transition === "leave" && inferred.zone.id === zone.id ||
          event.transition === "enter" && (inferred.zone.id !== zone.id || !previous || previous.outside !== null))) flush();
      if (event.transition === "enter") {
        for (const target of zones) {
          const state = active.get(target.id);
          if (state && target.id !== zone.id && state.outside === null && distance(target, zone) > target.radius + zone.radius)
            state.outside = at;
        }
        if (previous && at - previous.start <= geofence && previous.outside === null) continue;
        if (previous) closeActive(zone.id, previous, event.device_id);
        active.set(zone.id, { start: at, evidence: at, outside: null, gaps: [] });
      } else if (previous) {
        const confirmed = at - previous.start <= geofence && (previous.outside === null || at - previous.outside <= inferenceGap);
        const end = confirmed ? at : previous.evidence;
        if (end - previous.start >= dwell) visits.push({ start: previous.start, end, zoneId: zone.id, deviceId: event.device_id,
          method: confirmed ? "confirmed" : "inferred", open: false, reconstructed: confirmed ? [] : previous.gaps });
        active.delete(zone.id);
      }
      continue;
    }
    const fix = reliable(event);
    if (!fix) {
      // A shortcut without accuracy is only supporting evidence for an existing stay.
      // Require a uniquely matching inner half of a zone; never fabricate accuracy or a new arrival.
      if (event.kind !== "location" || event.sourceKind !== "shortcut" || event.accuracy !== null ||
          event.lat === null || event.lon === null) continue;
      const position = { lat: event.lat, lon: event.lon };
      const matches = zones.filter(zone => distance(zone, position) <= zone.radius / 2);
      if (matches.length !== 1) continue;
      const target = matches[0];
      if (inferred && inferred.zone.id === target.id && at - inferred.last <= bridge) {
        extendEvidence(inferred.gaps, inferred.last, at, true);
        inferred.last = at; inferred.weak = true;
      }
      const state = active.get(target.id);
      if (state && state.outside === null && at - state.start <= geofence && at - state.evidence <= bridge) {
        extendEvidence(state.gaps, state.evidence, at, true);
        state.evidence = at; state.weak = true;
      }
      continue;
    }
    const zone = geographicZone(event, zones, inferred?.zone.id);
    if (inferred && (at - inferred.last > bridge || zone?.id !== inferred.zone.id)) flush();
    if (zone) {
      if (!inferred) inferred = { zone, start: at, last: at, gaps: [] };
      else { extendEvidence(inferred.gaps, inferred.last, at, inferred.weak); inferred.last = at; inferred.weak = false; }
    }
    for (const target of zones) {
      const state = active.get(target.id);
      if (!state || state.outside !== null || at - state.start > geofence) continue;
      const meters = distance(target, fix);
      if (meters + fix.accuracy! <= target.radius) { extendEvidence(state.gaps, state.evidence, at, state.weak); state.evidence = at; state.weak = false; }
      if (meters - fix.accuracy! > target.radius * 1.18) state.outside = at;
    }
  }
  const afterDeletion = priorStamp !== undefined && crossesDeletion(deleted, priorStamp, now);
  flush(!afterDeletion);
  for (const [zoneId, state] of active) {
    const open = !afterDeletion && ongoing > 0 && state.outside === null && now - state.evidence <= ongoing && now - state.start <= geofence;
    // An unpaired enter gives a current-place hint, but elapsed history stops at its last evidence.
    if (open || state.evidence - state.start >= dwell)
      visits.push({ start: state.start, end: state.evidence, zoneId, deviceId: ordered[0].device_id, method: "inferred", open, reconstructed: state.gaps });
  }
  return visits;
}

export function resolveOverlaps(visits: Visit[], zones: Zone[]): Visit[] {
  const size = new Map(zones.map(zone => [zone.id, zone.radius]));
  const priority = (a: Visit, b: Visit) => Number(b.method === "confirmed") - Number(a.method === "confirmed") ||
    size.get(a.zoneId)! - size.get(b.zoneId)! || a.zoneId.localeCompare(b.zoneId) || a.deviceId.localeCompare(b.deviceId);
  type Edge = { at: number; visit: Visit; start: boolean | null };
  const edges: Edge[] = visits.flatMap(visit => visit.end > visit.start
    ? [{ at: visit.start, visit, start: true }, { at: visit.end, visit, start: false },
      ...visit.reconstructed.flatMap(gap => [{ at: gap.start, visit, start: null }, { at: gap.end, visit, start: null }])] : []).sort((a, b) => a.at - b.at);
  const active = new Set<Visit>();
  const result: Visit[] = [];
  let previous: number | undefined;
  for (const edge of edges) {
    if (previous !== undefined && edge.at > previous && active.size) {
      const at = previous;
      const isGap = (visit: Visit) => visit.reconstructed.some(gap => gap.start <= at && gap.end > at);
      const winner = [...active].sort((a, b) => Number(isGap(a)) - Number(isGap(b)) || priority(a, b))[0];
      const last = result.at(-1);
      const open = winner.open && edge.at === winner.end;
      if (last && last.end === previous && last.zoneId === winner.zoneId && last.deviceId === winner.deviceId && last.method === winner.method) {
        for (const gap of clipReconstruction(winner.reconstructed, previous, edge.at)) {
          const prior = last.reconstructed.at(-1);
          if (prior?.end === gap.start) prior.end = gap.end;
          else last.reconstructed.push(gap);
        }
        last.end = edge.at;
        last.open = open;
      } else result.push({ ...winner, start: previous, end: edge.at, open, reconstructed: clipReconstruction(winner.reconstructed, previous, edge.at) });
    }
    previous = edge.at;
    if (edge.start) active.add(edge.visit);
    else if (edge.start === false) active.delete(edge.visit);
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
