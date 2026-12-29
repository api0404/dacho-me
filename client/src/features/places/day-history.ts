import { duration, type Visit } from "./model.ts";

type Range = { start: number; end: number };
export type Leg = Range & {
  type: "movement" | "unclassified" | "uncertain";
  area?: string;
  destination?: string;
  reconstructed?: boolean;
};
export type VisitItem = Range & {
  kind: "visit";
  zoneId: string;
  deviceId: string;
  method: Visit["method"];
  reconstructed: number;
  open?: boolean;
  continues?: boolean;
};
export type LikelyItem = Range & {
  kind: "likely";
  zoneId: string;
  samples: number;
  open?: boolean;
};
export type StopItem = Range & { kind: "stop"; area?: string };
export type TravelItem = Range & {
  kind: "travel";
  from?: string;
  to?: string;
  areas: string[];
  legs: Leg[];
  approximate?: boolean;
};
export type UnclearItem = Range & {
  kind: "unclear";
  before?: string;
  after?: string;
  whole?: boolean;
  latest?: boolean;
  continues?: boolean;
  samples: number;
};
export type DayItem =
  VisitItem | LikelyItem | StopItem | TravelItem | UnclearItem;
export type PlaceDay = Range & {
  day: string;
  totals: {
    places: number;
    likely: number;
    stops: number;
    travel: number;
    unclear: number;
  };
  bar: (Range & {
    type: "place" | "likely" | "stop" | "travel" | "unclear" | "pending";
    zoneId?: string;
  })[];
  carry: DayItem | null;
  items: DayItem[];
};
export type PlaceDays = {
  timezone: string;
  today: string;
  filtered: boolean;
  days: PlaceDay[];
  next: number | null;
};

const minute = 60_000;
/** Shorter trips and gaps are only the connection between two places. */
const connection = 30 * minute;
const length = (item: Range) => item.end - item.start;

export type Wording = {
  timezone: string;
  locale?: string;
  zone: (id: string) => { name: string; category: string };
};
export const clock = (value: number, { timezone, locale }: Wording) =>
  new Intl.DateTimeFormat(locale, {
    timeZone: timezone,
    timeStyle: "short",
  }).format(value);
const dayName = (value: number, { timezone, locale }: Wording) =>
  new Intl.DateTimeFormat(locale, {
    timeZone: timezone,
    weekday: "short",
  }).format(value);

export function dayTitle(day: string, today: string, locale?: string) {
  const format = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" }).format(
      new Date(day + "T00:00:00Z"),
    );
  return day === today
    ? "Today, " + format({ day: "numeric", month: "long" })
    : format({ weekday: "long", day: "numeric", month: "long" });
}

export function daySummary({ totals }: PlaceDay) {
  return [
    ["At places", totals.places],
    ["Probably", totals.likely],
    ["Elsewhere", totals.stops],
    ["Travel", totals.travel],
    ["Unclear", totals.unclear],
  ]
    .filter(([label, value]) => label === "At places" || +value >= minute)
    .map(([label, value]) => label + " " + duration(+value))
    .join(" · ");
}

export const stopName = (item: StopItem) =>
  item.area ? "Unnamed place in " + item.area : "Unnamed place";

function endText(
  item: VisitItem | LikelyItem,
  day: PlaceDay,
  wording: Wording,
) {
  if (item.open)
    return (
      (item.kind === "visit" ? ", last seen " : ", last location ") +
      clock(item.end, wording)
    );
  return item.end > day.end
    ? `, until ${dayName(item.end, wording)} ${clock(item.end, wording)}`
    : "";
}
function visitText(item: VisitItem, day: PlaceDay, wording: Wording) {
  if (item.open && item.end === item.start)
    return "Just arrived, waiting for another location";
  const time = duration(length(item));
  if (item.continues) return "more than " + time;
  // Only worth saying when a relevant part of the stay was filled in.
  const estimated =
    item.reconstructed >= 15 * minute &&
    item.reconstructed >= length(item) / 10;
  return (estimated ? "about " : "") + time + endText(item, day, wording);
}

function travelText(item: TravelItem, wording: Wording) {
  const name = (id: string) => wording.zone(id).name;
  const { from, to, areas } = item;
  const title =
    from && to
      ? from === to
        ? `Out from ${name(from)} and back`
        : `${name(from)} → ${name(to)}`
      : from
        ? "From " + name(from)
        : to
          ? "To " + name(to)
          : areas.length > 1
            ? `${areas[0]} → ${areas.at(-1)}`
            : areas.length
              ? "Travel in " + areas[0]
              : "Travel";
  // The towns of the two ends say nothing new.
  const passed =
    from && from === to
      ? areas.slice(areas.length > 1 ? 1 : 0)
      : areas.slice(from || !to ? 1 : 0, to || !from ? -1 : undefined);
  const via =
    passed.slice(0, 3).join(", ") + (passed.length > 3 ? " and more" : "");
  return {
    title,
    text: [
      duration(length(item)),
      item.approximate ? "approximate" : "",
      via && "via " + via,
    ]
      .filter(Boolean)
      .join(" · "),
  };
}

function unclearText(item: UnclearItem, wording: Wording) {
  const { before, after } = item;
  const name = (id: string) => wording.zone(id).name;
  if (item.latest)
    return before
      ? `No newer location since ${name(before)}`
      : "No newer location";
  if (before && before === after) return `At ${name(before)} before and after`;
  if (before && after)
    return item.whole
      ? `On the way from ${name(before)} to ${name(after)}, maybe with a stop`
      : `Between ${name(before)} and ${name(after)}`;
  if (before) return "After " + name(before);
  if (after) return "Before " + name(after);
  return "";
}

export type Entry =
  | { layout: "connection"; text: string }
  | { layout: "row"; title: string; text: string };

/** How one entry of a day reads: a full row, or a thin line between two places. */
export function entryFor(
  item: DayItem,
  day: PlaceDay,
  wording: Wording,
): Entry {
  if (item.kind === "visit")
    return {
      layout: "row",
      title: wording.zone(item.zoneId).name,
      text:
        wording.zone(item.zoneId).category +
        " · " +
        visitText(item, day, wording),
    };
  const time = duration(length(item));
  if (item.kind === "likely") {
    if (!item.open && length(item) < connection)
      return { layout: "connection", text: time + " probably here" };
    return {
      layout: "row",
      title: "Probably at " + wording.zone(item.zoneId).name,
      text: time + endText(item, day, wording),
    };
  }
  if (item.kind === "stop")
    return { layout: "row", title: stopName(item), text: time };
  if (item.kind === "travel") {
    if (length(item) >= connection)
      return { layout: "row", ...travelText(item, wording) };
    const out = !!item.from && item.from === item.to;
    return {
      layout: "connection",
      text: !out
        ? time + " travel"
        : item.areas.length
          ? `${time} out in ${item.areas.at(-1)}`
          : time + " out",
    };
  }
  return length(item) < connection
    ? { layout: "connection", text: time + " unclear" }
    : {
        layout: "row",
        title: "Unclear · " + (item.continues ? "more than " : "") + time,
        text: unclearText(item, wording),
      };
}

const locations = (count: number) =>
  count + (count === 1 ? " location" : " locations");
/** What is known although nothing says where someone was. */
export const evidenceText = ({ samples }: UnclearItem) =>
  samples
    ? locations(samples) + " received, not enough to tell where you were"
    : "No location data";
export const likelyEvidence = ({ samples }: LikelyItem) =>
  `${locations(samples)} ${samples === 1 ? "fits" : "fit"} this place, but not clearly enough for a visit. Not included in time at places.`;

/** Whether a day has anything to show, even if it is only the last known place. */
export const hasContent = ({ items, carry }: PlaceDay) =>
  !!items.length ||
  (!!carry &&
    (carry.kind !== "unclear" || !!carry.before || carry.samples > 0));

/** What was already going on when the day began. */
export function carryText(day: PlaceDay, wording: Wording) {
  const item = day.carry;
  if (!item) return "";
  const allDay = item.end >= day.end;
  const until = clock(item.end, wording);
  if (item.kind === "unclear") {
    if (!allDay && !item.latest) return "Unclear until " + until;
    return item.before && item.whole
      ? `Last at ${wording.zone(item.before).name} until ${dayName(item.start, wording)} ${clock(item.start, wording)}. Since then: ${evidenceText(item).toLowerCase()}`
      : evidenceText(item);
  }
  if (item.kind === "travel")
    return allDay ? "Travelling all day" : "On the way until " + until;
  if (item.kind === "likely") {
    const at = "at " + wording.zone(item.zoneId).name;
    if (item.open) return `Probably still ${at}, last location ${until}`;
    return allDay ? `Probably ${at} all day` : `Probably ${at} until ${until}`;
  }
  const place =
    item.kind === "visit"
      ? "at " + wording.zone(item.zoneId).name
      : "at an " + stopName(item).replace("Unnamed", "unnamed");
  const At = "A" + place.slice(1);
  if (item.kind === "visit" && item.open)
    return `Still ${place}, last seen ${until}`;
  if (allDay) return At + " all day";
  return length({ start: day.start, end: item.end }) <= 12 * 60 * minute
    ? `Overnight ${place}, until ${until}`
    : `${At} until ${until}`;
}

export function legLabel(leg: Leg) {
  if (leg.type === "uncertain") return "Locations too inaccurate";
  if (leg.type === "unclassified")
    return leg.area ? "Around " + leg.area : "Short stop";
  if (leg.area && leg.destination) return leg.area + " → " + leg.destination;
  return leg.area ? "Within " + leg.area : "On the way";
}
