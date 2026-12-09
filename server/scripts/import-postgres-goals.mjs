import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { migrationLock } from "./postgres-migrations.mjs";

const { createdDay } = await import("../dist/src/domains/goals/model.js");
const active = page => !page.in_trash && !page.archived && !page.is_archived;
const propertyText = (page, name) => (page.properties[name]?.rich_text ?? page.properties[name]?.title ?? [])
  .map(part => part.plain_text ?? part.text?.content ?? "").join("");
const date = (page, name) => page.properties[name]?.date?.start ?? null;
const numeric = (page, name) => Number.isFinite(page.properties[name]?.number) ? page.properties[name].number : null;
const valid = value => typeof value === "string" && Number.isFinite(Date.parse(value));
const revision = page => createHash("sha256").update(JSON.stringify([page.id,page.last_edited_time])).digest("base64url");
function baseline(page) {
  try {
    const value = JSON.parse(propertyText(page,"Baseline"));
    if (Number.isFinite(value?.value) && valid(value.day) && typeof value.label === "string") return value;
  } catch {
    // The protected source retains unparseable legacy metadata.
  }
  return null;
}

export async function importGoalsSnapshot(pool, snapshot) {
  const target = await pool.connect();
  let releaseError;
  try {
    await target.query("BEGIN");
    await target.query("SELECT pg_advisory_xact_lock(hashtext($1))", [migrationLock]);
    if (!snapshot) {
      const { rows } = await target.query("SELECT id FROM migration_input.notion_snapshots LIMIT 2");
      if (rows.length !== 1) throw new Error("Choose exactly one Notion snapshot for the Goals import.");
      snapshot = rows[0].id;
    }
    const { rows: [prior] } = await target.query("SELECT snapshot_id,summary FROM migration_input.domain_imports WHERE domain='goals'");
    if (prior) {
      if (prior.snapshot_id !== snapshot) throw new Error("Goals were imported from a different snapshot.");
      await target.query("COMMIT");
      return { ...prior.summary, replay: true };
    }
    const { rows } = await target.query(`
      SELECT p.owner_id,p.source_id,p.page_id,p.body,s.purposes
      FROM migration_input.notion_pages p JOIN migration_input.notion_sources s USING (snapshot_id,owner_id,source_id)
      WHERE p.snapshot_id=$1 AND s.purposes && ARRAY['goals','milestones']
      ORDER BY NOT ('milestones'=ANY(s.purposes)),p.owner_id,p.page_id
    `, [snapshot]);
    const summary = { milestones: 0, goals: 0, invalid: 0, archived: 0 };
    const seenMilestones = new Set();
    for (const row of rows) {
      const page = row.body;
      if (!active(page)) {
        summary.archived++;
        continue;
      }
      const key = [row.owner_id, row.page_id];
      const name = propertyText(page,"Name");
      const deadline = date(page,"Deadline");
      const booking = propertyText(page,"Request ID") || null;
      const origin = propertyText(page,"Origin");
      const issue = async reason => {
        await target.query(`
          INSERT INTO migration_input.transform_issues (snapshot_id,owner_id,source_id,page_id,domain,reason)
          VALUES ($1,$2,$3,$4,'goals',$5)
        `, [snapshot,row.owner_id,row.source_id,row.page_id,reason]);
        summary.invalid++;
      };
      if (row.purposes.includes("milestones")) {
        if (!valid(deadline)) {
          await issue("missing_milestone_deadline");
          continue;
        }
        await target.query(`
          INSERT INTO goals.milestones (user_id,id,name,deadline,revision,request_id,origin) VALUES ($1,$2,$3,$4,$5,$6,$7)
        `, [...key,name,createdDay(deadline),revision(page),booking,origin]);
        seenMilestones.add(JSON.stringify(key));
        summary.milestones++;
        continue;
      }
      const type = page.properties.Type?.select?.name;
      const created = date(page,"Created") ?? page.created_time;
      if (!["body_weight","weight_reps","sets_reps"].includes(type) || !valid(created)) {
        await issue("missing_goal_type_or_creation");
        continue;
      }
      const originalMilestone = page.properties.Milestone?.relation?.[0]?.id ?? null;
      const milestone = seenMilestones.has(JSON.stringify([row.owner_id,originalMilestone])) ? originalMilestone : null;
      if (originalMilestone && !milestone) await issue("unavailable_milestone");
      const base = baseline(page);
      const achieved = date(page,"Achieved");
      await target.query(`
        INSERT INTO goals.goals (user_id,id,name,type,exercise,target,target_max,repetitions,sets,milestone_id,deadline,
          created_day,created_at,baseline_value,baseline_day,baseline_label,achieved_day,achieved_at,origin,request_id,revision)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)
      `, [...key,name,type,propertyText(page,"Exercise"),numeric(page,"Target weight")??0,numeric(page,"Target maximum"),
        numeric(page,"Repetitions")??0,numeric(page,"Sets")??1,milestone,valid(deadline)?createdDay(deadline):null,
        createdDay(created),created.length>10?created:null,base?.value??null,base?.day??null,base?.label??null,
        valid(achieved)?createdDay(achieved):null,valid(achieved)&&achieved.length>10?achieved:null,origin,booking,revision(page)]);
      summary.goals++;
    }
    await target.query("INSERT INTO migration_input.domain_imports (domain,snapshot_id,summary) VALUES ('goals',$1,$2)", [snapshot,summary]);
    await target.query("COMMIT");
    return { ...summary,replay:false };
  } catch (error) {
    try { await target.query("ROLLBACK"); }
    catch (rollbackError) { releaseError = rollbackError; }
    throw error;
  } finally { target.release(releaseError); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.env.DATABASE_URL) throw new Error("Set DATABASE_URL for an isolated migration target.");
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  try {
    const result = await importGoalsSnapshot(pool,process.env.DACHO_NOTION_SNAPSHOT_ID);
    console.log(`Goals import ${result.replay ? "replay" : "completed"}; records requiring review: ${result.invalid}.`);
  } catch (error) {
    if (error.code) console.error(`Goals import failed (database error ${error.code}).`);
    else console.error("Goals import failed while validating the protected snapshot.");
    process.exitCode = 1;
  } finally { await pool.end(); }
}
