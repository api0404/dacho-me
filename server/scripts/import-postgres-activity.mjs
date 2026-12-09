import { pathToFileURL } from "node:url";
import BetterSqlite3 from "better-sqlite3";
import pg from "pg";
import { migrationLock } from "./postgres-migrations.mjs";

const { activityCalendar, calendarDate, defaultActivityZone, readBuckets } = await import("../dist/src/domains/activity/model.js");
const active = page => !page.in_trash && !page.archived && !page.is_archived;
const property = (page, name) => (page.properties[name]?.rich_text ?? []).map(part => part.plain_text ?? part.text?.content ?? "").join("");

export async function importActivitySnapshot(pool, source, snapshot) {
  const target = await pool.connect();
  let releaseError;
  try {
    await target.query("BEGIN");
    await target.query("SELECT pg_advisory_xact_lock(hashtext($1))", [migrationLock]);
    if (!snapshot) {
      const { rows } = await target.query("SELECT id FROM migration_input.notion_snapshots LIMIT 2");
      if (rows.length !== 1) throw new Error("Choose exactly one Notion snapshot for Activity.");
      snapshot = rows[0].id;
    }
    const { rows: [prior] } = await target.query("SELECT snapshot_id,summary FROM migration_input.domain_imports WHERE domain='activity'");
    if (prior) {
      if (prior.snapshot_id !== snapshot) throw new Error("Activity was imported from a different snapshot.");
      await target.query("COMMIT");
      return { ...prior.summary,replay:true };
    }
    const { rows } = await target.query(`
      SELECT p.owner_id,p.source_id,p.page_id,p.body,s.purposes
      FROM migration_input.notion_pages p JOIN migration_input.notion_sources s USING (snapshot_id,owner_id,source_id)
      WHERE p.snapshot_id=$1 AND s.purposes && ARRAY['activity','activity_history']
      ORDER BY NOT ('activity'=ANY(s.purposes)),p.owner_id,p.page_id
    `,[snapshot]);
    const summary = { hours:0, invalid:0, archived:0 };
    const timezone = source.prepare("SELECT timezone FROM activity_settings WHERE user_id=?");
    const highWater = source.prepare("SELECT captures FROM activity_checkpoints WHERE user_id=? AND source=? AND day=?");
    const buckets = new Map();
    for (const row of rows) {
      const page = row.body;
      if (!active(page)) {
        summary.archived++;
        continue;
      }
      const day = page.properties.Date?.date?.start;
      const zone = property(page,"Timezone");
      const configured = timezone.get(row.owner_id)?.timezone ?? defaultActivityZone;
      const issue = async reason => {
        await target.query(`
          INSERT INTO migration_input.transform_issues (snapshot_id,owner_id,source_id,page_id,domain,reason)
          VALUES ($1,$2,$3,$4,'activity',$5)
          ON CONFLICT (snapshot_id,owner_id,source_id,page_id,domain) DO UPDATE SET reason=excluded.reason
        `,[snapshot,row.owner_id,row.source_id,row.page_id,reason]);
        summary.invalid++;
      };
      if (!Number.isFinite(calendarDate(day)) || zone!==configured || property(page,"Source")!=="apple_health" || property(page,"Device")!=="iphone") {
        await issue("invalid_day_or_source");
        continue;
      }
      let steps,captures,checkpoints;
      try {
        const schedule=activityCalendar(zone).buckets(day);
        steps=readBuckets(property(page,"Hourly Steps"),schedule);
        captures=readBuckets(property(page,"Capture Times"),schedule,true);
        checkpoints=readBuckets(highWater.get(row.owner_id,row.source_id,day)?.captures??"{}",schedule,true);
        if (!Object.keys(steps).length || Object.keys(steps).length!==Object.keys(captures).length ||
            Object.keys(steps).some(slot=>captures[slot]===undefined)) throw new Error("Mismatched values.");
      } catch {
        await issue("invalid_hourly_values");
        continue;
      }
      let conflict=false;
      for (const [slot,value] of Object.entries(steps)) {
        const key=JSON.stringify([row.owner_id,slot]), existing=buckets.get(key);
        const capture=captures[slot], high=Math.max(capture,checkpoints[slot]??capture,existing?.high??capture);
        if (existing && existing.capture===capture && existing.value!==value) {
          conflict=true;
          continue;
        }
        if (!existing || existing.capture<capture) buckets.set(key,{ owner:row.owner_id,day,slot,value,capture,high });
        else existing.high=high;
      }
      if (conflict) await issue("conflicting_capture");
    }
    const values=[...buckets.values()];
    for (let offset=0;offset<values.length;offset+=500) {
      await target.query(`
        INSERT INTO activity.hourly_observations (user_id,day,start_at,steps,captured_at,high_water_at)
        SELECT owner,day,slot,value,to_timestamp(capture/1000.0),to_timestamp(high/1000.0)
        FROM jsonb_to_recordset($1::jsonb) AS row(owner text,day date,slot timestamptz,value integer,capture bigint,high bigint)
      `, [JSON.stringify(values.slice(offset,offset+500))]);
    }
    summary.hours=values.length;
    await target.query("INSERT INTO migration_input.domain_imports (domain,snapshot_id,summary) VALUES ('activity',$1,$2)",[snapshot,summary]);
    await target.query("COMMIT");
    return { ...summary,replay:false };
  } catch (error) {
    try { await target.query("ROLLBACK"); }
    catch (rollbackError) { releaseError=rollbackError; }
    throw error;
  } finally { target.release(releaseError); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.env.DATABASE_URL || !process.env.DACHO_SQLITE_BACKUP)
    throw new Error("Set DATABASE_URL and DACHO_SQLITE_BACKUP for an isolated migration target.");
  const pool = new pg.Pool({ connectionString:process.env.DATABASE_URL });
  const source = new BetterSqlite3(process.env.DACHO_SQLITE_BACKUP,{readonly:true,fileMustExist:true});
  try {
    const result = await importActivitySnapshot(pool,source,process.env.DACHO_NOTION_SNAPSHOT_ID);
    console.log(`Activity import ${result.replay?"replay":"completed"}; records requiring review: ${result.invalid}.`);
  } catch (error) {
    if (error.code) console.error(`Activity import failed (database error ${error.code}).`);
    else console.error("Activity import failed while validating the protected snapshot.");
    process.exitCode=1;
  } finally { source.close(); await pool.end(); }
}
