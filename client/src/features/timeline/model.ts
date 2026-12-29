export type Source =
  | "places"
  | "digital"
  | "activity"
  | "sleep"
  | "nutrition"
  | "body"
  | "journal";
export const labels: Record<Source, string> = {
  places: "Places",
  digital: "Digital Activity",
  activity: "Activity",
  sleep: "Sleep",
  nutrition: "Nutrition",
  body: "Body",
  journal: "Journal",
};
export const sourceIcons: Record<Source, string> = {
  places: "places",
  digital: "digitalActivity",
  activity: "activity",
  sleep: "moon",
  nutrition: "nutrition",
  body: "weight",
  journal: "journal",
};
export type EventTime =
  | { kind: "interval"; start: string; end: string }
  | {
      kind: "instant";
      at: string;
      boundary?: "start" | "end";
      basis?: "created";
    }
  | { kind: "date"; day: string };
export type TimelineEvent = {
  id: string;
  source: Source;
  kind: string;
  title: string;
  time: EventTime;
  evidence: string;
  href: string;
  metrics: Record<string, number | null>;
  detail?: string;
  color?: string;
  evidenceSegments?: { start: string; end: string; evidence: string }[];
};
export type Day = {
  day: string;
  start: number;
  end: number;
  future: boolean;
  observedUntil?: number;
  eventCount?: number;
  coverage?: Partial<Record<Source, string>>;
  events: TimelineEvent[];
  summaries: Partial<Record<Source, Record<string, number | null> | null>>;
};
export type Report = {
  timezone: string;
  availableSources: Source[];
  sources: { source: Source; status: "ok" | "error" }[];
  days: Day[];
};
export function shift(day: string, n: number) {
  const d = new Date(day + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export function weekStart(day: string) {
  const d = new Date(day + "T12:00:00Z");
  return shift(day, -((d.getUTCDay() + 6) % 7));
}
export type DaySection = { event: TimelineEvent; related: TimelineEvent[] };

export function timeBounds(event: TimelineEvent) {
  const { time } = event;
  if (time.kind === "date") return undefined;
  const start = Date.parse(time.kind === "instant" ? time.at : time.start);
  return {
    start,
    end: time.kind === "interval" ? Date.parse(time.end) : start,
  };
}

function isVisit(event: TimelineEvent) {
  return (
    event.source === "places" &&
    event.kind === "known" &&
    event.time.kind === "interval"
  );
}

/** Newest first, like the other histories. Records inside a visit follow it. */
export function organizeDay(events: TimelineEvent[]) {
  const timed = events
    .flatMap((event) => {
      const bounds = timeBounds(event);
      if (
        !bounds ||
        (event.source === "places" && event.evidence === "unknown")
      )
        return [];
      return [{ event, ...bounds, visit: isVisit(event) }];
    })
    .sort((a, b) => b.start - a.start || Number(b.visit) - Number(a.visit));
  const visits = timed
    .filter((item) => item.visit)
    .map((item) => ({
      ...item,
      section: { event: item.event, related: [] } as DaySection,
    }));
  const visitSections = new Map(
    visits.map(({ event, section }) => [event.id, section]),
  );
  const sections: DaySection[] = [];

  for (const item of timed) {
    const visit = visitSections.get(item.event.id);
    if (visit) {
      sections.push(visit);
      continue;
    }
    // Keep cross-visit intervals and ambiguous location context in the main sequence.
    const overlaps =
      item.event.source === "places"
        ? []
        : visits.filter(
            (candidate) =>
              item.start >= candidate.start &&
              item.start < candidate.end &&
              item.end <= candidate.end,
          );
    if (overlaps.length === 1) overlaps[0].section.related.push(item.event);
    else sections.push({ event: item.event, related: [] });
  }
  return {
    sections,
    /** In display order, so a long day can be cut off anywhere. */
    timed: sections.flatMap(({ event, related }) => [event, ...related]),
    untimed: events.filter((event) => event.time.kind === "date"),
  };
}
