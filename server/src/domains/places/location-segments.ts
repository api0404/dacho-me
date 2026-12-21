import { distance, minute, type Event } from "./model.js";
import {
  crossesDeletion,
  observedLeg,
  reliable,
  type Interval,
} from "./visits.js";
import {
  localMunicipality,
  type Area,
  type MunicipalityLookup,
} from "./geography.js";

export type LocationPart = Interval & {
  type: "movement" | "unclassified" | "uncertain";
  area?: Area;
  destination?: Area;
  reconstructed?: boolean;
};
export type LocationSegment = LocationPart & {
  standalone: true;
  parts: LocationPart[];
  reconstructedMilliseconds: number;
};

const observedGap = 15 * minute;
const travelGap = 60 * minute;
const shortStop = 3 * minute;
const approach = 10 * minute;

function sameArea(a?: Area, b?: Area) {
  return a?.id === b?.id && a?.country === b?.country;
}
function endArea(part: LocationPart) {
  return part.destination ?? part.area;
}
function samePart(a: LocationPart, b: LocationPart) {
  return (
    a.type === b.type &&
    sameArea(a.area, b.area) &&
    sameArea(a.destination, b.destination) &&
    !!a.reconstructed === !!b.reconstructed
  );
}
function compactParts(parts: LocationPart[]) {
  const result: LocationPart[] = [];
  for (const part of parts) {
    const last = result.at(-1);
    if (last && last.end === part.start && samePart(last, part))
      last.end = part.end;
    else result.push({ ...part });
  }
  return result;
}
function summarize(parts: LocationPart[]): LocationSegment {
  const first = parts[0],
    last = parts[parts.length - 1];
  const type = parts.some((p) => p.type === "movement")
    ? "movement"
    : first.type;
  const area = first.area,
    destination = endArea(last);
  const reconstructedMilliseconds = parts.reduce(
    (sum, p) => sum + (p.reconstructed ? p.end - p.start : 0),
    0,
  );
  return {
    start: first.start,
    end: last.end,
    type,
    standalone: true,
    ...(area && destination && { area }),
    ...(type === "movement" &&
      area &&
      destination &&
      !sameArea(area, destination) && { destination }),
    parts: compactParts(parts),
    reconstructedMilliseconds,
    ...(reconstructedMilliseconds > 0 && { reconstructed: true }),
  };
}
export function clipSegment(
  segment: LocationSegment,
  start: number,
  end: number,
) {
  // A clipped cross-municipality leg has no proven location at its new boundary.
  const parts = segment.parts.flatMap((part) => {
    const a = Math.max(start, part.start),
      b = Math.min(end, part.end);
    if (b <= a) return [];
    const { area, destination, ...rest } = part;
    if (destination && (a !== part.start || b !== part.end))
      return [{ ...rest, start: a, end: b }];
    return [{ ...part, start: a, end: b }];
  });
  return summarize(parts);
}
function connected(a: LocationPart, b: LocationPart) {
  return a.end === b.start && sameArea(endArea(a), b.area);
}

// Consolidate only evidence from a single device. Keep the original subintervals
// for disclosure and coverage; do not promote a short stop to an observed leg.
export function consolidateLocationParts(
  input: LocationPart[],
): LocationSegment[] {
  const parts = compactParts(input);
  const result: LocationSegment[] = [];
  let group: LocationPart[] = [];
  const flush = () => {
    if (group.length) result.push(summarize(group));
    group = [];
  };
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i],
      previous = group.at(-1),
      next = parts[i + 1];
    if (!previous) {
      group.push(part);
      continue;
    }
    if (!connected(previous, part)) {
      flush();
      group.push(part);
      continue;
    }
    const groupSummary = summarize(group);
    if (
      part.type === "unclassified" &&
      groupSummary.type === "movement" &&
      part.end - part.start <= shortStop &&
      next?.type === "movement" &&
      connected(part, next)
    ) {
      group.push(part);
      continue;
    }
    if (part.type === "movement" && groupSummary.type === "movement") {
      const cross = !!groupSummary.destination;
      const nextCross = !!part.destination;
      const localContinuation = !cross && !nextCross;
      const departure =
        !cross &&
        nextCross &&
        groupSummary.end - groupSummary.start <= approach;
      const through = cross && nextCross;
      const transfer =
        cross &&
        !nextCross &&
        part.end - part.start <= shortStop &&
        next?.type === "movement" &&
        !!next.destination &&
        connected(part, next);
      if (localContinuation || departure || through || transfer) {
        group.push(part);
        continue;
      }
    }
    if (
      groupSummary.type === part.type &&
      part.type !== "movement" &&
      samePart(previous, part)
    ) {
      group.push(part);
      continue;
    }
    flush();
    group.push(part);
  }
  flush();
  return result;
}

function streamParts(
  events: Event[],
  deleted: Interval[],
  lookup: MunicipalityLookup,
) {
  const fixes = events.filter((e) => e.kind === "location");
  const parts: LocationPart[] = [];
  const uncertain = (from: number, to: number) => {
    for (let i = from + 1; i <= to; i++) {
      const start = fixes[i - 1].stamp,
        end = fixes[i].stamp;
      if (
        end > start &&
        end - start <= observedGap &&
        !crossesDeletion(deleted, start, end)
      )
        parts.push({ start, end, type: "uncertain" });
    }
  };
  let previous = -1;
  for (let i = 0; i < fixes.length; i++) {
    const b = reliable(fixes[i]);
    if (!b) continue;
    if (previous < 0) {
      uncertain(0, i);
      previous = i;
      continue;
    }
    const a = reliable(fixes[previous])!;
    const start = a.stamp,
      end = b.stamp,
      elapsed = end - start;
    const adjacent = i === previous + 1;
    const leg = adjacent ? observedLeg(a, b) : null;
    const meters = distance(a, b);
    const reconstructed =
      leg === null &&
      elapsed > 0 &&
      elapsed <= travelGap &&
      (elapsed > observedGap || !adjacent) &&
      meters >= Math.max(500, 3 * (a.accuracy! + b.accuracy!)) &&
      meters <= (elapsed / 1000) * 50;
    if (
      elapsed > 0 &&
      !crossesDeletion(deleted, start, end) &&
      (leg !== null || reconstructed)
    ) {
      const area = lookup(a.lat, a.lon),
        destination = lookup(b.lat, b.lon);
      const type = leg === 0 ? "unclassified" : "movement";
      parts.push({
        start,
        end,
        type,
        ...(area && destination && sameArea(area, destination) && { area }),
        ...(type === "movement" &&
          area &&
          destination &&
          !sameArea(area, destination) && { area, destination }),
        ...(reconstructed && { reconstructed: true }),
      });
    } else uncertain(previous, i);
    previous = i;
  }
  uncertain(Math.max(0, previous), fixes.length - 1);
  return parts;
}

// No bridging across devices, deleted history, or gaps exceeding an hour.
// All reconstructed travel is explicitly marked and excluded from coverage.
export function locationSegments(
  streams: Map<string, Event[]>,
  deleted: Interval[],
  lookup: MunicipalityLookup = localMunicipality,
): LocationSegment[] {
  const candidates = [...streams.values()].flatMap((events) =>
    consolidateLocationParts(streamParts(events, deleted, lookup)),
  );
  candidates.sort(
    (a, b) =>
      a.start - b.start ||
      Number(a.type === "uncertain") - Number(b.type === "uncertain") ||
      a.end - b.end,
  );
  const result: LocationSegment[] = [];
  for (const candidate of candidates) {
    const start = Math.max(
      candidate.start,
      result.at(-1)?.end ?? candidate.start,
    );
    if (candidate.end > start)
      result.push(
        start === candidate.start
          ? candidate
          : clipSegment(candidate, start, candidate.end),
      );
  }
  return result;
}
