import { postgresConnection } from "../../shared/postgres.js";
import { HttpError } from "../../shared/errors.js";
import { validDay, shift } from "../../shared/calendar.js";
import type { ModuleGrants } from "../identity/modules.js";
import { notionGrants } from "./authorization.js";
import { readNutrition } from "../nutrition/queries.js";
import { readActivityDays, activitySettings } from "../activity/store.js";
import { readPlaces } from "../places/analytics.js";
import { defaultActivityZone } from "../activity/model.js";

type Value = string | number | boolean | null;
export type Field = "rich_text" | "number" | "date" | "checkbox";
type Row = { key: string; name: string; fields: Record<string, Value> };
type Spec = { title: string; fields: Record<string, Field>; allowed: (g: ModuleGrants) => boolean };
const nutrition = (g: ModuleGrants) => g.nutrition;
const weight = (g: ModuleGrants) => g.weight;
const training = (g: ModuleGrants) => g.boostcamp;
const goals = (g: ModuleGrants) => g.weight || g.boostcamp;
const macros = { Calories: "number", Protein: "number", Carbs: "number", Fat: "number" } as const;
export const projections = {
  nutrition_days: { title: "Nutrition days", allowed: nutrition, fields: {
    Day: "date", ...macros, "Target calories": "number", "Target protein": "number",
    "Target carbs": "number", "Target fat": "number", "Target source": "rich_text",
    Status: "rich_text", "Entry count": "number", Partial: "checkbox",
  }},
  nutrition_entries: { title: "Nutrition entries", allowed: nutrition, fields: {
    Day: "date", "Consumed at": "date", "Recorded at": "date", "Food ID": "rich_text",
    Quantity: "number", Unit: "rich_text", ...macros, "Quantity status": "rich_text",
    Source: "rich_text", Estimated: "checkbox", Revision: "rich_text",
  }},
  foods: { title: "Foods", allowed: nutrition, fields: {
    Brand: "rich_text", Category: "rich_text", Unit: "rich_text", ...macros,
    "Amount per piece": "number", Source: "rich_text", Revision: "rich_text",
  }},
  weight: { title: "Weight", allowed: weight, fields: {
    Day: "date", "Measured at": "date", "Recorded at": "date", Kilograms: "number",
    "Body fat percent": "number", Source: "rich_text", Revision: "rich_text",
  }},
  body: { title: "Body measurements", allowed: weight, fields: {
    Day: "date", "Measured at": "date", "Session ID": "rich_text", Metric: "rich_text",
    Value: "number", Unit: "rich_text", Revision: "rich_text",
  }},
  training_sessions: { title: "Training sessions", allowed: training, fields: {
    Day: "date", Started: "date", Completed: "date", "Duration seconds": "number",
    Split: "rich_text", Program: "rich_text",
  }},
  training_sets: { title: "Training sets", allowed: training, fields: {
    Day: "date", "Session ID": "rich_text", "Exercise ID": "rich_text", Load: "number",
    "Load mode": "rich_text", "Per side": "checkbox", Reps: "number", RIR: "number",
    "Set position": "number", "Exercise position": "number", "Set type": "rich_text",
  }},
  goals: { title: "Goals", allowed: goals, fields: {
    Type: "rich_text", Exercise: "rich_text", Target: "number", "Target max": "number",
    Repetitions: "number", Sets: "number", "Milestone ID": "rich_text", Deadline: "date",
    Baseline: "number", "Baseline day": "date", "Achieved day": "date", Revision: "rich_text",
  }},
  milestones: { title: "Milestones", allowed: goals, fields: { Deadline: "date", Revision: "rich_text" }},
  places_daily: { title: "Places daily summary (sensitive)", allowed: (g: ModuleGrants) => g.places, fields: {
    Day:"date", Timezone:"rich_text", "Known milliseconds":"number", "Movement milliseconds":"number", "Unknown milliseconds":"number",
  }},
  movement: { title: "Movement", allowed: training, fields: {
    Day: "date", Steps: "number", "Observed hours": "number", "Expected hours": "number",
    "Complete hours": "number", Timezone: "rich_text", "Captured at": "date",
  }},
} satisfies Record<string, Spec>;
export type Kind = keyof typeof projections;
export function parseKind(value: unknown): Kind {
  if (typeof value !== "string" || !Object.hasOwn(projections, value))
    throw new HttpError(400, "Unknown Notion projection.");
  return value as Kind;
}
export async function assertProjection(user: string, kind: Kind) {
  if (!projections[kind].allowed(await notionGrants(user)))
    throw new HttpError(403, "The source module is not enabled.");
}
export function projectionRange(start: unknown, end: unknown) {
  const from = validDay(start), to = validDay(end);
  if (from > to || to > shift(from, 365)) throw new HttpError(400, "Choose up to 366 inclusive days.");
  return { from, to };
}
const maxRows = 2500;
function bounded(rows: Row[]) {
  if (rows.length > maxRows) throw new HttpError(409, "Projection exceeds 2500 rows. Use a smaller date range.");
  return rows;
}
const row = (key: string, name: string, fields: Record<string, Value>): Row => ({ key, name, fields });
const macroFields = (m: { kcal: number | null; protein: number | null; carbs: number | null; fat: number | null }) =>
  ({ Calories: m.kcal, Protein: m.protein, Carbs: m.carbs, Fat: m.fat });

export async function projectionRows(user: string, kind: Kind, start: string, end: string): Promise<Row[]> {
  await assertProjection(user, kind);
  const { from, to } = projectionRange(start, end);
  const db = postgresConnection();
  if (kind === "nutrition_days") {
    const count = await db.query<{ count: number }>("SELECT count(*)::int AS count FROM nutrition.entries WHERE user_id=$1 AND day BETWEEN $2 AND $3", [user, from, to]);
    if (count.rows[0].count > 10000) throw new HttpError(409, "Choose a smaller nutrition date range.");
    const data = await readNutrition(user, from, to, { includeEntries: false, includeFrequent: false, entryLimit: 0, entryOffset: 0 });
    return data.days.filter(d => d.count > 0 || d.completeness !== "").map(d => row(d.day, d.day, {
      Day: d.day, ...macroFields(d.totals), "Target calories": d.targetValues.kcal,
      "Target protein": d.targetValues.protein, "Target carbs": d.targetValues.carbs,
      "Target fat": d.targetValues.fat, "Target source": d.targetSource, Status: d.status,
      "Entry count": d.count, Partial: d.partial,
    }));
  }
  if (kind === "places_daily") {
    if(to>shift(from,30))throw new HttpError(400,"Places exports support up to 31 days per projection.");
    const data=await readPlaces(user,{from,to});
    return data.periods.daily.map(d=>row(d.day,d.day,{Day:d.day,Timezone:data.timezone,"Known milliseconds":d.known,"Movement milliseconds":d.movement,"Unknown milliseconds":d.unknown}));
  }
  if (kind === "movement") {
    const days = await readActivityDays(user, from, to);
    const zone = (await activitySettings(user)).timezone ?? defaultActivityZone;
    return days.map(d => row(d.day, d.day, { Day: d.day, Steps: d.steps,
      "Observed hours": d.buckets.filter(b => b.steps !== null).length, "Expected hours": d.buckets.length,
      "Complete hours": d.buckets.filter(b => b.complete).length, Timezone: zone, "Captured at": d.capturedAt }));
  }
  // SQL and column names are fixed in this module; no client-supplied SQL.
  // Date-only fields are text so PostgreSQL's date parser cannot invent an instant.
  let sql: string = "";
  let args: unknown[] = [user, from, to];
  switch (kind) {
    case "nutrition_entries":
      sql = `SELECT id AS key,name,jsonb_build_object('Day',day::text,'Consumed at',consumed_at,'Recorded at',created_at,
        'Food ID',food_id,'Quantity',quantity,'Unit',unit,'Calories',kcal,'Protein',protein,'Carbs',carbs,'Fat',fat,
        'Quantity status',quantity_status,'Source',source,'Estimated',coalesce(logged_estimated,false) OR quantity_status='Geschätzt' OR source='Schätzung',
        'Revision',revision) AS fields FROM nutrition.entries WHERE user_id=$1 AND day BETWEEN $2 AND $3 ORDER BY id`; break;
    case "foods":
      args = [user];
      sql = `SELECT id AS key,name,jsonb_build_object('Brand',brand,'Category',category,'Unit',unit,'Calories',kcal,
        'Protein',protein,'Carbs',carbs,'Fat',fat,'Amount per piece',amount_per_piece,'Source',source,'Revision',revision) AS fields
        FROM nutrition.foods WHERE user_id=$1 ORDER BY id`; break;
    case "weight":
      sql = `SELECT id AS key,day::text AS name,jsonb_build_object('Day',day::text,'Measured at',measured_at,'Recorded at',recorded_at,
        'Kilograms',kg,'Body fat percent',body_fat_pct,'Source',source,'Revision',revision) AS fields
        FROM body.weight_entries WHERE user_id=$1 AND day BETWEEN $2 AND $3 ORDER BY id`; break;
    case "body":
      sql = `SELECT s.id||':'||f.id::text AS key,f.original_field_name AS name,
        jsonb_build_object('Day',s.day::text,'Measured at',s.measured_at,'Session ID',s.id,'Metric',f.original_field_name,
        'Value',v.value,'Unit',f.unit,'Revision',s.revision) AS fields
        FROM body.measurement_values v JOIN body.measurement_sessions s ON (s.user_id,s.id)=(v.user_id,v.session_id)
        JOIN body.measurement_fields f ON (f.user_id,f.id)=(v.user_id,v.field_id)
        WHERE s.user_id=$1 AND s.day BETWEEN $2 AND $3 ORDER BY s.id,f.id`; break;
    case "training_sessions":
      sql = `SELECT id AS key,coalesce(nullif(title,''),nullif(split,''),id) AS name,
        jsonb_build_object('Day',day::text,'Started',started_at,'Completed',completed_at,'Duration seconds',duration_seconds,
        'Split',split,'Program',program) AS fields FROM training.sessions
        WHERE user_id=$1 AND day BETWEEN $2 AND $3 ORDER BY id`; break;
    case "training_sets":
      sql = `SELECT s.id AS key,e.name,jsonb_build_object('Day',w.day::text,'Session ID',s.session_id,'Exercise ID',s.series,
        'Load',s.load,'Load mode',e.mode,'Per side',e.per_side,'Reps',s.reps,'RIR',s.rir,'Set position',s.set_position,
        'Exercise position',s.exercise_position,'Set type',s.set_type) AS fields
        FROM training.sets s JOIN training.sessions w ON (w.user_id,w.id)=(s.user_id,s.session_id)
        JOIN training.exercise_variants e ON (e.user_id,e.series)=(s.user_id,s.series)
        WHERE s.user_id=$1 AND w.day BETWEEN $2 AND $3 ORDER BY s.id`; break;
    case "goals": {
      const grants = await notionGrants(user);
      args = [user, grants.weight, grants.boostcamp];
      sql = `SELECT id AS key,name,jsonb_build_object('Type',type,'Exercise',exercise,'Target',target,'Target max',target_max,
        'Repetitions',repetitions,'Sets',sets,'Milestone ID',milestone_id,'Deadline',deadline::text,
        'Baseline',baseline_value,'Baseline day',baseline_day::text,'Achieved day',achieved_day::text,'Revision',revision) AS fields
        FROM goals.goals WHERE user_id=$1 AND ((type='body_weight' AND $2) OR (type<>'body_weight' AND $3)) ORDER BY id`; break;
    }
    case "milestones":
      args = [user];
      sql = `SELECT id AS key,name,jsonb_build_object('Deadline',deadline::text,'Revision',revision) AS fields
        FROM goals.milestones WHERE user_id=$1 ORDER BY id`; break;
  }
  if (!sql) throw new HttpError(400, "Unknown projection.");
  return bounded((await db.query<Row>(sql + " LIMIT 2501", args)).rows);
}
