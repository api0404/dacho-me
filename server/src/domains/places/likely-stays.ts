import { clipSegment, type LocationSegment } from "./location-segments.js";
import { distance, minute, type Event, type Zone } from "./model.js";
import type { Coverage } from "./timeline.js";
import type { Interval, Visit } from "./visits.js";

/** Fixes too weak for a visit that all fit one saved place. */
export type LikelyStay = Interval & {
  zoneId: string;
  samples: number;
  /** Nothing since then speaks against still being there. */
  latest?: true;
};

const noise = 5 * minute;
/** Coarser fixes fit almost any place nearby, so they say nothing. */
const maxAccuracy = 250;
/** Shortcut points carry no accuracy. */
const assumedAccuracy = 50;
/** A report sent with an exit can still hold the old position. */
const staleAfterExit = 10_000;

/** The places a fix fits, or nothing if it is too coarse to tell. */
function fittingZones(event: Event, zones: Zone[]) {
  if (event.kind !== "location" || event.lat === null || event.lon === null)
    return undefined;
  const accuracy = event.accuracy ?? assumedAccuracy;
  if (accuracy < 0 || accuracy > maxAccuracy) return undefined;
  const fix = { lat: event.lat, lon: event.lon };
  return zones
    .filter((zone) => distance(zone, fix) <= zone.radius + accuracy)
    .map((zone) => zone.id);
}

type Group = Interval & { zones: string[]; samples: number; support: number };

/**
 * Finds stretches between visits where every usable fix fits one saved place.
 * They never count as time at places: they only say where someone probably was.
 */
export function likelyStays({
  streams,
  visits,
  travel,
  deleted,
  zones,
  bridge,
}: {
  streams: Map<string, Event[]>;
  visits: Visit[];
  travel: Interval[];
  deleted: Interval[];
  zones: Zone[];
  bridge: number;
}): LikelyStay[] {
  const events = [...streams.values()]
    .flat()
    .sort((a, b) => a.stamp - b.stamp || a.id - b.id);
  if (!events.length) return [];
  const crossed = new Set(
    events
      .filter((event) => event.kind === "transition")
      .map((event) => event.stamp),
  );
  const busy: (Interval & { visit?: Visit })[] = [
    ...visits.map((visit) => ({ start: visit.start, end: visit.end, visit })),
    ...travel.filter((item) => item.end - item.start >= noise),
    ...deleted,
  ].sort((a, b) => a.start - b.start);
  const result: LikelyStay[] = [];
  let index = 0;
  const scan = (start: number, end: number, before?: Visit, after?: Visit) => {
    // Crossing a zone boundary ends a stay, so it cannot simply have continued.
    let group: Group | undefined =
      before && !crossed.has(start)
        ? { start, end: start, zones: [before.zoneId], samples: 0, support: 1 }
        : undefined;
    let exit = crossed.has(start) ? start : -Infinity;
    const finish = (latest = false) => {
      if (
        group?.zones.length === 1 &&
        group.samples > 0 &&
        group.support > 1 &&
        group.end - group.start >= noise
      )
        result.push({
          start: group.start,
          end: group.end,
          zoneId: group.zones[0],
          samples: group.samples,
          ...(latest && { latest: true as const }),
        });
      group = undefined;
    };
    while (index < events.length && events[index].stamp <= start) index++;
    for (; index < events.length && events[index].stamp < end; index++) {
      const event = events[index];
      if (event.kind === "transition") {
        finish();
        exit = event.stamp;
        continue;
      }
      if (event.stamp - exit <= staleAfterExit) continue;
      const fitting = fittingZones(event, zones);
      if (!fitting) continue;
      const shared: string[] =
        group && event.stamp - group.end <= bridge
          ? group.zones.filter((id) => fitting.includes(id))
          : [];
      if (group && shared.length) {
        group.zones = shared;
        group.end = event.stamp;
        group.samples++;
        group.support++;
      } else {
        finish();
        if (fitting.length)
          group = {
            start: event.stamp,
            end: event.stamp,
            zones: fitting,
            samples: 1,
            support: 1,
          };
      }
    }
    if (
      group &&
      after &&
      !crossed.has(end) &&
      end - group.end <= bridge &&
      group.zones.includes(after.zoneId)
    ) {
      group.zones = [after.zoneId];
      group.end = end;
      group.support++;
    }
    finish(end === Infinity);
  };
  let at = -Infinity;
  let before: Visit | undefined;
  for (const item of busy) {
    if (item.start > at) scan(at, item.start, before, item.visit);
    if (item.end >= at) {
      at = item.end;
      before = item.visit;
    }
  }
  scan(at, Infinity, before);
  return result;
}

/** Marks time without a visit or journey that belongs to a likely stay. */
export function markLikely(spans: Coverage[], stays: LikelyStay[]): Coverage[] {
  if (!stays.length) return spans;
  const cut = (span: Coverage, start: number, end: number): Coverage => {
    if (start === span.start && end === span.end) return span;
    if (span.parts) return clipSegment(span as LocationSegment, start, end);
    return { ...span, start, end };
  };
  let first = 0;
  return spans.flatMap((span) => {
    if (span.type === "known" || span.type === "movement") return [span];
    while (first < stays.length && stays[first].end <= span.start) first++;
    const pieces: Coverage[] = [];
    let at = span.start;
    for (let i = first; i < stays.length && stays[i].start < span.end; i++) {
      const start = Math.max(at, stays[i].start),
        end = Math.min(span.end, stays[i].end);
      if (end <= start) continue;
      if (start > at) pieces.push(cut(span, at, start));
      pieces.push({
        ...cut(span, start, end),
        type: span.type === "unknown" ? "uncertain" : span.type,
        likelyZoneId: stays[i].zoneId,
      });
      at = end;
    }
    if (at < span.end) pieces.push(cut(span, at, span.end));
    return pieces;
  });
}
export const likelyDuration = (spans: Coverage[]) =>
  spans.reduce(
    (sum, span) => sum + (span.likelyZoneId ? span.end - span.start : 0),
    0,
  );
