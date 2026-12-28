import {
  distance,
  minute,
  defaultReconstruction,
  type Reconstruction,
  type Event,
  type Zone,
} from "./model.js";

export const inferenceGap = 30 * minute;
export const explicitGap = 24 * 60 * minute;
export const dwell = 4 * minute;
const tripGap = 120 * minute;
const duplicateTransitionGap = 10_000;
export type Interval = { start: number; end: number };
export type Visit = Interval & {
  zoneId: string;
  deviceId: string;
  method: "confirmed" | "inferred";
  open: boolean;
  reconstructed: Interval[];
};
export function clipReconstruction(
  intervals: Interval[],
  start: number,
  end: number,
) {
  return intervals
    .map((interval) => ({
      start: Math.max(start, interval.start),
      end: Math.min(end, interval.end),
    }))
    .filter((interval) => interval.end > interval.start);
}
export function crossesDeletion(
  ranges: Interval[],
  start: number,
  end: number,
) {
  return ranges.some((range) => range.start < end && range.end > start);
}
function extendEvidence(
  gaps: Interval[],
  last: number,
  at: number,
  weak = false,
) {
  if (at > last && (weak || at - last > inferenceGap))
    gaps.push({ start: last, end: at });
}
export type Trip = {
  start: number;
  end: number;
  from: string;
  to: string;
  commute: boolean;
  /** Too slow for the distance: probably includes a stop nobody recorded. */
  doubtful?: true;
};
type Position = { lat: number; lon: number };

export function reliable(event: Event): (Event & Position) | null {
  return event.lat !== null &&
    event.lon !== null &&
    event.accuracy !== null &&
    event.accuracy >= 0 &&
    event.accuracy <= 100
    ? (event as Event & Position)
    : null;
}

export function geographicZone(event: Event, zones: Zone[], current?: string) {
  const fix = reliable(event);
  if (!fix) return undefined;
  const matches = [];
  for (const zone of zones) {
    const meters = distance(zone, fix);
    const uncertainty = Math.max(5, fix.accuracy!);
    if (uncertainty > Math.min(100, zone.radius * 0.65)) continue;
    if (zone.id === current && meters - uncertainty <= zone.radius * 1.18)
      return zone;
    if (meters + uncertainty <= zone.radius) matches.push({ zone, meters });
  }
  return matches.sort(
    (a, b) =>
      a.zone.radius - b.zone.radius ||
      a.meters - b.meters ||
      a.zone.id.localeCompare(b.zone.id),
  )[0]?.zone;
}

function matchTransition(
  event: Event,
  zones: Zone[],
  aliases: Map<string, string>,
) {
  const stable = zones.find(
    (zone) =>
      zone.waypoint_stamp === event.waypoint_stamp &&
      zone.waypoint_name === event.region,
  );
  if (stable) return stable;
  if (event.region_id && aliases.has(event.region_id))
    return zones.find((zone) => zone.id === aliases.get(event.region_id!));
  return undefined;
}

export function deriveDevice(
  events: Event[],
  zones: Zone[],
  now: number,
  config: Reconstruction = defaultReconstruction,
  deleted: Interval[] = [],
): Visit[] {
  const ordered = events
    .filter((event) => event.stamp <= now)
    .sort((a, b) => a.stamp - b.stamp || a.id - b.id);
  const visits: Visit[] = [];
  const active = new Map<
    string,
    {
      start: number;
      evidence: number;
      outside: number | null;
      gaps: Interval[];
      weak?: boolean;
    }
  >();
  const bridge = config.bridgeMinutes * minute,
    ongoing = config.ongoingMinutes * minute,
    geofence = config.geofenceHours * 60 * minute;
  let priorStamp: number | undefined;
  const aliases = new Map<string, string>();
  const lastTransition = new Map<
    string,
    { at: number; direction: Event["transition"] }
  >();
  let inferred:
    | {
        zone: Zone;
        start: number;
        last: number;
        gaps: Interval[];
        weak?: boolean;
        shortcutDerived?: boolean;
      }
    | undefined;
  let shortcutCandidate:
    { zoneId: string; start: number; last: number } | undefined;
  function flush(open = false) {
    if (inferred && inferred.last - inferred.start >= dwell)
      visits.push({
        start: inferred.start,
        end: inferred.last,
        zoneId: inferred.zone.id,
        deviceId: ordered[0].device_id,
        method: "inferred",
        open: open && ongoing > 0 && now - inferred.last <= ongoing,
        reconstructed: inferred.gaps,
      });
    inferred = undefined;
  }
  function closeActive(
    zoneId: string,
    state: { start: number; evidence: number; gaps: Interval[] },
    deviceId: string,
  ) {
    if (state.evidence - state.start >= dwell)
      visits.push({
        start: state.start,
        end: state.evidence,
        zoneId,
        deviceId,
        method: "inferred",
        open: false,
        reconstructed: state.gaps,
      });
  }
  for (const event of ordered) {
    if (
      priorStamp !== undefined &&
      crossesDeletion(deleted, priorStamp, event.stamp)
    ) {
      flush();
      for (const [zoneId, state] of active)
        closeActive(zoneId, state, event.device_id);
      active.clear();
      shortcutCandidate = undefined;
      lastTransition.clear();
    }
    priorStamp = event.stamp;
    if (event.kind === "waypoint") {
      const match = zones.find(
        (zone) =>
          zone.waypoint_stamp === event.waypoint_stamp &&
          zone.waypoint_name === event.region,
      );
      if (match && event.region_id) aliases.set(event.region_id, match.id);
      continue;
    }
    const at = event.stamp;
    if (event.kind === "transition") {
      const zone = matchTransition(event, zones, aliases);
      if (
        !zone ||
        (event.transition !== "enter" && event.transition !== "leave")
      )
        continue;
      const last = lastTransition.get(zone.id);
      // OwnTracks can send the same transition twice with slightly different timestamps.
      // Keep the first boundary, unless an opposite transition has intervened.
      if (
        last?.direction === event.transition &&
        at - last.at <= duplicateTransitionGap
      )
        continue;
      lastTransition.set(zone.id, { at, direction: event.transition });
      shortcutCandidate = undefined;
      const previous = active.get(zone.id);
      // Even without a matching enter, a real exit can close an existing GPS stay.
      // Do not infer a long unobserved stay from a lone exit: use the shorter of the
      // configured bridge and the normal 30-minute inference window.
      if (event.transition === "leave" && inferred?.zone.id === zone.id) {
        if (
          at - inferred.last <= Math.min(bridge, inferenceGap) &&
          !crossesDeletion(deleted, inferred.last, at)
        ) {
          extendEvidence(inferred.gaps, inferred.last, at, true);
          inferred.last = at;
        }
        flush();
      } else if (
        event.transition === "enter" &&
        inferred &&
        (inferred.zone.id !== zone.id || !previous || previous.outside !== null)
      )
        flush();
      if (event.transition === "enter") {
        for (const target of zones) {
          const state = active.get(target.id);
          if (
            state &&
            target.id !== zone.id &&
            state.outside === null &&
            distance(target, zone) > target.radius + zone.radius
          )
            state.outside = at;
        }
        if (
          previous &&
          at - previous.start <= geofence &&
          previous.outside === null
        )
          continue;
        if (previous) closeActive(zone.id, previous, event.device_id);
        active.set(zone.id, {
          start: at,
          evidence: at,
          outside: null,
          gaps: [],
        });
      } else if (previous) {
        const confirmed =
          at - previous.start <= geofence &&
          (previous.outside === null || at - previous.outside <= inferenceGap);
        const end = confirmed ? at : previous.evidence;
        if (end - previous.start >= dwell)
          visits.push({
            start: previous.start,
            end,
            zoneId: zone.id,
            deviceId: event.device_id,
            method: confirmed ? "confirmed" : "inferred",
            open: false,
            reconstructed: confirmed ? [] : previous.gaps,
          });
        active.delete(zone.id);
      }
      continue;
    }
    const fix = reliable(event);
    if (!fix) {
      if (
        event.kind !== "location" ||
        event.sourceKind !== "shortcut" ||
        event.accuracy !== null ||
        event.lat === null ||
        event.lon === null
      )
        continue;
      const position = { lat: event.lat, lon: event.lon };
      const matches = zones.filter(
        (zone) => distance(zone, position) <= zone.radius / 2,
      );
      const target = matches.length === 1 ? matches[0] : undefined;
      if (
        inferred?.shortcutDerived &&
        distance(inferred.zone, position) > inferred.zone.radius * 1.18
      )
        flush();
      const boundary = target && lastTransition.get(target.id);
      if (
        !target ||
        (boundary?.direction === "leave" &&
          at - boundary.at <= duplicateTransitionGap)
      ) {
        shortcutCandidate = undefined;
        continue;
      }
      const state = active.get(target.id);
      const supportsGeofence =
        state &&
        state.outside === null &&
        at - state.start <= geofence &&
        at - state.evidence <= bridge;
      const supportsVisit =
        inferred &&
        inferred.zone.id === target.id &&
        at - inferred.last <= bridge
          ? inferred
          : undefined;
      if (supportsVisit) {
        extendEvidence(supportsVisit.gaps, supportsVisit.last, at, true);
        supportsVisit.last = at;
        supportsVisit.weak = true;
      }
      if (supportsGeofence) {
        extendEvidence(state.gaps, state.evidence, at, true);
        state.evidence = at;
        state.weak = true;
      }
      if (supportsVisit || supportsGeofence) shortcutCandidate = undefined;
      else {
        // Repeated fixes in the unique inner half establish only reconstructed time.
        if (
          shortcutCandidate?.zoneId !== target.id ||
          at - shortcutCandidate.last > bridge
        )
          shortcutCandidate = { zoneId: target.id, start: at, last: at };
        shortcutCandidate.last = at;
        if (at - shortcutCandidate.start >= dwell) {
          flush();
          inferred = {
            zone: target,
            start: shortcutCandidate.start,
            last: at,
            gaps: [{ start: shortcutCandidate.start, end: at }],
            weak: true,
            shortcutDerived: true,
          };
          shortcutCandidate = undefined;
        }
      }
      continue;
    }
    shortcutCandidate = undefined;
    const candidate = geographicZone(event, zones, inferred?.zone.id);
    const boundary = candidate && lastTransition.get(candidate.id);
    // A companion GPS report at an exit can still contain the old in-zone
    // coordinates. It must not immediately reopen the just-closed stay.
    const zone =
      boundary?.direction === "leave" &&
      at - boundary.at <= duplicateTransitionGap
        ? undefined
        : candidate;
    if (
      inferred &&
      (at - inferred.last > bridge || zone?.id !== inferred.zone.id)
    )
      flush();
    if (zone) {
      if (!inferred) inferred = { zone, start: at, last: at, gaps: [] };
      else {
        extendEvidence(inferred.gaps, inferred.last, at, inferred.weak);
        inferred.last = at;
        inferred.weak = false;
        inferred.shortcutDerived = false;
      }
    }
    for (const target of zones) {
      const state = active.get(target.id);
      if (!state || state.outside !== null || at - state.start > geofence)
        continue;
      const meters = distance(target, fix);
      if (meters + fix.accuracy! <= target.radius) {
        extendEvidence(state.gaps, state.evidence, at, state.weak);
        state.evidence = at;
        state.weak = false;
      }
      if (meters - fix.accuracy! > target.radius * 1.18) state.outside = at;
    }
  }
  const afterDeletion =
    priorStamp !== undefined && crossesDeletion(deleted, priorStamp, now);
  flush(!afterDeletion);
  for (const [zoneId, state] of active) {
    const open =
      !afterDeletion &&
      ongoing > 0 &&
      state.outside === null &&
      now - state.evidence <= ongoing &&
      now - state.start <= geofence;
    // An unpaired enter gives a current-place hint, but elapsed history stops at its last evidence.
    if (open || state.evidence - state.start >= dwell)
      visits.push({
        start: state.start,
        end: state.evidence,
        zoneId,
        deviceId: ordered[0].device_id,
        method: "inferred",
        open,
        reconstructed: state.gaps,
      });
  }
  return visits;
}

export function resolveOverlaps(visits: Visit[], zones: Zone[]): Visit[] {
  const size = new Map(zones.map((zone) => [zone.id, zone.radius]));
  const priority = (a: Visit, b: Visit) =>
    Number(b.method === "confirmed") - Number(a.method === "confirmed") ||
    size.get(a.zoneId)! - size.get(b.zoneId)! ||
    a.zoneId.localeCompare(b.zoneId) ||
    a.deviceId.localeCompare(b.deviceId);
  type Edge = { at: number; visit: Visit; start: boolean | null };
  const edges: Edge[] = visits
    .flatMap((visit) =>
      visit.end > visit.start
        ? [
            { at: visit.start, visit, start: true },
            { at: visit.end, visit, start: false },
            ...visit.reconstructed.flatMap((gap) => [
              { at: gap.start, visit, start: null },
              { at: gap.end, visit, start: null },
            ]),
          ]
        : [],
    )
    .sort((a, b) => a.at - b.at);
  const active = new Set<Visit>();
  const result: Visit[] = [];
  let previous: number | undefined;
  for (const edge of edges) {
    if (previous !== undefined && edge.at > previous && active.size) {
      const at = previous;
      const isGap = (visit: Visit) =>
        visit.reconstructed.some((gap) => gap.start <= at && gap.end > at);
      const winner = [...active].sort(
        (a, b) => Number(isGap(a)) - Number(isGap(b)) || priority(a, b),
      )[0];
      const last = result.at(-1);
      const open = winner.open && edge.at === winner.end;
      if (
        last &&
        last.end === previous &&
        last.zoneId === winner.zoneId &&
        last.deviceId === winner.deviceId &&
        last.method === winner.method
      ) {
        for (const gap of clipReconstruction(
          winner.reconstructed,
          previous,
          edge.at,
        )) {
          const prior = last.reconstructed.at(-1);
          if (prior?.end === gap.start) prior.end = gap.end;
          else last.reconstructed.push(gap);
        }
        last.end = edge.at;
        last.open = open;
      } else
        result.push({
          ...winner,
          start: previous,
          end: edge.at,
          open,
          reconstructed: clipReconstruction(
            winner.reconstructed,
            previous,
            edge.at,
          ),
        });
    }
    previous = edge.at;
    if (edge.start) active.add(edge.visit);
    else if (edge.start === false) active.delete(edge.visit);
  }
  return result;
}

export function observedLeg(a: Event, b: Event) {
  const first = reliable(a),
    last = reliable(b);
  const duration = b.stamp - a.stamp;
  if (
    !first ||
    !last ||
    a.device_id !== b.device_id ||
    duration <= 0 ||
    duration > 15 * minute
  )
    return null;
  const meters = distance(first, last);
  if (meters > (duration / 1000) * 50) return null;
  return meters <= Math.max(20, first.accuracy! + last.accuracy!) ? 0 : meters;
}

const walkingMeters = 5000 / (60 * minute);
const travelSlack = 15 * minute;
/**
 * Leaving one zone and entering another only proves when the journey began and
 * ended. If even walking would have been much faster, the time in between was
 * not all travel.
 */
function slowerThanWalking(elapsed: number, from: Zone, to: Zone) {
  const meters = distance(from, to) - from.radius - to.radius;
  return elapsed > meters / walkingMeters + travelSlack;
}

export function tripsFrom(
  visits: Visit[],
  byDevice: Map<string, Event[]>,
  zones: Zone[],
) {
  const trips: Trip[] = [];
  const commuting = new Set(
    zones.filter((zone) => zone.commute).map((zone) => zone.id),
  );
  const home = new Set(
    zones.filter((zone) => zone.category === "Home").map((zone) => zone.id),
  );
  const cursor = new Map<string, number>();
  const zoneById = new Map(zones.map((zone) => [zone.id, zone]));
  const aliasesByDevice = new Map<string, Map<string, string>>();
  for (const [device, events] of byDevice) {
    const aliases = new Map<string, string>();
    for (const event of events) {
      if (event.kind !== "waypoint" || !event.region_id) continue;
      const zone = zones.find(
        (zone) =>
          zone.waypoint_stamp === event.waypoint_stamp &&
          zone.waypoint_name === event.region,
      );
      if (zone) aliases.set(event.region_id, zone.id);
    }
    aliasesByDevice.set(device, aliases);
  }
  for (let index = 1; index < visits.length; index++) {
    const from = visits[index - 1],
      to = visits[index];
    const elapsed = to.start - from.end;
    if (
      elapsed <= 0 ||
      elapsed > tripGap ||
      from.zoneId === to.zoneId ||
      from.deviceId !== to.deviceId
    )
      continue;
    const events = byDevice.get(from.deviceId) ?? [];
    const aliases =
      aliasesByDevice.get(from.deviceId) ?? new Map<string, string>();
    let ix = cursor.get(from.deviceId) ?? 0;
    while (ix < events.length && events[ix].stamp < from.end) ix++;
    cursor.set(from.deviceId, ix);
    let prior: Event | undefined;
    let exit = false,
      enter = false;
    const movement: Interval[] = [];
    for (; ix < events.length && events[ix].stamp <= to.start; ix++) {
      const point = events[ix];
      if (point.kind === "transition") {
        const zone = matchTransition(point, zones, aliases);
        if (
          point.transition === "leave" &&
          point.stamp === from.end &&
          zone?.id === from.zoneId
        )
          exit = true;
        if (
          point.transition === "enter" &&
          point.stamp === to.start &&
          zone?.id === to.zoneId
        )
          enter = true;
      }
      if (
        (point.kind !== "location" && point.kind !== "transition") ||
        !reliable(point)
      )
        continue;
      if (prior) {
        const leg = observedLeg(prior, point);
        if (
          leg !== null &&
          (leg >= 60 ||
            (leg > 0 &&
              Math.max(prior.velocity ?? 0, point.velocity ?? 0) >= 8))
        ) {
          const last = movement.at(-1);
          if (last?.end === prior.stamp) last.end = point.stamp;
          else movement.push({ start: prior.stamp, end: point.stamp });
        }
      }
      prior = point;
    }
    const a = zoneById.get(from.zoneId),
      b = zoneById.get(to.zoneId);
    // Matched boundaries between disjoint zones establish a trip interval
    // even if Significant mode has no intermediate GPS measurements.
    const bounded =
      exit && enter && a && b && distance(a, b) > a.radius + b.radius;
    // Without both boundaries, count only the strongest continuous observed
    // movement interval. Sparse, unobserved time remains unknown.
    const interval = bounded
      ? { start: from.end, end: to.start }
      : movement.sort(
          (a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start,
        )[0];
    if (interval && (bounded || interval.end - interval.start >= minute))
      trips.push({
        ...interval,
        from: from.zoneId,
        to: to.zoneId,
        commute:
          (home.has(from.zoneId) && commuting.has(to.zoneId)) ||
          (home.has(to.zoneId) && commuting.has(from.zoneId)),
        ...(bounded &&
          slowerThanWalking(elapsed, a, b) && { doubtful: true as const }),
      });
  }
  return trips;
}
