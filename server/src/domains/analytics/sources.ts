import { accountTimezone } from "../../shared/account-calendar.js";
import { HttpError } from "../../shared/errors.js";
import { postgresConnection } from "../../shared/postgres.js";
import { shift } from "../../shared/calendar.js";
import { activityCalendar, defaultActivityZone } from "../activity/model.js";
import {
  sleepObservations,
  type SleepMetric,
} from "../activity/sleep-store.js";
import { activitySettings } from "../activity/store.js";
import { trainingHistory, type Session } from "../training/mcp-tools.js";
import { epley } from "../training/strength.js";
import { readPlaces } from "../places/analytics.js";
import { zonesFor } from "../places/store.js";
import {
  overview as digitalOverview,
  type Span,
} from "../digital-activity/analytics.js";
import { settings as digitalSettings } from "../digital-activity/store.js";
import { occupancyRange } from "../occupancy/storage.js";
import { observations } from "./daily.js";
import { nutritionDays } from "../nutrition/queries.js";
import { nutritionDayComplete } from "../nutrition/data.js";
import type { Definition } from "./catalog.js";
import {
  aggregate,
  duration,
  intersection,
  unionIntervals,
} from "./statistics.js";
import { localDays } from "../integrations/tool-contract.js";

export type Filters = {
  exerciseVariantId?: string;
  category?: string;
  studioId?: number;
  foodId?: string;
};
export type Sample = {
  day: string;
  key: string;
  value: number;
  complete: boolean | null;
};
export type Series = {
  samples: Sample[];
  timezone: string;
  unit: string;
  warnings: string[];
};
import { defaultTimezone } from "../../shared/calendar.js";
const sample = (
  day: string,
  value: number,
  complete: boolean | null = null,
  key = day,
): Sample => ({ day, value, complete, key });
const mean = (a: number[]) => aggregate(a, "avg");
const requireShortRange = (start: string, end: string) => {
  if (end > shift(start, 30))
    throw new HttpError(
      400,
      "This source allows at most 31 days including lookback.",
    );
};
export function trainingSeries(
  sessions: Session[],
  id: string,
  mode: string,
  metric: string,
  start: string,
  end: string,
  timezone = defaultTimezone,
): Series {
  const units: Record<string, string> = {
    barbell: "kg",
    dumbbell: "kg_per_dumbbell",
    equipment: "kg_equipment",
    weighted: "kg_added",
  };
  if (!units[mode])
    throw new HttpError(
      400,
      "Choose a discovered exercise variant with a comparable external load.",
    );
  const unit = units[mode] + (metric === "training.volume" ? " × reps" : "");
  const samples: Sample[] = [];
  for (const s of sessions) {
    if (!s.day || s.day < start || s.day > end) continue;
    const values: number[] = [];
    for (const e of s.exercises.filter((e) => e.series === id))
      for (const set of e.sets) {
        if (
          set.setType === "warmup" ||
          set.load === null ||
          set.reps === null ||
          set.reps <= 0 ||
          set.load < 0
        )
          continue;
        if (metric === "training.volume") values.push(set.load * set.reps);
        else if (set.load > 0 && Number.isInteger(set.reps) && set.reps <= 30)
          values.push(epley(set.load, set.reps));
      }
    const value = aggregate(
      values,
      metric === "training.volume" ? "sum" : "max",
    );
    if (value !== null) samples.push(sample(s.day, value, null, s.id));
  }
  return {
    samples,
    timezone,
    unit,
    warnings: [
      "Only comparable recorded external loads; completeness of training logs is unknown.",
      "Recorded workout date labels are retained across account timezone changes.",
    ],
  };
}

export async function readSeries(
  user: string,
  m: Definition,
  filters: Filters,
  start: string,
  end: string,
  sessionGrain: boolean,
  getTraining: () => Promise<Session[]>,
): Promise<Series> {
  const result: Series = {
    samples: [],
    timezone: await accountTimezone(user),
    unit: m.unit,
    warnings: [],
  };
  const db = postgresConnection();
  if (m.legacy) {
    const { values, failures } = await observations(
      user,
      [m.legacy],
      start,
      end,
    );
    if (Object.keys(failures).length)
      throw new HttpError(502, "Analytics source could not be loaded.");
    result.samples = [...(values[m.legacy] ?? [])].map(([day, p]) =>
      sample(day, p.value, p.complete),
    );
    if (m.legacy === "steps")
      result.timezone =
        (await activitySettings(user)).timezone ?? defaultActivityZone;
    else
      result.warnings.push(
        "Historical recorded date labels are preserved; changing the account timezone does not rebucket historical daily records.",
      );
    return result;
  }
  if (m.id === "nutrition.food_energy") {
    const { rows } = await db.query(
      "SELECT 1 FROM nutrition.foods WHERE user_id=$1 AND id=$2",
      [user, filters.foodId],
    );
    if (!rows.length) throw new HttpError(404, "Food is unavailable.");
    for (const day of await nutritionDays(user, start, end)) {
      if (!day.entries.length) continue;
      const selected = day.entries.filter(
        (entry) => entry.foodId === filters.foodId,
      );
      if (selected.some((entry) => entry.macros.kcal === null)) continue;
      const energy = selected.reduce(
        (sum, entry) => sum + (entry.macros.kcal ?? 0),
        0,
      );
      result.samples.push(
        sample(day.day, energy, nutritionDayComplete(day.completeness)),
      );
    }
    result.warnings.push(
      "Zero means no recorded matching food on a logged day, not proof of no consumption.",
    );
    return result;
  }
  if (m.source === "sleep") {
    const rows = await sleepObservations(user, m.id as SleepMetric, start, end);
    result.samples = rows.map((row) => sample(row.day, row.value));
    result.warnings.push("Only nights confirmed in the app are included.");
    return result;
  }
  if (m.id === "goals.recorded_completions") {
    const { rows } = await db.query<{ day: string; value: number }>(
      "SELECT achieved_day::text AS day,count(*)::float8 AS value FROM goals.goals WHERE user_id=$1 AND achieved_day BETWEEN $2 AND $3 GROUP BY achieved_day",
      [user, start, end],
    );
    const days = new Map(rows.map((row) => [row.day, row.value]));
    result.samples = localDays(start, end).map((day) =>
      sample(day, days.get(day) ?? 0),
    );
    result.warnings.push(
      "Counts current retained goal records only; deleted goals and historical progress are not reconstructed.",
    );
    return result;
  }
  if (m.id === "training.estimated_1rm" || m.id === "training.volume") {
    const { rows } = await db.query<{ mode: string }>(
      "SELECT mode FROM training.exercise_variants WHERE user_id=$1 AND series=$2",
      [user, filters.exerciseVariantId],
    );
    if (!rows.length)
      throw new HttpError(404, "Exercise variant is unavailable.");
    return trainingSeries(
      await getTraining(),
      filters.exerciseVariantId!,
      rows[0].mode,
      m.id,
      start,
      end,
      result.timezone,
    );
  }
  if (m.source === "body") {
    const { rows } = await db.query<{ day: string; value: number }>(
      `SELECT s.day::text,avg(v.value)::float8 AS value FROM body.measurement_values v
       JOIN body.measurement_sessions s ON (s.user_id,s.id)=(v.user_id,v.session_id)
       WHERE v.user_id=$1 AND v.field_id=$2 AND s.day BETWEEN $3 AND $4 GROUP BY s.day ORDER BY s.day`,
      [user, m.fieldId, start, end],
    );
    result.samples = rows.map((r) => sample(r.day, r.value));
    return result;
  }
  if (m.source === "journal") {
    const query = sessionGrain
      ? `SELECT s.day::text,s.id AS key,avg(v.value)::float8 AS value,$5::text AS timezone
         FROM journal.values v JOIN journal.entries e ON (e.user_id,e.id)=(v.user_id,v.entry_id)
         JOIN journal.references r ON (r.user_id,r.entry_id)=(v.user_id,v.entry_id) AND r.kind='workout'
         JOIN training.sessions s ON (s.user_id,s.id)=(r.user_id,r.target)
         WHERE v.user_id=$1 AND v.metric_id=$2 AND s.day BETWEEN $3 AND $4
         AND (SELECT count(*) FROM journal.references r2 WHERE r2.user_id=r.user_id AND r2.entry_id=r.entry_id AND r2.kind='workout')=1
         GROUP BY s.day,s.id ORDER BY s.day,s.id`
      : `SELECT e.effective_day::text AS day,e.effective_day::text AS key,avg(v.value)::float8 AS value,e.timezone
         FROM journal.values v JOIN journal.entries e ON (e.user_id,e.id)=(v.user_id,v.entry_id)
         WHERE v.user_id=$1 AND v.metric_id=$2 AND e.effective_day BETWEEN $3 AND $4
         AND NOT EXISTS (SELECT 1 FROM journal.references r WHERE r.user_id=e.user_id AND r.entry_id=e.id AND r.kind='calendar_week')
         GROUP BY e.effective_day,e.timezone ORDER BY e.effective_day`;
    const { rows } = await db.query<{
      day: string;
      key: string;
      value: number;
      timezone: string;
    }>(
      query,
      sessionGrain
        ? [user, m.fieldId, start, end, result.timezone]
        : [user, m.fieldId, start, end],
    );
    const zones = [...new Set(rows.map((r) => r.timezone))];
    if (zones.length > 1)
      throw new HttpError(
        400,
        "Journal observations use multiple timezones; narrow the range.",
      );
    result.timezone = zones[0] ?? result.timezone;
    result.samples = rows.map((r) => sample(r.day, r.value, null, r.key));
    result.warnings.push(
      sessionGrain
        ? "Only entries with exactly one workout reference are included."
        : "Calendar-week references are excluded from daily analysis.",
    );
    return result;
  }
  if (m.id === "occupancy.mean_observed") {
    requireShortRange(start, end);
    const { rows } = await db.query<{ role: string | null }>(
      'SELECT role FROM identity."user" WHERE id=$1',
      [user],
    );
    const report = await occupancyRange(
      filters.studioId!,
      rows[0]?.role === "admin",
      start,
      end,
      55,
      Date.now(),
    );
    if (!report) throw new HttpError(404, "Gym is unavailable.");
    result.timezone = report.studio.timeZone;
    const calendar = activityCalendar(result.timezone);
    const days = new Map<string, number[]>();
    for (const slot of report.slots) {
      if (slot.recorded === null || slot.samples <= 0) continue;
      const day = calendar.dayAt(slot.start);
      const values = days.get(day) ?? [];
      values.push(slot.recorded);
      days.set(day, values);
    }
    result.samples = [...days].map(([day, values]) =>
      sample(day, mean(values)!),
    );
    result.warnings.push(
      "Equal-weight mean of observed hours; missing hours excluded. Period means weight observed days equally.",
    );
    return result;
  }
  requireShortRange(start, end);
  let places: Awaited<ReturnType<typeof readPlaces>> | undefined;
  let placeIntervals: { start: number; end: number }[] = [];
  if (m.source.includes("places")) {
    places = await readPlaces(user, { from: start, to: end });
    result.timezone = places.timezone;
    const category = filters.category;
    const zones = category ? await zonesFor(user) : [];
    const ids = new Set(
      zones.filter((z) => z.category === category).map((z) => z.id),
    );
    if (category && !ids.size)
      throw new HttpError(400, "Choose an existing place category.");
    placeIntervals = unionIntervals(
      places.spans.filter((s) =>
        m.id === "places.travel_minutes"
          ? s.type === "movement"
          : s.type === "known" &&
            (!category || (s.zoneId !== undefined && ids.has(s.zoneId))),
      ),
    );
    result.warnings.push(
      "Places intervals may be reconstructed; unobserved periods are not zeros.",
    );
  }
  if (m.source.includes("digital_activity")) {
    const zone = (await digitalSettings(user)).timezone;
    if (places && zone !== places.timezone)
      throw new HttpError(400, "Places and Digital Activity timezones differ.");
    result.timezone = zone;
    let spans: Span[] = [];
    const report = await digitalOverview(
      user,
      { from: start, to: end },
      zone,
      (items) => {
        spans = items;
      },
    );
    if (!places) {
      result.samples = report.daily
        .filter((d) => d.deviceTime + d.afk > 0)
        .map((d) => sample(d.day, d.unique / 60000));
    } else {
      const active = unionIntervals(spans.filter((s) => s.state === "active"));
      const observed = unionIntervals(
        spans.filter((s) => s.state !== "unknown"),
      );
      const covered = intersection(observed, placeIntervals),
        matched = intersection(active, placeIntervals);
      for (const d of report.daily) {
        if (duration(covered, d.start, d.end) <= 0) continue;
        result.samples.push(
          sample(d.day, duration(matched, d.start, d.end) / 60000),
        );
      }
    }
    result.warnings.push(
      "Only observed AFK-aware device activity is counted; device coverage may be partial.",
    );
    return result;
  }
  if (places) {
    const calendar = activityCalendar(places.timezone);
    for (const day of localDays(start, end)) {
      const first = calendar.startOfDay(day),
        last = Math.min(calendar.startOfDay(shift(day, 1)), places.end);
      if (last <= first) continue;
      const observed = places.periods.daily.find((d) => d.day === day);
      if (
        !observed ||
        observed.known + observed.movement + observed.unclassified <= 0
      )
        continue;
      const value = duration(placeIntervals, first, last);
      // A zero in a partially observed day is not evidence that the category was absent.
      if (value === 0 && (observed.unknown > 0 || observed.uncertain > 0))
        continue;
      result.samples.push(sample(day, value / 60000));
    }
    return result;
  }
  throw new HttpError(400, "Unsupported analytics source.");
}
export function lazyTraining(user: string, start: string, end: string) {
  let promise: Promise<Session[]> | undefined;
  return () =>
    (promise ??= trainingHistory(user, { start, end }).then((r) => r.sessions));
}
