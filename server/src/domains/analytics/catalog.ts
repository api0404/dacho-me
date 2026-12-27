import { postgresConnection } from "../../shared/postgres.js";
import type { Scope } from "../integrations/oauth.js";
import { metrics, type Metric } from "./daily.js";

export type Operation = "sum" | "avg" | "min" | "max";
export type Grain = "day" | "training_session";
export type Definition = {
  id: string;
  label: string;
  unit: string;
  version: string;
  source: string;
  requiredScopes: Scope[];
  nativeGrain: Grain;
  allowedAggregations: Operation[];
  defaultAggregation: Operation;
  filters: string[];
  legacy?: Metric;
  fieldId?: string;
  description: string;
};
export const chunkedRangeDays = 90;
export const occupancyRangeDays = 31;
export const isChunked = (m: Pick<Definition, "source">) =>
  m.source.includes("places") || m.source.includes("digital_activity");
const requiredFilterNames = ["exerciseVariantId", "studioId", "foodId"];
const ops: Operation[] = ["sum", "avg", "min", "max"];
const nonAdditive: Operation[] = ["avg", "min", "max"];
const legacyIds: Record<Metric, string> = {
  calories: "nutrition.calories",
  protein: "nutrition.protein",
  carbs: "nutrition.carbs",
  fat: "nutrition.fat",
  steps: "movement.steps",
  weight: "body.weight",
  training_sessions: "training.sessions",
  training_sets: "training.sets",
  training_minutes: "training.minutes",
};
export const staticDefinitions: Definition[] = Object.entries(
  metrics,
).map<Definition>(([name, meta]) => {
  const legacy = name as Metric;
  return {
    id: legacyIds[legacy],
    label: name,
    unit: meta.unit,
    version: "1",
    source: meta.scope.split(":")[0],
    requiredScopes: [meta.scope],
    nativeGrain: "day",
    allowedAggregations: legacy === "weight" ? nonAdditive : ops,
    defaultAggregation: legacy === "weight" ? "avg" : "sum",
    filters: [],
    legacy,
    description:
      legacy === "weight"
        ? "Daily median weight; no interpolation."
        : "Existing tracker daily observation; missing is not zero.",
  };
});
function definition(
  id: string,
  label: string,
  unit: string,
  source: string,
  requiredScopes: Scope[],
  description: string,
  options: Partial<Definition> = {},
): Definition {
  return {
    id,
    label,
    unit,
    source,
    requiredScopes,
    version: "1",
    nativeGrain: "day",
    allowedAggregations: ops,
    defaultAggregation: "sum",
    filters: [],
    description,
    ...options,
  };
}
staticDefinitions.push(
  definition(
    "nutrition.food_energy",
    "Energy from a selected food",
    "kcal",
    "nutrition",
    ["nutrition:read"],
    "Recorded energy for one catalog food on comparable logged days; requires a food ID. Zero means no matching recorded entry, not proof of no consumption.",
    { filters: ["foodId"] },
  ),
  definition(
    "goals.recorded_completions",
    "Recorded goal completions",
    "goals",
    "goals",
    ["goals:read"],
    "Count of currently retained goals with an achieved day. A zero is no retained record, not proof of no historical achievement.",
  ),
  definition(
    "training.estimated_1rm",
    "Estimated 1RM",
    "exercise-specific",
    "training",
    ["training:read"],
    "Best Epley estimate per session, excluding warmups, unsupported load modes and non-integer reps outside 1–30. Requires a single exercise variant.",
    {
      nativeGrain: "training_session",
      allowedAggregations: nonAdditive,
      defaultAggregation: "max",
      filters: ["exerciseVariantId"],
    },
  ),
  definition(
    "training.volume",
    "Recorded load × reps",
    "exercise-specific × reps",
    "training",
    ["training:read"],
    "Sum of supported external load × repetitions per session; no doubling per side. Requires a single exercise variant.",
    { nativeGrain: "training_session", filters: ["exerciseVariantId"] },
  ),
  definition(
    "sleep.duration",
    "Sleep duration",
    "h",
    "sleep",
    ["activity:read"],
    "Time between the confirmed bedtime and wake-up, by wake-up date. Unconfirmed phone estimates are excluded.",
    { allowedAggregations: nonAdditive, defaultAggregation: "avg" },
  ),
  definition(
    "sleep.quality",
    "Sleep quality",
    "rating",
    "sleep",
    ["activity:read"],
    "Self-reported sleep quality from 1 to 5, by wake-up date.",
    { allowedAggregations: nonAdditive, defaultAggregation: "avg" },
  ),
  definition(
    "places.dwell_minutes",
    "Known place time",
    "min",
    "places",
    ["places:summary"],
    "Observed/reconstructed elapsed time in known zones; unknown time excluded.",
    { filters: ["category"] },
  ),
  definition(
    "places.travel_minutes",
    "Reconstructed travel time",
    "min",
    "places",
    ["places:summary"],
    "Elapsed movement intervals; unknown time excluded.",
  ),
  definition(
    "digital.active_minutes",
    "Unique active digital time",
    "min",
    "digital_activity",
    ["digital:summary"],
    "AFK-aware unique active time across non-revoked devices; not total screen time.",
  ),
  definition(
    "digital.active_at_place_minutes",
    "Active digital time at known places",
    "min",
    "digital_activity + places",
    ["digital:summary", "places:summary"],
    "Intersection of deduplicated active device time with known place spans; unknown time excluded.",
    { filters: ["category"] },
  ),
  definition(
    "occupancy.mean_observed",
    "Mean observed hourly gym utilization",
    "%",
    "occupancy",
    ["occupancy:read"],
    "Mean of observed hourly utilization, not forecast values. Requires an accessible studio.",
    {
      allowedAggregations: nonAdditive,
      defaultAggregation: "avg",
      filters: ["studioId"],
    },
  ),
);
export const analyticsScopes = [
  ...new Set<Scope>([
    ...staticDefinitions.flatMap((m) => m.requiredScopes),
    "body:read",
    "journal:read",
    "training:read",
  ]),
];
export async function catalog(
  user: string,
  has: (scope: Scope) => boolean,
): Promise<Definition[]> {
  const result = staticDefinitions.filter((m) => m.requiredScopes.every(has));
  const db = postgresConnection();
  if (has("body:read")) {
    const { rows } = await db.query<{
      id: string;
      name: string;
      unit: string | null;
    }>(
      "SELECT id::text,original_field_name AS name,unit FROM body.measurement_fields WHERE user_id=$1 ORDER BY id LIMIT 500",
      [user],
    );
    for (const row of rows)
      result.push(
        definition(
          "body.measurement." + row.id,
          row.name,
          row.unit ?? "unspecified",
          "body",
          ["body:read"],
          "Mean of recorded values per day for one measurement field; no interpolation.",
          {
            fieldId: row.id,
            version: "1:" + (row.unit ?? "unspecified"),
            allowedAggregations: nonAdditive,
            defaultAggregation: "avg",
          },
        ),
      );
  }
  if (has("journal:read")) {
    const { rows } = await db.query<{
      id: string;
      name: string;
      unit: string;
      revision: string;
      minimum: number;
      maximum: number;
    }>(
      "SELECT id::text,name,unit,revision::text,minimum,maximum FROM journal.metrics WHERE user_id=$1 ORDER BY id LIMIT 500",
      [user],
    );
    for (const row of rows)
      result.push(
        definition(
          "journal.metric." + row.id,
          row.name,
          row.unit || "rating",
          "journal",
          ["journal:read"],
          "User-reported numeric scale " +
            row.minimum +
            "–" +
            row.maximum +
            "; daily mean or explicit single-workout reference.",
          {
            fieldId: row.id,
            version: row.revision,
            allowedAggregations: nonAdditive,
            defaultAggregation: "avg",
          },
        ),
      );
  }
  return result;
}
export function publicDefinition(m: Definition) {
  const { legacy: _legacy, fieldId: _fieldId, ...rest } = m;
  return {
    ...rest,
    allowedGrains: ["day", "week", "month", "training_session"],
    sessionAlignment:
      m.nativeGrain === "training_session"
        ? "direct"
        : m.source === "journal"
          ? "single_workout_reference_or_explicit_window"
          : "explicit_calendar_window_or_lag",
    dimensions: ["date", "weekday"],
    filterDimensions: m.filters,
    requiredFilters: m.filters.filter((name) =>
      requiredFilterNames.includes(name),
    ),
    // The shorter provider limits also include rolling-window and lag lookback.
    maxRangeDays: isChunked(m)
      ? chunkedRangeDays
      : m.source === "occupancy"
        ? occupancyRangeDays
        : 366,
    missingPolicy: "exclude",
    supportsRolling: m.nativeGrain === "day",
    supportsLag: m.nativeGrain === "day",
  };
}
