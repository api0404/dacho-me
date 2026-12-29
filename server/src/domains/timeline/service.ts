import { accountTimezone } from "../../shared/account-calendar.js";
import { calendarFor, shiftDay } from "../../shared/calendar.js";
import { HttpError } from "../../shared/errors.js";
import {
  postgresConnection,
  postgresPool,
  inSavepoint,
} from "../../shared/postgres.js";
import { readPlaces } from "../places/analytics.js";
import { zonesFor, settingsFor } from "../places/store.js";
import {
  overview,
  summarize,
  spanCategory,
  type Span,
} from "../digital-activity/analytics.js";
import { rules } from "../digital-activity/store.js";
import {
  range as nutritionRange,
  dayStates,
  summarize as summarizeNutrition,
} from "../nutrition/data.js";
import { sleepIntervals } from "../activity/sleep-store.js";
import { readWeights } from "../weight/body.js";
import { timelineSessions } from "../physical-activity/store.js";
import {
  activeMcpUser,
  scopeEnabled,
  type Scope,
} from "../integrations/oauth.js";
import {
  bounds,
  eventTime,
  recordedTime,
  eventOnDay,
  eventOrder,
  sourceNames,
  unionIntervals,
  activityWindows,
  consolidatePlaces,
  type TimelineEvent,
  type Source,
  type TimelineInput,
  type Evidence,
} from "./model.js";
export const timelineScopes: Scope[] = [
  "places:detail",
  "digital:detail",
  "training:read",
  "physical-activity:read",
  "activity:read",
  "nutrition:read",
  "body:read",
  "journal:read",
];
type Access = (scope: Scope) => boolean;
type Day = ReturnType<typeof bounds>[number];
type SourceRead = {
  events: TimelineEvent[];
  summaries: Record<string, Record<string, number | null>>;
};
const iso = (n: number) => new Date(n).toISOString();
const dayHref = (source: Source, day: string) =>
  source === "nutrition"
    ? "/nutrition?date=" + day
    : source === "places"
      ? "/places?day=" + day + "#history"
      : source === "digital"
        ? "/more?view=digital-activity&day=" + day + "#history"
        : source === "journal"
          ? "/more?view=journal#entries"
          : source === "sleep"
            ? "/training#sleep"
            : source === "body"
              ? "/weight"
              : "/training#all-sessions";
function make(
  source: Source,
  id: string,
  kind: string,
  title: string,
  time: TimelineEvent["time"],
  evidence: Evidence,
  href: string,
  metrics: TimelineEvent["metrics"] = {},
  detail?: string,
  domain: string = source,
): TimelineEvent {
  return {
    id: source + ":" + id,
    source,
    kind,
    title,
    time,
    evidence,
    status: "recorded",
    href,
    metrics,
    references: [
      {
        domain,
        id,
        ...(source === "places" || source === "digital"
          ? { derived: true }
          : {}),
      },
    ],
    ...(detail ? { detail } : {}),
  };
}
function interval(start: number, end: number): TimelineEvent["time"] {
  return { kind: "interval", start: iso(start), end: iso(end) };
}
function sumDuration(events: TimelineEvent[]) {
  return (
    unionIntervals(
      events.flatMap((e) =>
        e.time.kind === "interval"
          ? [{ start: Date.parse(e.time.start), end: Date.parse(e.time.end) }]
          : [],
      ),
    ).reduce((n, e) => n + e.end - e.start, 0) / 1000
  );
}
async function places(user: string, days: Day[]): Promise<SourceRead> {
  const settings = await settingsFor(user);
  const first = days[0],
    last = days.at(-1)!;
  // Places may retain a different source timezone; translate the actual requested instant range.
  const sourceCalendar = calendarFor(settings.timezone);
  const from = sourceCalendar.dayAt(first.start),
    to = sourceCalendar.dayAt(last.end - 1);
  const [data, zones] = await Promise.all([
    readPlaces(user, { from, to }),
    zonesFor(user),
  ]);
  const names = new Map(zones.map((z) => [z.id, z.name]));
  const colors = new Map(zones.map((z) => [z.id, z.color]));
  const events = consolidatePlaces(
    data.spans
      .filter((s) => s.end > s.start)
      .map((s) => {
        const reconstructed =
          s.reconstructed || (s.reconstructedMilliseconds ?? 0) > 0;
        const evidence: Evidence =
          s.type === "unknown" || s.type === "uncertain"
            ? "unknown"
            : reconstructed
              ? "reconstructed"
              : s.type === "movement" ||
                  s.type === "unclassified" ||
                  s.method === "inferred"
                ? "estimated"
                : "observed";
        const trip =
          s.type === "movement"
            ? data.trips.find(
                (t) => !t.doubtful && t.start <= s.start && t.end >= s.end,
              )
            : undefined;
        const route = trip
          ? [names.get(trip.from), names.get(trip.to)]
              .filter(Boolean)
              .join(" → ")
          : s.area && s.destination
            ? s.area.name + " → " + s.destination.name
            : s.area
              ? "Moving within " + s.area.name
              : "Travel";
        const title =
          (s.zoneId ? names.get(s.zoneId) : undefined) ??
          (s.likelyZoneId
            ? "Probably at " + names.get(s.likelyZoneId)
            : undefined) ??
          (s.type === "movement"
            ? route
            : s.type === "unknown"
              ? "No location data"
              : s.type === "uncertain"
                ? "Insufficient location evidence"
                : (s.area?.name ?? "Unclassified location"));
        const item = make(
          "places",
          [s.zoneId ?? s.type, s.start, s.end].join(":"),
          s.type,
          title,
          interval(s.start, s.end),
          evidence,
          dayHref("places", first.day),
          {},
          s.method,
        );
        if (s.zoneId) {
          item.references.push({ domain: "places-zone", id: s.zoneId });
          const color = colors.get(s.zoneId);
          if (color && /^#[0-9a-f]{6}$/i.test(color)) item.color = color;
        }
        item.evidenceSegments = (s.parts ?? [s]).map((part) => ({
          start: iso(part.start),
          end: iso(part.end),
          evidence:
            part.type === "uncertain" || part.type === "unknown"
              ? "unknown"
              : part.reconstructed
                ? "reconstructed"
                : evidence === "reconstructed"
                  ? "estimated"
                  : evidence,
        }));
        return item;
      }),
  );
  const summaries = Object.fromEntries(
    days.map((day) => {
      const items = events.flatMap((e) => {
        const x = eventOnDay(e, day);
        return x ? [x] : [];
      });
      const known = items.filter((e) => e.kind === "known");
      const observed = known.flatMap((e) =>
        (e.evidenceSegments ?? [])
          .filter((s) => s.evidence === "observed")
          .map((s) => ({ start: Date.parse(s.start), end: Date.parse(s.end) })),
      );
      const hasEvidence = items.some((e) => e.evidence !== "unknown");
      return [
        day.day,
        {
          trackedSeconds: hasEvidence ? sumDuration(known) : null,
          observedSeconds: hasEvidence
            ? unionIntervals(observed).reduce(
                (n, s) => n + s.end - s.start,
                0,
              ) / 1000
            : null,
          unknownSeconds: items.length
            ? sumDuration(items.filter((e) => e.evidence === "unknown"))
            : null,
          reconstructedSeconds: hasEvidence
            ? items.reduce(
                (n, e) => n + (e.metrics.reconstructedSeconds ?? 0),
                0,
              )
            : null,
        },
      ];
    }),
  );
  return { events, summaries };
}
async function digital(
  user: string,
  days: Day[],
  zone: string,
): Promise<SourceRead> {
  const first = days[0],
    last = days.at(-1)!;
  let spans: Span[] = [];
  const data = await overview(
    user,
    { from: first.day, to: last.day },
    zone,
    (value) => {
      spans = value;
    },
  );
  const categories = await rules(user);
  const events: TimelineEvent[] = [];
  // A life timeline needs sessions rather than foreground switches. Group per local
  // day; the window includes short gaps, but unique active time never does.
  for (const day of days) {
    const selected = spans
      .filter(
        (s) =>
          s.start < day.end &&
          s.end > day.start &&
          (s.state === "active" ||
            (s.state === "unknown" && s.inferred && s.app)),
      )
      .map((s) => ({
        ...s,
        start: Math.max(day.start, s.start),
        end: Math.min(day.end, s.end),
      }));
    for (const group of activityWindows(selected)) {
      const start = group[0].start,
        end = group.reduce((n, s) => Math.max(n, s.end), start);
      const stat = summarize(group, start, end, categories);
      const categorySpans = new Map<string, Span[]>();
      for (const span of group) {
        const label = spanCategory(span, categories);
        const items = categorySpans.get(label) ?? [];
        items.push(span);
        categorySpans.set(label, items);
      }
      const ranking = [...categorySpans]
        .map(([name, items]) => ({
          name,
          seconds:
            unionIntervals(items).reduce((n, s) => n + s.end - s.start, 0) /
            1000,
        }))
        .sort((a, b) => b.seconds - a.seconds || a.name.localeCompare(b.name));
      const title =
        ranking
          .slice(0, 2)
          .map((c) => c.name)
          .join(" · ") || "Computer activity";
      const detail = ranking
        .slice(0, 5)
        .map(
          (c) =>
            c.name + " " + Math.max(1, Math.round(c.seconds / 60)) + " min",
        )
        .join(" · ");
      const item = make(
        "digital",
        "window:" + start + ":" + end,
        "activity-window",
        title,
        interval(start, end),
        stat.unique === stat.estimatedUnique ? "observed" : "estimated",
        dayHref("digital", day.day),
        {
          activeSeconds: stat.unique / 1000,
          estimatedSeconds: stat.estimatedUnique / 1000,
          windowSeconds: (end - start) / 1000,
          gapSeconds: (end - start - stat.estimatedUnique) / 1000,
        },
        detail,
      );
      events.push(item);
    }
  }
  const summaries = Object.fromEntries(
    data.daily.map((d) => [
      d.day,
      {
        activeSeconds: spans.some((s) => s.start < d.end && s.end > d.start)
          ? d.unique / 1000
          : null,
        estimatedSeconds: spans.some((s) => s.start < d.end && s.end > d.start)
          ? d.estimatedUnique / 1000
          : null,
      },
    ]),
  );
  return { events, summaries };
}
async function activity(
  user: string,
  days: Day[],
  has: Access,
): Promise<SourceRead> {
  const first = days[0],
    last = days.at(-1)!;
  const rows = await timelineSessions(
    user,
    first.day,
    last.day,
    new Date(first.start),
    new Date(last.end),
    has("training:read"),
    has("physical-activity:read"),
  );
  const events = rows
    .map((s) =>
      make(
        "activity",
        s.origin + ":" + s.id,
        s.origin === "training" ? "workout" : "sport",
        s.title || s.sport,
        eventTime(s.day, s.startedAt, s.completedAt),
        s.source === "places"
          ? "reconstructed"
          : s.origin === "training" ||
              s.origin === "manual" ||
              s.intervalSource === "manual"
            ? "reported"
            : "estimated",
        s.origin === "training"
          ? "/training?session=" + encodeURIComponent(s.id) + "#sessions"
          : "/training?sportSession=" +
              encodeURIComponent(s.id) +
              "#all-sessions",
        { durationSeconds: s.durationSeconds },
        s.sport,
        s.origin === "training" ? "training" : "physical-activity",
      ),
    )
    .map((event, i) => ({
      ...event,
      references: [{ domain: event.references[0].domain, id: rows[i].id }],
    }));
  const summaries = Object.fromEntries(
    days.map((day) => {
      const items = events.filter((e) => eventOnDay(e, day));
      return [
        day.day,
        {
          sessions: items.length || null,
          elapsedSeconds: items.some((e) => e.time.kind === "interval")
            ? sumDuration(
                items.flatMap((e) => {
                  const x = eventOnDay(e, day);
                  return x ? [x] : [];
                }),
              )
            : null,
        },
      ];
    }),
  );
  return { events, summaries };
}
async function nutrition(
  user: string,
  days: Day[],
  zone: string,
): Promise<SourceRead> {
  const first = days[0],
    last = days.at(-1)!;
  const [rows, states] = await Promise.all([
    nutritionRange(user, shiftDay(first.day, -1), shiftDay(last.day, 1)),
    dayStates(user, first.day, last.day),
  ]);
  const calendar = calendarFor(zone);
  const events = rows.map((e) =>
    make(
      "nutrition",
      e.id,
      "food",
      e.name,
      recordedTime(e.day, e.consumedAt, e.createdAt, zone),
      "reported",
      dayHref("nutrition", e.day),
      e.macros,
      e.quantity == null ? undefined : e.quantity + " " + e.unit,
    ),
  );
  const summaries = Object.fromEntries(
    days.map((day) => {
      const entries = rows.filter((e) =>
        e.consumedAt
          ? calendar.dayAt(Date.parse(e.consumedAt)) === day.day
          : e.day === day.day,
      );
      const s = summarizeNutrition(
        day.day,
        entries,
        states.find((x) => x.day === day.day),
      );
      return [
        day.day,
        {
          kcal: entries.length ? s.totals.kcal : null,
          protein: entries.length ? s.totals.protein : null,
          entries: entries.length || null,
          partial: entries.length ? Number(s.partial) : null,
        },
      ];
    }),
  );
  return { events, summaries };
}
/** A night counts for its wake-up day, although it can start the evening before. */
async function sleep(
  user: string,
  days: Day[],
  zone: string,
): Promise<SourceRead> {
  const last = days.at(-1)!.day;
  const nights = await sleepIntervals(
    user,
    days[0].day,
    // The evening of the last day belongs to the following night.
    shiftDay(last, 1),
    zone,
  );
  const events = nights.map((night) =>
    make(
      "sleep",
      night.day,
      "night",
      "Sleep",
      interval(night.bedtime, night.wake),
      night.confirmed ? "reported" : "estimated",
      dayHref("sleep", night.day),
      {
        sleepSeconds: (night.wake - night.bedtime) / 1000,
        quality: night.quality,
      },
    ),
  );
  return {
    events,
    summaries: Object.fromEntries(
      days.map(({ day }) => {
        const night = nights.find((item) => item.day === day);
        return [
          day,
          {
            sleepSeconds: night ? (night.wake - night.bedtime) / 1000 : null,
            quality: night?.quality ?? null,
          },
        ];
      }),
    ),
  };
}
async function body(user: string, days: Day[]): Promise<SourceRead> {
  const first = days[0].day,
    last = days.at(-1)!.day;
  // Travel can place a timed measurement on a neighbouring account day.
  const { measurements } = await readWeights(
    user,
    shiftDay(first, -1),
    shiftDay(last, 1),
  );
  const events = measurements.map((item) =>
    make(
      "body",
      item.id,
      "weight",
      "Weight",
      item.time
        ? { kind: "instant", at: item.stamp }
        : { kind: "date", day: item.day },
      item.source === "Manuell" ? "reported" : "observed",
      dayHref("body", item.day),
      { kg: item.kg },
    ),
  );
  return {
    events,
    summaries: Object.fromEntries(
      days.map((day) => [
        day.day,
        {
          kg:
            events.filter((event) => eventOnDay(event, day)).at(-1)?.metrics
              .kg ?? null,
        },
      ]),
    ),
  };
}
async function journal(
  user: string,
  days: Day[],
  zone: string,
): Promise<SourceRead> {
  const first = days[0],
    last = days.at(-1)!;
  // Minimal projection: no hydrated cross-domain labels or private body text.
  const { rows } = await postgresConnection().query<{
    id: string;
    title: string;
    day: string;
    at: Date | null;
    created: Date;
  }>(
    "SELECT id,title,effective_day::text AS day,effective_at AS at,created_at AS created FROM journal.entries WHERE user_id=$1 AND ((effective_at IS NULL AND effective_day BETWEEN $2 AND $3) OR (effective_at >= $4 AND effective_at < $5)) ORDER BY effective_day,id LIMIT 2001",
    [user, first.day, last.day, new Date(first.start), new Date(last.end)],
  );
  if (rows.length > 2000) throw new HttpError(422, "Choose fewer days.");
  const events = rows.map((e) =>
    make(
      "journal",
      e.id,
      "reflection",
      e.title || "Journal entry",
      recordedTime(e.day, e.at, e.created, zone),
      "reported",
      "/more?view=journal&entry=" + encodeURIComponent(e.id) + "#entries",
    ),
  );
  return {
    events,
    summaries: Object.fromEntries(
      days.map((day) => [
        day.day,
        { entries: events.filter((e) => eventOnDay(e, day)).length || null },
      ]),
    ),
  };
}
export function sourceAllowed(source: Source, has: Access) {
  switch (source) {
    case "places":
      return has("places:detail");
    case "digital":
      return has("digital:detail");
    case "activity":
      return has("training:read") || has("physical-activity:read");
    case "sleep":
      return has("activity:read");
    case "nutrition":
      return has("nutrition:read");
    case "body":
      return has("body:read");
    case "journal":
      return has("journal:read");
  }
}
export async function readTimeline(
  user: string,
  input: TimelineInput,
  has: Access,
  summaryOnly = false,
) {
  // RunTool accepts alternative scopes. Independently revalidate every source at read time.
  const active = await activeMcpUser(user);
  if (!active) throw new HttpError(403, "Account is unavailable.");
  const granted: Access = (scope) =>
    has(scope) && scopeEnabled(active.grants, scope, active.releaseAllowed);
  const timezone = await accountTimezone(user);
  const days = bounds(input.from, input.to, timezone);
  const authorized = sourceNames.filter((s) => sourceAllowed(s, granted));
  if (!authorized.length)
    throw new HttpError(403, "No timeline sources are enabled.");
  const requested = authorized.filter(
    (s) => !input.sources || input.sources.includes(s),
  );
  const today = calendarFor(timezone).dayAt(Date.now());
  const observedDays = days.filter((d) => d.day <= today);
  const readers: Record<Source, () => Promise<SourceRead>> = {
    places: () => places(user, observedDays),
    digital: () => digital(user, observedDays, timezone),
    activity: () => activity(user, observedDays, granted),
    sleep: () => sleep(user, observedDays, timezone),
    body: () => body(user, observedDays),
    nutrition: () => nutrition(user, observedDays, timezone),
    journal: () => journal(user, observedDays, timezone),
  };
  const readSource = async (source: Source) => {
    try {
      const result = observedDays.length
        ? await inSavepoint(readers[source])
        : { events: [], summaries: {} };
      if (result.events.length > 10000)
        throw new HttpError(422, "Choose fewer days.");
      return { source, status: "ok" as const, ...result };
    } catch {
      return {
        source,
        status: "error" as const,
        events: [] as TimelineEvent[],
        summaries: {} as SourceRead["summaries"],
      };
    }
  };
  // The Notion command transport may already hold a transaction. Savepoints on one
  // connection must not overlap. Browser/native MCP reads can run concurrently.
  const results: Awaited<ReturnType<typeof readSource>>[] = [];
  if (postgresConnection() === postgresPool())
    results.push(...(await Promise.all(requested.map(readSource))));
  else for (const source of requested) results.push(await readSource(source));
  const events = results.flatMap((r) => r.events);
  const output = days.map((day) => {
    const items = events
      .flatMap((e) => {
        const item = eventOnDay(e, day);
        return item
          ? [
              {
                ...item,
                ...(["places", "digital"].includes(item.source)
                  ? { href: dayHref(item.source, day.day) }
                  : {}),
              },
            ]
          : [];
      })
      .sort(eventOrder);
    const summaries = Object.fromEntries(
      results.map((r) => [r.source, r.summaries[day.day] ?? null]),
    );
    const coverage = Object.fromEntries(
      results.map((r) => {
        const summary = r.summaries[day.day];
        const hasData =
          summary &&
          Object.entries(summary).some(
            ([key, value]) =>
              key !== "unknownSeconds" && key !== "partial" && value !== null,
          );
        return [
          r.source,
          r.status === "error"
            ? "unavailable"
            : day.day > today
              ? "future"
              : !hasData
                ? "missing"
                : summary?.partial === 1
                  ? "partial"
                  : "recorded",
        ];
      }),
    );
    return {
      ...day,
      future: day.day > today,
      observedUntil: Math.max(day.start, Math.min(day.end, Date.now())),
      eventCount: items.length,
      events: summaryOnly ? [] : items,
      summaries,
      coverage,
    };
  });
  return {
    timezone,
    from: input.from,
    to: input.to,
    generatedAt: new Date().toISOString(),
    availableSources: authorized,
    sources: results.map(({ source, status }) => ({ source, status })),
    days: output,
  };
}
