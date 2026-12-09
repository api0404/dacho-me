import { pathToFileURL } from "node:url";
import pg from "pg";
import { migrationLock } from "./postgres-migrations.mjs";
import { logRow, planRow } from "./training-legacy.mjs";

const active = page=>!page.in_trash&&!page.archived&&!page.is_archived;
const unanimous = values=>{
  const unique=[...new Set(values.filter(value=>value!==null&&value!==""))];
  return unique.length===1 ? unique[0] : null;
};
const groupBy = (values,key)=>{
  const groups=new Map();
  for (const value of values) {
    const id=key(value), group=groups.get(id)??[];
    group.push(value);
    groups.set(id,group);
  }
  return groups;
};

export async function importTrainingSnapshot(pool,snapshot) {
  const target=await pool.connect();
  let releaseError;
  try {
    await target.query("BEGIN");
    await target.query("SELECT pg_advisory_xact_lock(hashtext($1))",[migrationLock]);
    if (!snapshot) {
      const {rows}=await target.query("SELECT id FROM migration_input.notion_snapshots LIMIT 2");
      if (rows.length!==1) throw new Error("Choose exactly one Notion snapshot for Training.");
      snapshot=rows[0].id;
    }
    const {rows:[prior]}=await target.query("SELECT snapshot_id,summary FROM migration_input.domain_imports WHERE domain='training'");
    if (prior) {
      if (prior.snapshot_id!==snapshot) throw new Error("Training was imported from a different snapshot.");
      await target.query("COMMIT");
      return {...prior.summary,replay:true};
    }
    const {rows}=await target.query(`
      SELECT p.owner_id,p.source_id,p.page_id,p.body,s.purposes
      FROM migration_input.notion_pages p JOIN migration_input.notion_sources s USING (snapshot_id,owner_id,source_id)
      WHERE p.snapshot_id=$1 AND s.purposes && ARRAY['training_log','training_plan']
      ORDER BY p.body->>'last_edited_time' DESC,p.page_id
    `,[snapshot]);
    const owned=new Map();
    const summary={plans:0,sessions:0,sets:0,invalid:0,archived:0,duplicates:0};
    for (const row of rows) {
      if (!active(row.body)) {
        summary.archived++;
        continue;
      }
      const user=row.owner_id;
      if (row.purposes.includes("training_plan")) {
        const plan=planRow(row.body);
        await target.query(`
          INSERT INTO training.plan_slots (user_id,id,name,alias,split,weekday,position,sets,reps_min,reps_max,
            rir_min,rir_max,muscle,per_side,technique,note,version,active)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
        `,[user,plan.id,plan.name,plan.alias,plan.split,plan.weekday,plan.position,plan.sets,plan.repsMin,plan.repsMax,
          plan.rirMin,plan.rirMax,plan.muscle,plan.perSide,plan.technique,plan.note,plan.version,plan.active&&!!plan.name&&!!plan.split]);
        summary.plans++;
      } else {
        const entry=logRow(row.body);
        if (!entry) {
          await target.query(`
            INSERT INTO migration_input.transform_issues (snapshot_id,owner_id,source_id,page_id,domain,reason)
            VALUES ($1,$2,$3,$4,'training','missing_exercise')
          `,[snapshot,user,row.source_id,row.page_id]);
          summary.invalid++;
          continue;
        }
        const sets=owned.get(user)??new Map();
        if (sets.has(entry.id)) summary.duplicates++;
        else sets.set(entry.id,entry);
        owned.set(user,sets);
      }
    }
    for (const [user,sets] of owned) {
      for (const [id,workout] of groupBy(sets.values(),row=>row.session)) {
        const stamp=key=>unanimous(workout.map(row=>row[key]));
        await target.query(`
          INSERT INTO training.sessions (user_id,id,provider_anchor,day,started_at,completed_at,duration_seconds,split,title,program)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
        `,[user,id,stamp("workoutAnchor")??"",stamp("day"),stamp("startedAt"),stamp("completedAt"),
          stamp("durationSeconds"),stamp("split")??"",stamp("title")??"",stamp("program")??""]);
        summary.sessions++;
      }
      for (const entry of sets.values()) {
        await target.query(`
          INSERT INTO training.exercise_variants (user_id,series,provider_id,name,aliases,mode,per_side)
          VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (user_id,series) DO NOTHING
        `,[user,entry.series,entry.exerciseSourceId,entry.exercise,entry.names,entry.mode,entry.perSide]);
        await target.query(`
          INSERT INTO training.sets (user_id,id,source_page_id,session_id,series,provider_set_id,signature,
            exercise_position,set_position,load,reps,rir,set_type,note)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
        `,[user,entry.id,entry.pageId,entry.session,entry.series,entry.setSourceId,
          entry.setSignature===null?null:JSON.stringify(entry.setSignature),entry.exerciseOrder,entry.order,
          entry.load,entry.reps,entry.rir,entry.setType,entry.note]);
        summary.sets++;
      }
    }
    await target.query("INSERT INTO migration_input.domain_imports (domain,snapshot_id,summary) VALUES ('training',$1,$2)",[snapshot,summary]);
    await target.query("COMMIT");
    return {...summary,replay:false};
  } catch (error) {
    try { await target.query("ROLLBACK"); }
    catch (rollbackError) { releaseError=rollbackError; }
    throw error;
  } finally { target.release(releaseError); }
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  if (!process.env.DATABASE_URL) throw new Error("Set DATABASE_URL for an isolated migration target.");
  const pool=new pg.Pool({connectionString:process.env.DATABASE_URL});
  try {
    const result=await importTrainingSnapshot(pool,process.env.DACHO_NOTION_SNAPSHOT_ID);
    console.log(`Training import ${result.replay?"replay":"completed"}; records requiring review: ${result.invalid}.`);
  } catch (error) {
    if (error.code) console.error(`Training import failed (database error ${error.code}).`);
    else console.error("Training import failed while validating the protected snapshot.");
    process.exitCode=1;
  } finally { await pool.end(); }
}
