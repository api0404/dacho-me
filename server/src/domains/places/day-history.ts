import type { LocationSegment } from "./location-segments.js";
import { minute, type PlacesCalendar } from "./model.js";
import type { LikelyStay } from "./likely-stays.js";
import type { Coverage, Span } from "./timeline.js";
import type { Trip, Visit } from "./visits.js";
import { shiftDay } from "../activity/model.js";

/** Below this, a gap between two places is measurement noise. */
const noise = 5 * minute;
/** Unclear time inside a journey, or a stop in an unnamed place. */
const pause = 10 * minute;
/** Shorter stays only appear where nearby zones compete for the same fixes. */
const sliver = 2 * minute;
const maxLegs = 60;

export type Leg = Span & {
  type: "movement" | "unclassified" | "uncertain";
  area?: string;
  destination?: string;
  reconstructed?: true;
};
export type VisitItem = Span & {
  kind: "visit";
  zoneId: string;
  deviceId: string;
  method: Visit["method"];
  reconstructed: number;
  /** The most recent place; `end` is when it was last seen. */
  open?: true;
  /** `end` is where the read stopped, not a departure. */
  continues?: true;
};
/** Weak locations that all fit one place. Not part of the time at places. */
export type LikelyItem = Span & {
  kind: "likely";
  zoneId: string;
  samples: number;
  /** The most recent place; `end` is the last location. */
  open?: true;
};
export type StopItem = Span & { kind: "stop"; area?: string };
export type TravelItem = Span & {
  kind: "travel";
  from?: string;
  to?: string;
  areas: string[];
  legs: Leg[];
  approximate?: true;
};
export type UnclearItem = Span & {
  kind: "unclear";
  before?: string;
  after?: string;
  /** Nothing else is known between `before` and `after`. */
  whole?: true;
  /** Reaches the present. */
  latest?: true;
  /** `end` is where the read stopped, not the next evidence. */
  continues?: true;
  samples: number;
};
export type DayItem =
  VisitItem | LikelyItem | StopItem | TravelItem | UnclearItem;
export type BarSegment = Span & {
  type: "place" | "likely" | "stop" | "travel" | "unclear" | "pending";
  zoneId?: string;
};
export type PlaceDay = {
  day: string;
  start: number;
  /** The end of the calendar day, also while it is still running. */
  end: number;
  totals: {
    places: number;
    likely: number;
    stops: number;
    travel: number;
    unclear: number;
  };
  bar: BarSegment[];
  /** What was already going on when the day began. */
  carry: DayItem | null;
  /** Everything that began on this day, newest first. */
  items: DayItem[];
};
type Input = Span & {
  from: string;
  to: string;
  calendar: PlacesCalendar;
  /** Not cut at midnight or at the edges of the range. */
  visits: Visit[];
  trips: Trip[];
  segments: LocationSegment[];
  likely: LikelyStay[];
  spans: Coverage[];
  current: Visit | null;
  evidenceEnd: number | null;
  /** `end` is now, so nothing later exists yet. */
  present: boolean;
  /** Older locations no longer say where someone is now. */
  freshSince: number;
  filtered: boolean;
};

const length = (span: Span) => span.end - span.start;
const overlap = (span: Span, start: number, end: number) =>
  Math.max(0, Math.min(end, span.end) - Math.max(start, span.start));
const within = <T extends Span>(items: T[], start: number, end: number): T[] =>
  items
    .filter((item) => item.start < end && item.end > start)
    .map((item) => ({
      ...item,
      start: Math.max(start, item.start),
      end: Math.min(end, item.end),
    }));

type Stop = VisitItem | LikelyItem | StopItem;

function visitStops({ visits, current, evidenceEnd }: Input): VisitItem[] {
  const stops: VisitItem[] = [];
  const entries = visits.filter(
    (visit) => length(visit) >= sliver || visit.end === current?.end,
  );
  // An arrival without a second fix has no duration yet, but it is the latest place.
  if (current && current.start >= (entries.at(-1)?.end ?? 0))
    entries.push(current);
  for (const visit of entries) {
    const reconstructed = visit.reconstructed.reduce(
      (sum, gap) => sum + length(gap),
      0,
    );
    const last = stops.at(-1);
    if (last?.zoneId === visit.zoneId && visit.start - last.end < noise) {
      last.end = visit.end;
      last.reconstructed += reconstructed;
      if (visit.method === "inferred") last.method = "inferred";
    } else
      stops.push({
        kind: "visit",
        start: visit.start,
        end: visit.end,
        zoneId: visit.zoneId,
        deviceId: visit.deviceId,
        method: visit.method,
        reconstructed,
      });
  }
  const last = stops.at(-1);
  if (last && evidenceEnd !== null && last.end >= evidenceEnd)
    last.continues = true;
  return stops;
}

/** Stationary time without a named place, long enough to have been a stop. */
function unnamedStops(spans: Coverage[]): StopItem[] {
  const stops: StopItem[] = [];
  for (const span of spans) {
    if (span.type !== "unclassified" || span.likelyZoneId) continue;
    const last = stops.at(-1);
    const area = span.area?.name;
    if (last?.end === span.start && last.area === area) last.end = span.end;
    else
      stops.push({
        kind: "stop",
        start: span.start,
        end: span.end,
        ...(area && { area }),
      });
  }
  return stops.filter((stop) => length(stop) >= pause);
}

type Run = Span & { travel: boolean };
function joined(runs: Run[]) {
  const result: Run[] = [];
  for (const run of runs) {
    const last = result.at(-1);
    if (last && last.travel === run.travel) last.end = run.end;
    else result.push({ ...run });
  }
  return result;
}
/** Splits the time between two stops into travel and time nothing is known about. */
function runsBetween(spans: Coverage[]): Run[] {
  const runs = joined(
    spans.map(({ start, end, type }) => ({
      start,
      end,
      travel: type === "movement",
    })),
  );
  const bridged = joined(
    runs.map((run, index) =>
      !run.travel && index > 0 && index < runs.length - 1 && length(run) < pause
        ? { ...run, travel: true }
        : run,
    ),
  );
  // A minute of drift in a long gap does not explain the gap.
  const plausible = joined(
    bridged.map((run, index) => {
      const around = Math.max(
        index > 0 ? length(bridged[index - 1]) : 0,
        index < bridged.length - 1 ? length(bridged[index + 1]) : 0,
      );
      return run.travel && length(run) < noise && around > length(run) * 2
        ? { ...run, travel: false }
        : run;
    }),
  );
  if (!plausible.some((run) => run.travel))
    return plausible.filter((run) => length(run) >= noise);
  return joined(
    plausible.map((run) =>
      length(run) < noise ? { ...run, travel: true } : run,
    ),
  );
}

function legsBetween(segments: LocationSegment[], start: number, end: number) {
  const legs: Leg[] = [];
  for (const segment of within(segments, start, end))
    for (const part of within(segment.parts, start, end)) {
      const cut = !segment.parts.some(
        (whole) => whole.start === part.start && whole.end === part.end,
      );
      // A shortened leg between two towns no longer starts or ends in them.
      const known = !(cut && part.destination);
      const leg: Leg = {
        start: part.start,
        end: part.end,
        type: part.type,
        ...(known && part.area && { area: part.area.name }),
        ...(known &&
          part.destination && { destination: part.destination.name }),
        ...(part.reconstructed && { reconstructed: true as const }),
      };
      const last = legs.at(-1);
      if (
        last?.end === leg.start &&
        last.type === leg.type &&
        !last.destination &&
        !leg.destination &&
        last.area === leg.area &&
        last.reconstructed === leg.reconstructed
      )
        last.end = leg.end;
      else legs.push(leg);
    }
  return legs;
}

/** Only a recorded visit proves where a journey began or ended. */
const placeOf = (stop?: Stop) =>
  stop?.kind === "visit" ? stop.zoneId : undefined;
const probablePlaceOf = (stop?: Stop) =>
  stop?.kind === "likely" ? stop.zoneId : placeOf(stop);

function itemsBetween(
  input: Input,
  start: number,
  end: number,
  before?: Stop,
  after?: Stop,
): DayItem[] {
  const spans = within(input.spans, start, end);
  const runs = runsBetween(spans);
  return runs.map((run) => {
    const inside = within(spans, run.start, run.end);
    if (!run.travel) {
      const from = probablePlaceOf(before),
        to = probablePlaceOf(after);
      return {
        kind: "unclear" as const,
        start: run.start,
        end: run.end,
        ...(from && { before: from }),
        ...(to && { after: to }),
        ...(runs.length === 1 && { whole: true as const }),
        ...(!after &&
          run.end === input.end &&
          (input.present
            ? { latest: true as const }
            : { continues: true as const })),
        samples: inside.reduce((sum, span) => sum + (span.sampleCount ?? 0), 0),
      };
    }
    const from = run.start === start ? placeOf(before) : undefined;
    const to = run.end === end ? placeOf(after) : undefined;
    const legs = legsBetween(input.segments, run.start, run.end);
    const areas = legs.flatMap((leg) =>
      [leg.area, leg.destination].filter((name) => name !== undefined),
    );
    const approximate = inside.some(
      (span) =>
        span.type !== "movement" || (span.reconstructedMilliseconds ?? 0) > 0,
    );
    return {
      kind: "travel" as const,
      start: run.start,
      end: run.end,
      ...(from && { from }),
      ...(to && { to }),
      areas: [...new Set(areas)],
      legs: legs.slice(0, maxLegs),
      ...(approximate && { approximate: true as const }),
    };
  });
}

function sequence(input: Input): DayItem[] {
  const visits = visitStops(input);
  const latest = visits.at(-1);
  if (latest && isLatest(input, latest)) latest.open = true;
  if (input.filtered)
    return [
      ...visits,
      ...input.trips.map((trip) => ({
        kind: "travel" as const,
        start: trip.start,
        end: trip.end,
        from: trip.from,
        to: trip.to,
        areas: [],
        legs: [],
      })),
    ].sort((a, b) => a.start - b.start);
  const likely = input.likely.map(({ latest: open, ...stay }): LikelyItem => ({
    kind: "likely",
    ...stay,
    ...(open && input.present && stay.end >= input.freshSince && { open }),
  }));
  const stops: Stop[] = [
    ...visits,
    ...likely,
    ...unnamedStops(input.spans),
  ].sort((a, b) => a.start - b.start || a.end - b.end);
  const items: DayItem[] = [];
  let at = input.start;
  let before: Stop | undefined;
  for (const stop of stops) {
    const from = Math.max(at, input.start),
      to = Math.min(stop.start, input.end);
    if (to > from) items.push(...itemsBetween(input, from, to, before, stop));
    items.push(stop);
    at = Math.max(at, stop.end);
    before = stop;
  }
  if (!latest?.open && !likely.at(-1)?.open && input.end > at)
    items.push(...itemsBetween(input, at, input.end, before));
  return items;
}

/** Nothing has been received since the current place was last seen. */
function isLatest({ current, spans, end }: Input, visit: VisitItem) {
  return (
    !!current &&
    current.zoneId === visit.zoneId &&
    current.end === visit.end &&
    within(spans, visit.end, end).every(
      (span) => span.type === "unknown" || span.start >= end,
    )
  );
}

function barFor(
  spans: Coverage[],
  start: number,
  end: number,
  pending?: VisitItem | LikelyItem,
) {
  const bar: BarSegment[] = [];
  for (const span of within(spans, start, end)) {
    const waiting = pending && span.start >= pending.end;
    const type = waiting
      ? "pending"
      : span.type === "known"
        ? "place"
        : span.likelyZoneId
          ? "likely"
          : span.type === "movement"
            ? "travel"
            : span.type === "unclassified"
              ? "stop"
              : "unclear";
    const zoneId = waiting
      ? pending.zoneId
      : (span.zoneId ?? span.likelyZoneId);
    const last = bar.at(-1);
    if (last && last.type === type && last.zoneId === zoneId)
      last.end = span.end;
    else
      bar.push({
        start: span.start,
        end: span.end,
        type,
        ...(zoneId && { zoneId }),
      });
  }
  return bar;
}

/** Turns resolved places, journeys and evidence into readable calendar days. */
export function placeDays(input: Input): PlaceDay[] {
  const { calendar, spans, filtered } = input;
  const items = sequence(input);
  const pending = items.findLast(
    (item): item is VisitItem | LikelyItem =>
      (item.kind === "visit" || item.kind === "likely") && !!item.open,
  );
  const days: PlaceDay[] = [];
  for (let day = input.to; day >= input.from; day = shiftDay(day, -1)) {
    const start = calendar.startOfDay(day),
      end = calendar.startOfDay(shiftDay(day, 1));
    const started = items
      .filter((item) => item.start >= start && item.start < end)
      .reverse();
    const carry =
      items.findLast((item) => item.start < start && item.end > start) ?? null;
    if (filtered && !started.length && !carry) continue;
    const bar = barFor(spans, start, end, pending);
    const total = (type: BarSegment["type"]) =>
      bar.reduce(
        (sum, segment) =>
          sum + (segment.type === type ? overlap(segment, start, end) : 0),
        0,
      );
    days.push({
      day,
      start,
      end,
      totals: {
        places: total("place"),
        likely: total("likely"),
        stops: total("stop"),
        travel: total("travel"),
        unclear: filtered ? 0 : total("unclear"),
      },
      // With a filter, everything else would wrongly look like missing data.
      bar: filtered ? [] : bar,
      carry,
      items: started,
    });
  }
  return days;
}
