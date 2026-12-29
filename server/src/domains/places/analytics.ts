import { locationSegments } from "./location-segments.js";
import { timeline, type Span, type Coverage } from "./timeline.js";
import { placeDays, type PlaceDay } from "./day-history.js";
import { likelyDuration, likelyStays, markLikely } from "./likely-stays.js";
import { postgresConnection } from "../../shared/postgres.js";
import { HttpError } from "../../shared/errors.js";
import { calendarDate, shiftDay } from "../activity/model.js";
import {
  dateRange,
  placesDateRange,
  distance,
  minute,
  dayMs,
  type Event,
  type PlacesDateInput,
  type Zone,
} from "./model.js";
import {
  deviceSources,
  eventProjection,
  settingsFor,
  zonesFor,
} from "./store.js";
import {
  deriveDevice,
  explicitGap,
  clipReconstruction,
  crossesDeletion,
  geographicZone,
  observedLeg,
  reliable,
  resolveOverlaps,
  tripsFrom,
  type Interval,
  type Trip,
  type Visit,
} from "./visits.js";

export type Filters = PlacesDateInput & {
  device?: string;
  zone?: string;
  category?: string;
};
type Bounds = { south: number; north: number; west: number; east: number };
const eventLimit = 150_000;
const mapLimit = 440;
const maxPage = 80;
async function filtersFor(user: string, input: Filters, now = Date.now()) {
  const [{ timezone, reconstruction }, zones] = await Promise.all([
    settingsFor(user),
    zonesFor(user),
  ]);
  const range = placesDateRange(timezone, input, now);
  const selected = zones.filter(
    (zone) =>
      (!input.zone || zone.id === input.zone) &&
      (!input.category || zone.category === input.category),
  );
  return {
    range,
    timezone,
    reconstruction,
    zones,
    selected,
    now,
    filtered: !!(input.zone || input.category),
  };
}

async function loadEvents(
  user: string,
  start: number,
  end: number,
  device?: string,
) {
  const { rows: all } = await postgresConnection().query<Event>(
    `
    SELECT ${eventProjection} FROM places.events WHERE user_id=$1 AND stamp>=$2 AND stamp<=$3
      AND ($4::text IS NULL OR device_id=$4) ORDER BY places.events.stamp,places.events.id LIMIT ${eventLimit + 1}
  `,
    [user, new Date(start), new Date(end), device ?? null],
  );
  if (all.length > eventLimit)
    throw new HttpError(
      422,
      "There are too many measurements for this range. Choose fewer days.",
    );
  return all;
}

const ms = (span: Span) => span.end - span.start;
const overlap = (span: Span, start: number, end: number) =>
  Math.max(0, Math.min(end, span.end) - Math.max(start, span.start));
function typical(values: number[], time: Intl.DateTimeFormat) {
  if (!values.length) return null;
  let x = 0,
    y = 0;
  for (const value of values) {
    const parts = time.formatToParts(value);
    const fraction =
      (Number(parts.find((part) => part.type === "hour")!.value) * 60 +
        Number(parts.find((part) => part.type === "minute")!.value)) /
      1440;
    x += Math.cos(2 * Math.PI * fraction);
    y += Math.sin(2 * Math.PI * fraction);
  }
  if (Math.hypot(x, y) / values.length < 0.45) return null;
  const minutes =
    (Math.round((Math.atan2(y, x) / (2 * Math.PI)) * 1440) + 1440) % 1440;
  return (
    String(Math.floor(minutes / 60)).padStart(2, "0") +
    ":" +
    String(minutes % 60).padStart(2, "0")
  );
}

function sumBy(items: { name: string; duration: number }[]) {
  const totals = new Map<string, number>();
  for (const { name, duration } of items)
    totals.set(name, (totals.get(name) ?? 0) + duration);
  return [...totals]
    .map(([name, duration]) => ({ name, duration }))
    .sort((a, b) => b.duration - a.duration || a.name.localeCompare(b.name));
}
function visitStats(
  visits: Visit[],
  zones: Map<string, Zone>,
  timezone: string,
) {
  const grouped = new Map<string, Visit[]>();
  for (const visit of visits) {
    if (!grouped.has(visit.zoneId)) grouped.set(visit.zoneId, []);
    grouped.get(visit.zoneId)!.push(visit);
  }
  const time = new Intl.DateTimeFormat("en", {
    timeZone: timezone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  return [...grouped]
    .map(([id, entries]) => {
      const zone = zones.get(id)!;
      const duration = entries.reduce((sum, item) => sum + ms(item), 0);
      const continuous = entries.filter((item) => item.method === "confirmed");
      return {
        id,
        name: zone.name,
        category: zone.category,
        duration,
        count: entries.length,
        average: duration / entries.length,
        arrival: typical(
          continuous.map((item) => item.start),
          time,
        ),
        departure: typical(
          continuous.map((item) => item.end),
          time,
        ),
      };
    })
    .sort((a, b) => b.duration - a.duration || a.name.localeCompare(b.name));
}
function periodStats(
  visits: Visit[],
  timeline: Coverage[],
  range: ReturnType<typeof dateRange>,
) {
  const weeks = new Map<string, number>(),
    months = new Map<string, number>();
  let weekdays = 0,
    weekends = 0,
    weekdayDays = 0,
    weekendDays = 0;
  const daily: {
    day: string;
    known: number;
    movement: number;
    unknown: number;
    unclassified: number;
    uncertain: number;
  }[] = [];
  let index = 0;
  for (
    let day = range.from;
    day <= range.to && day <= range.today;
    day = shiftDay(day, 1)
  ) {
    const start = range.calendar.startOfDay(day),
      end = range.calendar.startOfDay(shiftDay(day, 1));
    while (timeline[index] && timeline[index].end <= start) index++;
    const sums = {
      known: 0,
      movement: 0,
      unknown: 0,
      unclassified: 0,
      uncertain: 0,
    };
    for (let i = index; timeline[i] && timeline[i].start < end; i++)
      sums[timeline[i].type] += overlap(timeline[i], start, end);
    daily.push({ day, ...sums });
    const weekday = new Date(calendarDate(day)).getUTCDay();
    const week = shiftDay(day, -((weekday + 6) % 7)),
      month = day.slice(0, 7);
    weeks.set(week, (weeks.get(week) ?? 0) + sums.known);
    months.set(month, (months.get(month) ?? 0) + sums.known);
    if (weekday === 0 || weekday === 6) {
      weekends += sums.known;
      weekendDays++;
    } else {
      weekdays += sums.known;
      weekdayDays++;
    }
  }
  return {
    daily,
    weeks: [...weeks],
    months: [...months],
    weekdayAverage: weekdayDays ? weekdays / weekdayDays : null,
    weekendAverage: weekendDays ? weekends / weekendDays : null,
    count: visits.length,
  };
}
function mobility(
  trips: Trip[],
  byDevice: Map<string, Event[]>,
  names: Map<string, Zone>,
  start: number,
  end: number,
  timezone: string,
) {
  let meters = 0,
    legCount = 0;
  // Do not add two phones following the same person to one distance total.
  const streams = [...byDevice.values()].map((events) =>
    events.filter(
      (event) =>
        event.kind === "location" &&
        event.stamp >= start &&
        event.stamp < end &&
        reliable(event),
    ),
  );
  const points =
    streams.sort(
      (a, b) =>
        b.length - a.length ||
        (a[0]?.device_id ?? "").localeCompare(b[0]?.device_id ?? ""),
    )[0] ?? [];
  for (let i = 1; i < points.length; i++) {
    const leg = observedLeg(points[i - 1], points[i]);
    if (leg !== null) {
      meters += leg;
      legCount++;
    }
  }
  const pairs = new Map<
    string,
    {
      from: string;
      to: string;
      count: number;
      duration: number;
      departure: number[];
    }
  >();
  // A journey that probably includes an unrecorded stop still counts as one
  // trip, but its length says nothing about travel time.
  const clear = trips.filter((trip) => !trip.doubtful);
  for (const trip of clear) {
    const key = trip.from + ":" + trip.to;
    const previous = pairs.get(key) ?? {
      from: names.get(trip.from)!.name,
      to: names.get(trip.to)!.name,
      count: 0,
      duration: 0,
      departure: [],
    };
    previous.count++;
    previous.duration += ms(trip);
    previous.departure.push(trip.start);
    pairs.set(key, previous);
  }
  const time = new Intl.DateTimeFormat("en", {
    timeZone: timezone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  return {
    observedMeters: legCount ? Math.round(meters) : null,
    legCount,
    distanceDevice: points[0]?.device_id ?? null,
    tripCount: trips.length,
    travelDuration: clear.reduce((sum, trip) => sum + ms(trip), 0),
    commuteDuration: clear.reduce(
      (sum, trip) => sum + (trip.commute ? ms(trip) : 0),
      0,
    ),
    pairs: [...pairs.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, 20)
      .map((pair) => ({
        from: pair.from,
        to: pair.to,
        count: pair.count,
        average: pair.duration / pair.count,
        departure: typical(pair.departure, time),
      })),
  };
}

function eligibleEvent(event: Event, selected: Zone[]) {
  if (event.kind === "transition")
    return selected.some(
      (zone) =>
        zone.waypoint_stamp === event.waypoint_stamp &&
        zone.waypoint_name === event.region,
    );
  return !!geographicZone(event, selected);
}
function coordinateFilter(event: Event, bounds?: Bounds) {
  if (event.lat === null || event.lon === null) return false;
  return (
    !bounds ||
    (event.lat >= bounds.south &&
      event.lat <= bounds.north &&
      (bounds.west <= bounds.east
        ? event.lon >= bounds.west && event.lon <= bounds.east
        : event.lon >= bounds.west || event.lon <= bounds.east))
  );
}
function subset<T>(items: T[], max: number) {
  if (items.length <= max) return items;
  return Array.from(
    { length: max },
    (_, index) => items[Math.round((index * (items.length - 1)) / (max - 1))],
  );
}
export async function geometry(user: string, input: Filters, bounds?: Bounds) {
  const { range, selected, filtered, now } = await filtersFor(user, input);
  const entries = (
    await loadEvents(
      user,
      range.start,
      Math.min(range.end - 1, now),
      input.device,
    )
  ).filter((row) => row.kind === "location");
  const inViewport = (row: Event) =>
    coordinateFilter(row, bounds) &&
    (!filtered || eligibleEvent(row, selected));
  const fix = (row: Event) => ({
    id: row.id,
    lat: row.lat!,
    lon: row.lon!,
    stamp: row.stamp,
  });
  const segments = [];
  const previous = new Map<string, Event>();
  for (const row of entries) {
    const prior = previous.get(row.device_id);
    if (
      prior &&
      inViewport(prior) &&
      inViewport(row) &&
      (observedLeg(prior, row) ?? 0) > 0
    )
      segments.push([fix(prior), fix(row)]);
    previous.set(row.device_id, row);
  }
  return {
    points: subset(entries.filter(inViewport), mapLimit).map(fix),
    segments: subset(segments, 180),
  };
}

async function visitStreams(
  user: string,
  input: Filters,
  now: number,
  range: ReturnType<typeof dateRange>,
  zones: Zone[],
  reconstruction: Awaited<ReturnType<typeof settingsFor>>["reconstruction"],
) {
  const [events, devices, deleted] = await Promise.all([
    loadEvents(
      user,
      range.start - explicitGap,
      Math.min(now, range.end + explicitGap),
      input.device,
    ),
    deviceSources(user),
    deletedRanges(
      user,
      range.start - explicitGap,
      Math.min(now, range.end + explicitGap),
    ),
  ]);
  const byDevice = new Map<string, Event[]>();
  const sources = new Map(devices.map((device) => [device.id, device]));
  for (const event of events) {
    const source = sources.get(event.device_id);
    // Keep source-specific filters and raw events unchanged. Aggregate linked sources only for all-device analytics.
    const group = input.device
      ? event.device_id
      : (source?.linkedDeviceId ?? event.device_id);
    if (!byDevice.has(group)) byDevice.set(group, []);
    byDevice
      .get(group)!
      .push({ ...event, device_id: group, sourceKind: source?.sourceKind });
  }
  const enabled = zones.filter((zone) => zone.enabled);
  const candidates = [...byDevice.values()].flatMap((stream) =>
    deriveDevice(stream, enabled, now, reconstruction, deleted),
  );
  const best = resolveOverlaps(candidates, enabled);
  return { events, byDevice, enabled, deleted, candidates, best };
}

function selectCurrentVisit(
  candidates: Visit[],
  best: Visit[],
  map: Map<string, Zone>,
  end: number,
  included: (zoneId: string) => boolean = () => true,
) {
  return (
    candidates
      .filter(
        (item) =>
          item.open &&
          included(item.zoneId) &&
          item.end <= end &&
          !best.some(
            (visit) => visit.start >= item.end && visit.zoneId !== item.zoneId,
          ),
      )
      .sort(
        (a, b) =>
          b.end - a.end ||
          map.get(a.zoneId)!.radius - map.get(b.zoneId)!.radius ||
          a.zoneId.localeCompare(b.zoneId),
      )[0] ?? null
  );
}

// Home needs the same current-place semantics as Places without computing
// mobility, historical distributions or map geometry on every refresh.
export async function readCurrentPlace(user: string, now = Date.now()) {
  const { range, zones, reconstruction } = await filtersFor(user, {}, now);
  const { candidates, best, enabled } = await visitStreams(
    user,
    {},
    now,
    range,
    zones,
    reconstruction,
  );
  const current = selectCurrentVisit(
    candidates,
    best,
    new Map(zones.map((zone) => [zone.id, zone])),
    Math.min(range.end, now),
  );
  return { current, zones: enabled.map(({ id, name }) => ({ id, name })) };
}

// Activity suggestions need resolved visits, not map geometry or mobility analytics.
export async function readActivityVisits(
  user: string,
  from: string,
  to: string,
  now = Date.now(),
) {
  const { range, zones, timezone, reconstruction } = await filtersFor(
    user,
    { from, to },
    now,
  );
  const { best, candidates } = await visitStreams(
    user,
    {},
    now,
    range,
    zones,
    reconstruction,
  );
  const current = selectCurrentVisit(
    candidates,
    best,
    new Map(zones.map((zone) => [zone.id, zone])),
    Math.min(range.end, now),
  );
  return {
    timezone,
    visits: best.filter(
      (visit) => visit.start >= range.start && visit.end <= now,
    ),
    current,
  };
}

export async function readPlaces(
  user: string,
  input: Filters,
  now = Date.now(),
) {
  const { range, selected, zones, timezone, reconstruction, filtered } =
    await filtersFor(user, input, now);
  const end = Math.min(range.end, now);
  const { events, byDevice, enabled, deleted, candidates, best } =
    await visitStreams(user, input, now, range, zones, reconstruction);
  const last =
    events
      .filter(
        (row) =>
          row.kind === "location" &&
          row.stamp >= range.start &&
          row.stamp < end,
      )
      .at(-1) ?? null;
  const map = new Map(zones.map((zone) => [zone.id, zone]));
  const matching = new Set(selected.map((zone) => zone.id));
  const included = (zoneId: string) => !filtered || matching.has(zoneId);
  const clipped = best
    .filter(
      (visit) => overlap(visit, range.start, end) && included(visit.zoneId),
    )
    .map((visit) => ({
      ...visit,
      start: Math.max(visit.start, range.start),
      end: Math.min(visit.end, end),
      reconstructed: clipReconstruction(visit.reconstructed, range.start, end),
    }));
  const trips = tripsFrom(best, byDevice, enabled)
    .filter(
      (trip) =>
        overlap(trip, range.start, end) &&
        !crossesDeletion(deleted, trip.start, trip.end) &&
        (!filtered || included(trip.from) || included(trip.to)),
    )
    .map((trip) => ({
      ...trip,
      start: Math.max(trip.start, range.start),
      end: Math.min(trip.end, end),
    }));
  const segments = filtered ? [] : locationSegments(byDevice, deleted);
  const clear = trips.filter((trip) => !trip.doubtful);
  const spans = markLikely(
    timeline(
      range.start,
      end,
      clipped,
      clear,
      segments,
      filtered ? [] : events,
    ),
    filtered
      ? []
      : likelyStays({
          streams: byDevice,
          visits: best,
          travel: [
            ...clear,
            ...segments.filter((segment) => segment.type === "movement"),
          ],
          deleted,
          zones: enabled,
          bridge: reconstruction.bridgeMinutes * minute,
        }),
  );
  const byZone = visitStats(clipped, map, timezone);
  const totals = {
    known: 0,
    movement: 0,
    unknown: 0,
    unclassified: 0,
    uncertain: 0,
  };
  for (const span of spans) totals[span.type] += ms(span);
  const reconstructedDuration = spans.reduce(
    (sum, span) =>
      sum +
      (span.reconstructedMilliseconds ?? (span.reconstructed ? ms(span) : 0)),
    0,
  );
  const current = selectCurrentVisit(candidates, best, map, end, included);
  const lastPlace = current ?? clipped.at(-1) ?? null;
  return {
    timezone,
    from: range.from,
    to: range.to,
    today: range.today,
    start: range.start,
    end,
    calendarEnd: range.end,
    ...(last && {
      last: {
        lat: last.lat,
        lon: last.lon,
        stamp: last.stamp,
        accuracy: last.accuracy,
      },
    }),
    current,
    lastPlace,
    visits: clipped,
    trips,
    spans,
    byMunicipality: sumBy(
      spans.flatMap((span) =>
        (span.parts ?? [span])
          .filter((part) => part.area && !part.destination)
          .map((part) => ({ name: part.area!.name, duration: ms(part) })),
      ),
    ),
    byZone,
    totals,
    likelyDuration: likelyDuration(spans),
    reconstructedDuration,
    byCategory: sumBy(
      byZone.map((zone) => ({ name: zone.category, duration: zone.duration })),
    ),
    periods: periodStats(clipped, spans, range),
    mobility: mobility(trips, byDevice, map, range.start, end, timezone),
    sampleCount: events.filter(
      (event) =>
        event.kind === "location" &&
        event.stamp >= range.start &&
        event.stamp < end &&
        (!filtered || eligibleEvent(event, selected)),
    ).length,
  };
}

const daysPerPage = 7;
/**
 * History as calendar days, newest first. Each page reads one more day on both
 * sides, so nights and journeys across midnight keep their real start and end.
 */
export async function readPlaceDays(
  user: string,
  input: Filters,
  offset = 0,
  now = Date.now(),
) {
  const { range, selected, zones, timezone, reconstruction, filtered } =
    await filtersFor(user, input, now);
  const matching = new Set(selected.map((zone) => zone.id));
  const included = (zoneId: string) => !filtered || matching.has(zoneId);
  const newest = range.to < range.today ? range.to : range.today;
  let to = shiftDay(newest, -offset);
  let days: PlaceDay[] = [];
  let next = offset;
  // A place filter leaves most days empty. Look further back for the next match.
  while (to >= range.from && !days.length) {
    const earliest = shiftDay(to, 1 - daysPerPage);
    const from = earliest > range.from ? earliest : range.from;
    const context = dateRange(
      timezone,
      shiftDay(from, -1),
      to < range.today ? shiftDay(to, 1) : to,
      undefined,
      now,
    );
    const end = Math.min(context.end, now);
    const { events, byDevice, enabled, deleted, candidates, best } =
      await visitStreams(user, input, now, context, zones, reconstruction);
    const trips = tripsFrom(best, byDevice, enabled).filter(
      (trip) =>
        !trip.doubtful &&
        !crossesDeletion(deleted, trip.start, trip.end) &&
        (!filtered || included(trip.from) || included(trip.to)),
    );
    const visits = best.filter((visit) => included(visit.zoneId));
    const segments = filtered ? [] : locationSegments(byDevice, deleted);
    const likely = filtered
      ? []
      : likelyStays({
          streams: byDevice,
          visits,
          travel: [
            ...trips,
            ...segments.filter((segment) => segment.type === "movement"),
          ],
          deleted,
          zones: enabled,
          bridge: reconstruction.bridgeMinutes * minute,
        });
    days = placeDays({
      from,
      to,
      calendar: context.calendar,
      start: context.start,
      end,
      visits,
      trips,
      segments,
      likely,
      spans: markLikely(
        timeline(
          context.start,
          end,
          visits,
          trips,
          segments,
          filtered ? [] : events,
        ),
        likely,
      ),
      current: selectCurrentVisit(
        candidates,
        best,
        new Map(zones.map((zone) => [zone.id, zone])),
        end,
        included,
      ),
      // Evidence after this point was not read, unless it is the present.
      evidenceEnd:
        context.end + explicitGap < now ? (events.at(-1)?.stamp ?? null) : null,
      present: end === now,
      freshSince: now - reconstruction.ongoingMinutes * minute,
      filtered,
    });
    next += Math.round((calendarDate(to) - calendarDate(from)) / dayMs) + 1;
    to = shiftDay(from, -1);
  }
  return {
    timezone,
    today: range.today,
    filtered,
    days,
    next: to >= range.from ? next : null,
  };
}

// Ranking is requested only by the Zones tab. Cache derived durations rather than
// retaining raw location events or repeatedly reconstructing years of history.
type DurationMap = Record<string, number>;
type DurationWindow = { revision: string; durations: DurationMap };
type DurationCache = {
  signature: string;
  deletions: string;
  checkedAt: number;
  totals: DurationMap;
  windows: Map<string, DurationWindow>;
};
const zoneDurationCache = new Map<string, DurationCache>();
const rankingTtl = 5 * minute;
const rankingAccounts = 64;
const rankingMonths = 240;
async function deletedRanges(
  user: string,
  start?: number,
  end?: number,
): Promise<Interval[]> {
  const { rows } = await postgresConnection().query<{ start: Date; end: Date }>(
    `
    SELECT start,"end" FROM places.deleted_ranges WHERE user_id=$1
      AND ($2::timestamptz IS NULL OR "end">$2) AND ($3::timestamptz IS NULL OR start<$3) ORDER BY start
  `,
    [
      user,
      start === undefined ? null : new Date(start),
      end === undefined ? null : new Date(end),
    ],
  );
  return rows.map(({ start, end }) => ({
    start: start.getTime(),
    end: end.getTime(),
  }));
}

function mergeDurations(target: DurationMap, source: DurationMap) {
  for (const [id, duration] of Object.entries(source))
    target[id] = (target[id] ?? 0) + duration;
}

export async function zoneLifetimeDurations(
  user: string,
  now = Date.now(),
): Promise<DurationMap> {
  const [settings, zones, devices, deletions] = await Promise.all([
    settingsFor(user),
    zonesFor(user),
    deviceSources(user),
    deletedRanges(user),
  ]);
  const sources = devices.map((device) => [
    device.id,
    device.sourceKind,
    device.linkedDeviceId,
  ]);
  const signature = JSON.stringify([
    settings.timezone,
    settings.reconstruction,
    zones,
    sources,
  ]);
  const deletionSignature = JSON.stringify(deletions);
  const previous = zoneDurationCache.get(user);
  if (
    previous?.signature === signature &&
    previous.deletions === deletionSignature &&
    now >= previous.checkedAt &&
    now - previous.checkedAt < rankingTtl
  ) {
    zoneDurationCache.delete(user);
    zoneDurationCache.set(user, previous);
    return previous.totals;
  }
  const windows =
    previous?.signature === signature && now >= previous.checkedAt
      ? previous.windows
      : new Map<string, DurationWindow>();
  const totals: DurationMap = {};
  const next = new Map<string, DurationWindow>();
  const db = postgresConnection();
  const {
    rows: [event],
  } = await db.query<{ stamp: Date }>(
    "SELECT stamp FROM places.events WHERE user_id=$1 AND stamp<=$2 ORDER BY stamp,id LIMIT 1",
    [user, new Date(now)],
  );
  const first = event?.stamp.getTime();
  if (first !== undefined && zones.some((zone) => zone.enabled)) {
    const calendar = dateRange(
      settings.timezone,
      undefined,
      undefined,
      undefined,
      now,
    );
    const firstDay = calendar.calendar.dayAt(first);
    // Keep windows aligned to local calendar months; clip only the accumulated
    // duration, so adjacent windows never double-count a stay at midnight.
    for (let from = firstDay.slice(0, 7) + "-01"; from <= calendar.today;) {
      const month = new Date(Date.parse(from + "T00:00:00Z"));
      month.setUTCMonth(month.getUTCMonth() + 1);
      const nextMonth = month.toISOString().slice(0, 10);
      const to = shiftDay(nextMonth, -1);
      const range = dateRange(settings.timezone, from, to, undefined, now);
      const windowStart = range.start - explicitGap,
        windowEnd = Math.min(now, range.end + explicitGap);
      const {
        rows: [state],
      } = await db.query<{ count: string; last_id: string | null }>(
        "SELECT COUNT(*) AS count, MAX(id) AS last_id FROM places.events WHERE user_id=$1 AND stamp>=$2 AND stamp<=$3",
        [user, new Date(windowStart), new Date(windowEnd)],
      );
      const revision = JSON.stringify([
        state,
        deletions
          .filter((item) => item.start < windowEnd && item.end > windowStart)
          .map((item) => [
            Math.max(item.start, windowStart),
            Math.min(item.end, windowEnd),
          ]),
      ]);
      let entry = windows.get(from);
      if (!entry || entry.revision !== revision) {
        const durations: DurationMap = {};
        // Dense histories can exceed the normal per-query safety limit.
        // Divide the window in that case, preserving the normal reconstruction context.
        async function collect(firstDay: string, lastDay: string) {
          const interval = dateRange(
            settings.timezone,
            firstDay,
            lastDay,
            undefined,
            now,
          );
          try {
            const { best } = await visitStreams(
              user,
              {},
              now,
              interval,
              zones,
              settings.reconstruction,
            );
            for (const visit of best) {
              const length = overlap(
                visit,
                interval.start,
                Math.min(now, interval.end),
              );
              if (length > 0)
                durations[visit.zoneId] =
                  (durations[visit.zoneId] ?? 0) + length;
            }
          } catch (error) {
            if (
              !(error instanceof HttpError) ||
              error.status !== 422 ||
              firstDay === lastDay
            )
              throw error;
            const days = Math.round(
              (calendarDate(lastDay) - calendarDate(firstDay)) / dayMs,
            );
            const middle = shiftDay(firstDay, Math.floor(days / 2));
            await collect(firstDay, middle);
            await collect(shiftDay(middle, 1), lastDay);
          }
        }
        await collect(from, to);
        entry = { revision, durations };
      }
      mergeDurations(totals, entry.durations);
      next.set(from, entry);
      while (next.size > rankingMonths) next.delete(next.keys().next().value!);
      from = nextMonth;
    }
  }
  zoneDurationCache.delete(user);
  zoneDurationCache.set(user, {
    signature,
    deletions: deletionSignature,
    checkedAt: now,
    totals,
    windows: next,
  });
  while (zoneDurationCache.size > rankingAccounts)
    zoneDurationCache.delete(zoneDurationCache.keys().next().value!);
  return totals;
}

export async function measurements(
  user: string,
  input: Filters,
  before?: { stamp: number; id: number },
) {
  const { range, selected, filtered, now } = await filtersFor(user, input);
  const at = before?.stamp ?? Math.min(range.end, now + 1);
  let cursor = { stamp: at, id: before?.id ?? 0 };
  const page: Event[] = [];
  const db = postgresConnection();
  let scanned = 0;
  while (scanned < 5000 && page.length < maxPage) {
    const { rows } = await db.query<Event>(
      `
      SELECT ${eventProjection} FROM places.events WHERE user_id=$1 AND (stamp,id)<($2,$3) AND stamp>=$4
        AND kind IN ('location','transition') AND ($5::text IS NULL OR device_id=$5)
      ORDER BY places.events.stamp DESC,places.events.id DESC LIMIT 500
    `,
      [
        user,
        new Date(cursor.stamp),
        cursor.id,
        new Date(range.start),
        input.device ?? null,
      ],
    );
    for (const row of rows) {
      cursor = row;
      scanned++;
      if (!filtered || eligibleEvent(row, selected)) page.push(row);
      if (page.length >= maxPage) break;
    }
    if ((rows.length < 500 && cursor.id === rows.at(-1)?.id) || !rows.length)
      return { items: page, next: null };
  }
  return { items: page, next: { stamp: cursor.stamp, id: cursor.id } };
}

export async function suggestions(user: string, now = Date.now()) {
  const [events, allZones, settings] = await Promise.all([
    loadEvents(user, now - 28 * dayMs, now),
    zonesFor(user),
    settingsFor(user),
  ]);
  const zones = allZones.filter((zone) => zone.enabled);
  const recurring: {
    lat: number;
    lon: number;
    days: Set<string>;
    observations: number;
  }[] = [];
  const calendar = dateRange(
    settings.timezone,
    undefined,
    undefined,
    undefined,
    now,
  ).calendar;
  const previous = new Map<string, Event>();
  for (const row of events) {
    if (row.kind !== "location") continue;
    const prior = previous.get(row.device_id);
    previous.set(row.device_id, row);
    const fix = reliable(row),
      first = prior && reliable(prior);
    if (
      !fix ||
      !first ||
      fix.accuracy! > 45 ||
      first.accuracy! > 45 ||
      row.stamp - prior!.stamp < 4 * minute ||
      row.stamp - prior!.stamp > 45 * minute ||
      distance(fix, first) > 60 ||
      zones.some((zone) => distance(zone, fix) < zone.radius + 60)
    )
      continue;
    const existing = recurring.find((item) => distance(item, fix) < 85);
    if (!existing && recurring.length >= 1000) continue;
    const cluster = existing ?? {
      lat: fix.lat,
      lon: fix.lon,
      days: new Set<string>(),
      observations: 0,
    };
    if (!existing) recurring.push(cluster);
    if (cluster.days.has(calendar.dayAt(row.stamp))) continue;
    cluster.days.add(calendar.dayAt(row.stamp));
    cluster.observations++;
  }
  return recurring
    .filter((cluster) => cluster.days.size >= 3)
    .sort((a, b) => b.days.size - a.days.size)
    .slice(0, 12)
    .map(({ lat, lon, days }) => ({ lat, lon, days: days.size }));
}
