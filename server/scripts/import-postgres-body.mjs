import { pathToFileURL } from "node:url";
import pg from "pg";
import { migrationLock } from "./postgres-migrations.mjs";

const { dayOf } = await import("../dist/src/shared/calendar.js");
const { createHash } = await import("node:crypto");
const plain = parts => (parts ?? []).map(part => part.plain_text ?? part.text?.content ?? "").join("");
const isActivePage = page => !page.in_trash && !page.archived && !page.is_archived;
const revision = parts => createHash("sha256").update(JSON.stringify(parts)).digest("base64url");
function measurement(page) {
  const stamp = page.properties.Datum?.date?.start;
  const kg = page.properties["Gewicht (kg)"]?.number;
  const day = dayOf(stamp);
  if (!stamp || !day || !Number.isFinite(kg) || kg <= 0) return null;
  return { stamp, day, kg, recordedAt: page.created_time, source: page.properties.Quelle?.select?.name ?? "",
    revision: revision([page.last_edited_time, stamp, kg]) };
}
function bodyMeasurement(page, fields) {
  const measuredAt = page.properties.Date?.date?.start;
  const day = dayOf(measuredAt);
  if (!day) return null;
  const values = fields.flatMap(field => {
    const value = page.properties[field]?.number;
    return Number.isFinite(value) ? [{ field, value }] : [];
  });
  const notes = plain(page.properties.Notes?.rich_text);
  return { day, measuredAt, recordedAt: page.created_time, values, notes,
    revision: revision([page.last_edited_time, measuredAt, values, notes]) };
}

const asNumber = value => typeof value === "number" && Number.isFinite(value) ? value : null;
const asText = property => {
  if (property?.type === "select" || property?.type === "status") return property[property.type]?.name ?? null;
  const text = property?.rich_text ?? property?.title;
  return Array.isArray(text) ? plain(text) : null;
};
const originalTitle = page => asText(Object.values(page.properties).find(property => property.type === "title"));
const measuredInstant = stamp => stamp.length > 10 ? stamp : null;

async function insertWeight(target, source, page) {
  const reading = measurement(page);
  if (!reading) return false;
  const values = [source.owner_id, page.id, source.source_id, originalTitle(page), reading.day,
    measuredInstant(reading.stamp), reading.recordedAt, page.last_edited_time, reading.kg,
    reading.source, asNumber(page.properties["Körperfett (%)"]?.number), asText(page.properties.Messbedingung),
    asText(page.properties.Waage), asText(page.properties.Notiz), asText(page.properties["dacho.me Messungs-ID"]), reading.revision];
  await target.query(`
    INSERT INTO body.weight_entries (user_id,id,legacy_source,original_title,day,measured_at,recorded_at,
      updated_at,kg,source,body_fat_pct,measurement_condition,scale,notes,legacy_booking_id,revision)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
  `, values);
  return true;
}

async function ensureFields(target, owner, names) {
  const fields = new Map();
  for (const [position, name] of names.entries()) {
    const unit = /\(([^()]+)\)$/.exec(name)?.[1] ?? null;
    await target.query(`
      INSERT INTO body.measurement_fields (user_id,original_field_name,unit,position) VALUES ($1,$2,$3,$4)
      ON CONFLICT (user_id,original_field_name) DO NOTHING
    `, [owner, name, unit, position]);
    const { rows: [{ id }] } = await target.query(
      "SELECT id FROM body.measurement_fields WHERE user_id=$1 AND original_field_name=$2", [owner, name],
    );
    fields.set(name, id);
  }
  return fields;
}

async function insertBody(target, source, page, fields) {
  const row = bodyMeasurement(page, [...fields.keys()]);
  if (!row) return false;
  await target.query(`
    INSERT INTO body.measurement_sessions (user_id,id,legacy_source,original_title,day,measured_at,
      recorded_at,updated_at,notes,revision)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
  `, [source.owner_id, page.id, source.source_id, originalTitle(page), row.day, measuredInstant(row.measuredAt),
    row.recordedAt, page.last_edited_time, row.notes, row.revision]);
  for (const value of row.values) {
    await target.query("INSERT INTO body.measurement_values (user_id,session_id,field_id,value) VALUES ($1,$2,$3,$4)",
      [source.owner_id, page.id, fields.get(value.field), value.value]);
  }
  return true;
}

export async function importBodySnapshot(pool, snapshot) {
  const target = await pool.connect();
  let releaseError;
  try {
    await target.query("BEGIN");
    await target.query("SELECT pg_advisory_xact_lock(hashtext($1))", [migrationLock]);
    if (!snapshot) {
      const { rows } = await target.query("SELECT id FROM migration_input.notion_snapshots LIMIT 2");
      if (rows.length !== 1) throw new Error("Choose exactly one Notion snapshot for the Body import.");
      snapshot = rows[0].id;
    }
    const { rows: [prior] } = await target.query("SELECT snapshot_id,summary FROM migration_input.domain_imports WHERE domain='body'");
    if (prior) {
      if (prior.snapshot_id !== snapshot) throw new Error("Body was imported from a different snapshot. Use a fresh rehearsal target.");
      await target.query("COMMIT");
      return { ...prior.summary, replay: true };
    }
    const { rows: sources } = await target.query(`
      SELECT owner_id,source_id,purposes,schema_body,property_order
      FROM migration_input.notion_sources
      WHERE snapshot_id=$1 AND schema_body IS NOT NULL AND purposes && ARRAY['body','body_history','weight']
      ORDER BY owner_id, NOT ('body'=ANY(purposes)), source_id
    `, [snapshot]);
    const summary = { weight: 0, sessions: 0, invalid: 0, archived: 0 };
    for (const source of sources) {
      const weight = source.purposes.includes("weight");
      const names = source.property_order.filter(name => source.schema_body.properties?.[name]?.type === "number");
      const fields = weight ? null : await ensureFields(target, source.owner_id, names);
      const { rows } = await target.query(`
        SELECT page_id,body FROM migration_input.notion_pages
        WHERE snapshot_id=$1 AND owner_id=$2 AND source_id=$3 ORDER BY page_id
      `, [snapshot, source.owner_id, source.source_id]);
      for (const { page_id: id, body: page } of rows) {
        if (!isActivePage(page)) {
          summary.archived++;
          continue;
        }
        const imported = weight ? await insertWeight(target, source, page) : await insertBody(target, source, page, fields);
        if (imported) {
          summary[weight ? "weight" : "sessions"]++;
          continue;
        }
        await target.query(`
          INSERT INTO migration_input.transform_issues (snapshot_id,owner_id,source_id,page_id,domain,reason)
          VALUES ($1,$2,$3,$4,'body',$5)
        `, [snapshot, source.owner_id, source.source_id, id, weight ? "missing_weight_or_date" : "missing_date"]);
        summary.invalid++;
      }
    }
    await target.query("INSERT INTO migration_input.domain_imports (domain,snapshot_id,summary) VALUES ('body',$1,$2)", [snapshot, summary]);
    await target.query("COMMIT");
    return { ...summary, replay: false };
  } catch (error) {
    try {
      await target.query("ROLLBACK");
    } catch (rollbackError) {
      releaseError = rollbackError;
    }
    throw error;
  } finally {
    target.release(releaseError);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("Set DATABASE_URL to a migrated rehearsal database with a staged Notion snapshot.");
  const pool = new pg.Pool({ connectionString });
  try {
    const result = await importBodySnapshot(pool, process.env.DACHO_NOTION_SNAPSHOT_ID);
    console.log(`Body import ${result.replay ? "replay" : "completed"}; records requiring review: ${result.invalid}.`);
  } catch (error) {
    if (error.code) console.error(`Body import failed (database error ${error.code}).`);
    else console.error("Body import failed while validating the protected snapshot.");
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
