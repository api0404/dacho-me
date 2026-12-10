import { postgresConnection } from "../../shared/postgres.js";
import { HttpError } from "../../shared/errors.js";
import { validDay, shift } from "../../shared/calendar.js";
import type { ModuleGrants } from "../identity/modules.js";
import { notionGrants } from "./authorization.js";
import { readNutrition } from "../nutrition/queries.js";
import { readActivityDays, activitySettings } from "../activity/store.js";
import { readPlaces } from "../places/analytics.js";
import { activityCalendar, defaultActivityZone } from "../activity/model.js";
import { goalOverview } from "../goals/service.js";

type Value = string | number | boolean | null;
export type Field = "rich_text" | "number" | "date" | "checkbox";
type Row = { key: string; name: string; fields: Record<string, Value> };
type Spec = { title: string; fields: Record<string, Field>; allowed: (g: ModuleGrants) => boolean };
const nutrition = (g: ModuleGrants) => g.nutrition;
const weight = (g: ModuleGrants) => g.weight;
const training = (g: ModuleGrants) => g.boostcamp;
const goals = (g: ModuleGrants) => g.weight || g.boostcamp;
const macros = { Calories: "number", Protein: "number", Carbs: "number", Fat: "number" } as const;
// Only these explicitly versioned additive fields may be created in an existing source.
const foodV2 = { "Typical amount":"number", Favorite:"checkbox" } as const;
const entryV2 = { "Logged value":"number", "Logged unit":"rich_text", "Base amount per unit":"number" } as const;
const dayV2 = { Completeness:"rich_text", Confidence:"rich_text" } as const;
const goalV2 = { "Effective deadline":"date", "Current value":"number", "Current label":"rich_text", "Current day":"date",
  "Latest value":"number", "Latest day":"date", "Metric target":"number", "Metric unit":"rich_text", "Progress percent":"number",
  "Goal status":"rich_text", "Schedule status":"rich_text", "Expected progress":"number", "Schedule delta":"number",
  "Remaining days":"number", "Required weekly":"number" } as const;
export const projections = {
  nutrition_days: { title: "Nutrition days", allowed: nutrition, fields: {
    Day: "date", ...macros, "Target calories": "number", "Target protein": "number",
    "Target carbs": "number", "Target fat": "number", "Target source": "rich_text",
    Status: "rich_text", "Entry count": "number", Partial: "checkbox", ...dayV2,
  }},
  nutrition_entries: { title: "Nutrition entries", allowed: nutrition, fields: {
    Day: "date", "Consumed at": "date", "Recorded at": "date", "Food ID": "rich_text",
    Quantity: "number", Unit: "rich_text", ...macros, "Quantity status": "rich_text",
    Source: "rich_text", Estimated: "checkbox", Revision: "rich_text", ...entryV2,
  }},
  foods: { title: "Foods", allowed: nutrition, fields: {
    Brand: "rich_text", Category: "rich_text", Unit: "rich_text", ...macros,
    "Amount per piece": "number", Source: "rich_text", Revision: "rich_text", ...foodV2,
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
    Baseline: "number", "Baseline day": "date", "Achieved day": "date", Revision: "rich_text", ...goalV2,
  }},
  milestones: { title: "Milestones", allowed: goals, fields: { Deadline: "date", Revision: "rich_text" }},
  places_daily: { title: "Places daily summary (sensitive)", allowed: (g: ModuleGrants) => g.places, fields: {
    Day:"date", Timezone:"rich_text", "Known milliseconds":"number", "Movement milliseconds":"number", "Unknown milliseconds":"number",
  }},
  training_plan: { title: "Training plan", allowed: training, fields: {
    Split:"rich_text", Weekday:"rich_text", Position:"number", Sets:"number", "Reps min":"number", "Reps max":"number",
    "RIR min":"number", "RIR max":"number", Muscle:"rich_text", Alias:"rich_text", "Per side":"checkbox", Technique:"checkbox", Version:"rich_text",
  }},
  movement_hourly: { title:"Movement hourly", allowed:training, fields:{
    Day:"date", Start:"date", End:"date", Steps:"number", Complete:"checkbox", Timezone:"rich_text",
  }},
  places_by_zone: { title:"Places by zone and day (sensitive)", allowed:(g:ModuleGrants)=>g.places, fields:{
    Day:"date", "Zone ID":"rich_text", Category:"rich_text", "Duration milliseconds":"number", Visits:"number", Timezone:"rich_text",
  }},
  gym_occupancy: { title:"Gym occupancy hourly observations", allowed:training, fields:{
    Day:"date", "Hour start":"date", "Studio ID":"rich_text", "Observed percent":"number", Samples:"number", Timezone:"rich_text",
  }},
  movement: { title: "Movement", allowed: training, fields: {
    Day: "date", Steps: "number", "Observed hours": "number", "Expected hours": "number",
    "Complete hours": "number", Timezone: "rich_text", "Captured at": "date",
  }},
} satisfies Record<string, Spec>;
export type Kind = keyof typeof projections;
export const schemaAdditions: Partial<Record<Kind,Record<string,Field>>> = { foods:foodV2,nutrition_entries:entryV2,nutrition_days:dayV2,goals:goalV2 };
export const projectionSchemaVersion = (kind:Kind) => schemaAdditions[kind]?2:1;
export const sensitiveProjection = (kind:Kind) => kind==="places_daily"||kind==="places_by_zone";
export const maxProjectionDays = (kind:Kind) => sensitiveProjection(kind)||kind==="gym_occupancy"?31:kind==="movement_hourly"?90:366;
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
  if(to>shift(from,maxProjectionDays(kind)-1))throw new HttpError(400,"Choose up to "+maxProjectionDays(kind)+" inclusive days for this projection.");
  const db = postgresConnection();
  if (kind === "nutrition_days") {
    const count = await db.query<{ count: number }>("SELECT count(*)::int AS count FROM nutrition.entries WHERE user_id=$1 AND day BETWEEN $2 AND $3", [user, from, to]);
    if (count.rows[0].count > 10000) throw new HttpError(409, "Choose a smaller nutrition date range.");
    const data = await readNutrition(user, from, to, { includeEntries: false, includeFrequent: false, entryLimit: 0, entryOffset: 0 });
    return data.days.filter(d => d.count > 0 || d.completeness !== "").map(d => row(d.day, d.day, {
      Day: d.day, ...macroFields(d.totals), "Target calories": d.targetValues.kcal,
      "Target protein": d.targetValues.protein, "Target carbs": d.targetValues.carbs,
      "Target fat": d.targetValues.fat, "Target source": d.targetSource, Status: d.status,
      "Entry count": d.count, Partial: d.partial, Completeness:d.completeness, Confidence:d.confidence,
    }));
  }
  if (kind === "places_daily") {
    if(to>shift(from,30))throw new HttpError(400,"Places exports support up to 31 days per projection.");
    const data=await readPlaces(user,{from,to});
    return data.periods.daily.map(d=>row(d.day,d.day,{Day:d.day,Timezone:data.timezone,"Known milliseconds":d.known,"Movement milliseconds":d.movement,"Unknown milliseconds":d.unknown}));
  }
  if(kind==="places_by_zone"){
    const data=await readPlaces(user,{from,to});
    const zones=new Map(data.byZone.map(z=>[z.id,z]));
    const calendar=activityCalendar(data.timezone);
    const rows:Row[]=[];
    for(const d of data.periods.daily){
      const start=calendar.startOfDay(d.day), end=calendar.startOfDay(shift(d.day,1));
      const totals=new Map<string,{duration:number;count:number}>();
      for(const visit of data.visits){
        const duration=Math.max(0,Math.min(end,visit.end)-Math.max(start,visit.start));
        if(!duration)continue;
        const prior=totals.get(visit.zoneId)??{duration:0,count:0};
        prior.duration+=duration;prior.count++;totals.set(visit.zoneId,prior);
      }
      for(const [id,value] of totals){
        const zone=zones.get(id);
        if(zone)rows.push(row(d.day+":"+id,zone.name,{Day:d.day,"Zone ID":id,Category:zone.category,
          "Duration milliseconds":value.duration,Visits:value.count,Timezone:data.timezone}));
      }
    }
    return bounded(rows);
  }
  if (kind === "movement" || kind === "movement_hourly") {
    const days = await readActivityDays(user, from, to);
    const zone = (await activitySettings(user)).timezone ?? defaultActivityZone;
    if(kind==="movement_hourly")return bounded(days.flatMap(d=>d.buckets.map(b=>row(b.start,b.start,{
      Day:d.day,Start:b.start,End:b.end,Steps:b.steps,Complete:b.complete,Timezone:zone}))));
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
        'Revision',revision,'Logged value',logged_value,'Logged unit',logged_unit,'Base amount per unit',logged_multiplier) AS fields FROM nutrition.entries WHERE user_id=$1 AND day BETWEEN $2 AND $3 ORDER BY id`; break;
    case "foods":
      args = [user];
      sql = `SELECT id AS key,name,jsonb_build_object('Brand',brand,'Category',category,'Unit',unit,'Calories',kcal,
        'Protein',protein,'Carbs',carbs,'Fat',fat,'Amount per piece',amount_per_piece,'Source',source,'Revision',revision,
        'Typical amount',typical,'Favorite',favorite) AS fields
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
    case "training_plan":
      args=[user];
      sql=`SELECT id AS key,name,jsonb_build_object('Split',split,'Weekday',weekday,'Position',position,'Sets',sets,
        'Reps min',reps_min,'Reps max',reps_max,'RIR min',rir_min,'RIR max',rir_max,'Muscle',muscle,
        'Alias',alias,'Per side',per_side,'Technique',technique,'Version',version) AS fields
        FROM training.plan_slots WHERE user_id=$1 AND active ORDER BY split,position,id`; break;
    case "gym_occupancy":
      sql=`SELECT s.id::text||':'||extract(epoch FROM o.hour_start)::text AS key,s.name,
        jsonb_build_object('Day',(o.hour_start AT TIME ZONE s.time_zone)::date::text,'Hour start',o.hour_start,
        'Studio ID',s.id::text,'Observed percent',avg(o.percentage),'Samples',count(*),'Timezone',s.time_zone) AS fields
        FROM occupancy.observations o JOIN occupancy.studios s ON s.id=o.studio_id
        WHERE s.enabled AND (s.shared OR EXISTS(SELECT 1 FROM identity."user" WHERE id=$1 AND role='admin'))
        AND (o.hour_start AT TIME ZONE s.time_zone)::date BETWEEN $2 AND $3
        GROUP BY s.id,s.name,s.time_zone,o.hour_start ORDER BY o.hour_start,s.id`; break;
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
  const rows=bounded((await db.query<Row>(sql + " LIMIT 2501", args)).rows);
  if(kind==="goals"){
    const report=await goalOverview(user);
    if(report.errors.length)throw new HttpError(503,"Goal progress inputs could not be refreshed.");
    const goals=new Map(report.goals.map(g=>[g.id,g]));
    for(const r of rows){
      const g=goals.get(r.key);if(!g)continue;
      Object.assign(r.fields,{"Effective deadline":g.deadline||null,"Current value":g.current?.value??null,"Current label":g.current?.label??null,
        "Current day":g.current?.day??null,"Latest value":g.latest?.value??null,"Latest day":g.latest?.day??null,
        "Metric target":g.targetValue,"Metric unit":g.unit,"Progress percent":g.progress,"Goal status":g.status,
        "Schedule status":g.schedule.status,"Expected progress":g.schedule.expectedProgress,"Schedule delta":g.schedule.difference,
        "Remaining days":g.remainingDays,"Required weekly":g.requiredWeekly});
    }
  }
  return rows;
}
