import type { Event } from "./model.js";
import type { Area } from "./geography.js";
import {
  clipSegment,
  type LocationPart,
  type LocationSegment,
} from "./location-segments.js";
import type { Trip, Visit } from "./visits.js";

export type Span = { start: number; end: number };
export type Coverage = Span & {
  type: "known" | "movement" | "unknown" | "unclassified" | "uncertain";
  standalone?: boolean;
  area?: Area;
  destination?: Area;
  sampleCount?: number;
  parts?: LocationPart[];
  reconstructedMilliseconds?: number;
  zoneId?: string;
  /** Weak locations fit this place, without being enough for a visit. */
  likelyZoneId?: string;
  method?: Visit["method"];
  reconstructed?: boolean;
};
export function timeline(
  start: number,
  end: number,
  visits: Visit[],
  trips: Trip[],
  additional: LocationSegment[] = [],
  events: Event[] = [],
) {
  const items: Coverage[] = [
    ...visits.flatMap((visit) => {
      const blocks: Coverage[] = [];
      let cursor = visit.start;
      const add = (start: number, end: number, reconstructed: boolean) => {
        if (end > start)
          blocks.push({
            start,
            end,
            type: "known",
            zoneId: visit.zoneId,
            method: visit.method,
            ...(reconstructed && { reconstructed: true }),
          });
      };
      for (const gap of visit.reconstructed) {
        add(cursor, gap.start, false);
        add(gap.start, gap.end, true);
        cursor = gap.end;
      }
      add(cursor, visit.end, false);
      return blocks;
    }),
    ...trips.map((trip) => ({
      start: trip.start,
      end: trip.end,
      type: "movement" as const,
    })),
  ].sort((a, b) => a.start - b.start);
  const output: Coverage[] = [];
  let cursor = start;
  for (const item of items) {
    const from = Math.max(cursor, item.start),
      to = Math.min(end, item.end);
    if (to <= from) continue;
    if (from > cursor)
      output.push({ start: cursor, end: from, type: "unknown" });
    output.push({ ...item, start: from, end: to });
    cursor = to;
  }
  if (cursor < end) output.push({ start: cursor, end, type: "unknown" });
  // Overlay additional evidence only where no personal visit or zone trip exists.
  const enriched: Coverage[] = [];
  const stamps = events
    .filter((e) => e.kind === "location")
    .map((e) => e.stamp)
    .sort((a, b) => a - b);
  let index = 0,
    sampleIndex = 0;
  const gap = (from: number, to: number) => {
    if (to <= from) return;
    while (sampleIndex < stamps.length && stamps[sampleIndex] < from)
      sampleIndex++;
    const first = sampleIndex;
    while (sampleIndex < stamps.length && stamps[sampleIndex] < to)
      sampleIndex++;
    const sampleCount = sampleIndex - first;
    enriched.push({
      start: from,
      end: to,
      type: sampleCount ? "uncertain" : "unknown",
      ...(sampleCount && { sampleCount }),
    });
  };
  for (const block of output) {
    if (block.type !== "unknown") {
      enriched.push(block);
      continue;
    }
    let at = block.start;
    while (index < additional.length && additional[index].end <= at) index++;
    while (index < additional.length && additional[index].start < block.end) {
      const item = additional[index];
      const from = Math.max(at, item.start),
        to = Math.min(block.end, item.end);
      if (to > from) {
        gap(at, from);
        enriched.push(
          from === item.start && to === item.end
            ? item
            : clipSegment(item, from, to),
        );
        at = to;
      }
      if (item.end <= block.end) index++;
      else break;
    }
    gap(at, block.end);
  }
  return enriched;
}
