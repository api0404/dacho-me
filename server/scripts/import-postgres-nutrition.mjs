import { pathToFileURL } from "node:url";
import pg from "pg";
import { migrationLock } from "./postgres-migrations.mjs";

const vienna = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Vienna", year: "numeric", month: "2-digit", day: "2-digit" });
const date = value => typeof value === "string" && Number.isFinite(Date.parse(value))
  ? (/^\d{4}-\d{2}-\d{2}$/.test(value) ? value : vienna.format(new Date(value))) : null;
const active = page => !page.in_trash && !page.archived && !page.is_archived;
const property = (page, name) => page.properties?.[name];
const label = (page, name) => property(page, name)?.select?.name ?? "";
const number = (page, name) => Number.isFinite(property(page, name)?.number) ? property(page, name).number : null;
const text = (page, name) => (property(page, name)?.title ?? property(page, name)?.rich_text ?? [])
  .map(part => part.plain_text ?? part.text?.content ?? "").join("");
const entryMacros = ["Kalorien (kcal)", "Protein (g)", "Kohlenhydrate (g)", "Fett (g)"];
const foodMacros = ["kcal/100", "Protein/100 (g)", "Kohlenhydrate/100 (g)", "Fett/100 (g)"];
const key = (owner, id) => JSON.stringify([owner, id]);

function originalQuantity(page) {
  try {
    const value = JSON.parse(text(page, "dacho.me Erfasste Menge"));
    if (Number.isFinite(value?.value) && value.value > 0 && ["g","kg","ml","l","piece","serving"].includes(value.unit) &&
        Number.isFinite(value.baseAmountPerUnit) && value.baseAmountPerUnit > 0 && typeof value.estimated === "boolean")
      return [value.value, value.unit, value.baseAmountPerUnit, value.estimated];
  } catch {
    // Older entries may have no captured original quantity.
  }
  return [null, null, null, null];
}

export async function importNutritionSnapshot(pool, snapshot) {
  const db = await pool.connect();
  let releaseError;
  try {
    await db.query("BEGIN");
    await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [migrationLock]);
    if (!snapshot) {
      const { rows } = await db.query("SELECT id FROM migration_input.notion_snapshots LIMIT 2");
      if (rows.length !== 1) throw new Error("Choose exactly one Notion snapshot for Nutrition.");
      snapshot = rows[0].id;
    }
    const { rows: [prior] } = await db.query("SELECT snapshot_id,summary FROM migration_input.domain_imports WHERE domain='nutrition'");
    if (prior) {
      if (prior.snapshot_id !== snapshot) throw new Error("Nutrition was imported from a different snapshot.");
      await db.query("COMMIT");
      return { ...prior.summary, replay: true };
    }
    const { rows: records } = await db.query(`
      SELECT p.owner_id,p.source_id,p.page_id,p.body,s.purposes
      FROM migration_input.notion_pages p JOIN migration_input.notion_sources s USING (snapshot_id,owner_id,source_id)
      WHERE p.snapshot_id=$1 AND s.purposes && ARRAY['food_catalog','nutrition_daily','nutrition_entries','nutrition_targets']
      ORDER BY p.owner_id,p.page_id
    `, [snapshot]);
    const pages = records.filter(record => active(record.body));
    const summary = { foods: 0, entries: 0, reports: 0, targets: 0, missingReferences: 0, invalid: 0 };
    const foods = new Set(), days = new Map(), reportDay = new Map(), targets = new Map();
    const seen = new Set();
    async function issue(row, reason) {
      await db.query(`
        INSERT INTO migration_input.transform_issues (snapshot_id,owner_id,source_id,page_id,domain,reason)
        VALUES ($1,$2,$3,$4,'nutrition',$5) ON CONFLICT DO NOTHING
      `, [snapshot,row.owner_id,row.source_id,row.page_id,reason]);
    }
    for (const row of pages.filter(record => record.purposes.includes("food_catalog"))) {
      const foodKey = key(row.owner_id,row.page_id), page = row.body;
      if (foods.has(foodKey)) continue;
      const basis = { "100 g": "g", "100 ml": "ml" }[label(page,"Basis")] ?? null;
      await db.query(`
        INSERT INTO nutrition.foods (user_id,id,name,brand,category,unit,kcal,protein,carbs,fat,source,notes,
          favorite,typical,mentions,amount_per_piece,revision)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
      `, [row.owner_id,row.page_id,text(page,"Lebensmittel"),text(page,"Marke"),label(page,"Kategorie"),basis,
        ...foodMacros.map(name => number(page,name)),label(page,"Quelle"),text(page,"Hinweise"),
        property(page,"Favorit")?.checkbox === true,number(page,"Typische Menge"),number(page,"Historische Nennungen") ?? 0,
        number(page,"Menge pro Stück"),page.last_edited_time ?? row.page_id]);
      foods.add(foodKey);
      summary.foods++;
    }
    const reports = [];
    for (const row of pages.filter(record => record.purposes.includes("nutrition_daily"))) {
      const page = row.body, day = date(property(page,"Datum")?.date?.start);
      if (!day) { await issue(row, "invalid_report_date"); summary.invalid++; continue; }
      const reportKey = key(row.owner_id,row.page_id);
      if (reportDay.has(reportKey)) continue;
      const dayKey = key(row.owner_id, day), current = days.get(dayKey);
      const completeness = label(page,"Vollständigkeit"), confidence = label(page,"Sicherheit");
      days.set(dayKey, { user: row.owner_id, day,
        completeness: current && current.completeness !== completeness ? "Unvollständig" : completeness,
        confidence: current && current.confidence !== confidence ? "" : confidence });
      reportDay.set(reportKey, day);
      reports.push({ row, day, completeness, confidence });
    }
    async function insertDay(dayState) {
      await db.query("INSERT INTO nutrition.days (user_id,day,completeness,confidence) VALUES ($1,$2,$3,$4)",
        [dayState.user,dayState.day,dayState.completeness,dayState.confidence]);
    }
    for (const dayState of days.values()) await insertDay(dayState);
    for (const { row, day, completeness, confidence } of reports) {
      const page = row.body;
      await db.query(`
        INSERT INTO nutrition.reported_days (user_id,day,id,name,kcal,protein,carbs,fat,min_kcal,max_kcal,weight_kg,
          completeness,confidence,notes,source) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
      `, [row.owner_id,day,row.page_id,text(page,"Tag"),...entryMacros.map(name => number(page,name)),
        number(page,"Kalorien min"),number(page,"Kalorien max"),number(page,"Gewicht (kg)"),completeness,confidence,
        text(page,"Notizen"),label(page,"Quelle")]);
      summary.reports++;
    }
    for (const row of pages.filter(record => record.purposes.includes("nutrition_entries"))) {
      const entryKey = key(row.owner_id,row.page_id), page = row.body;
      if (seen.has(entryKey)) continue;
      const stamp = property(page,"Datum")?.date?.start;
      const day = date(stamp);
      if (!day) { await issue(row, "invalid_entry_date"); summary.invalid++; continue; }
      const sourceFood = property(page,"Lebensmittel")?.relation?.[0]?.id ?? null;
      const foodId = foods.has(key(row.owner_id,sourceFood)) ? sourceFood : null;
      const sourceDay = property(page,"Tageslog")?.relation?.[0]?.id;
      if ((sourceFood && !foodId) || (sourceDay && reportDay.get(key(row.owner_id,sourceDay)) !== day)) {
        await issue(row, !foodId && sourceFood ? "unresolved_food" : "unresolved_daily_report");
        summary.missingReferences++;
      }
      const dayKey = key(row.owner_id,day);
      if (!days.has(dayKey)) {
        await insertDay({ user: row.owner_id, day, completeness: "Vollständig", confidence: "" });
        days.set(dayKey, true);
      }
      await db.query(`
        INSERT INTO nutrition.entries (user_id,id,food_id,day,consumed_at,created_at,name,quantity,unit,kcal,protein,carbs,fat,
          quantity_status,source,notes,logged_value,logged_unit,logged_multiplier,logged_estimated,booking_id,revision)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)
      `, [row.owner_id,row.page_id,foodId,day,stamp.includes("T") ? stamp : null,page.created_time ?? day,
        text(page,"Eintrag"),number(page,"Menge"),label(page,"Einheit"),...entryMacros.map(name => number(page,name)),
        label(page,"Mengenstatus"),label(page,"Quelle"),text(page,"Notiz"),...originalQuantity(page),
        text(page,"dacho.me Buchungs-ID") || null,page.last_edited_time ?? row.page_id]);
      seen.add(entryKey);
      summary.entries++;
    }
    for (const row of pages.filter(record => record.purposes.includes("nutrition_targets") && text(record.body,"Ziel") === "Tagesziele")) {
      const page = row.body;
      const [kcal,protein,fat] = ["Kalorien","Protein","Fett"].map(name => number(page,name));
      if (kcal === null || protein === null || fat === null || kcal <= 0 || protein < 0 || fat < 0 || kcal < 4*protein+9*fat) {
        await issue(row, "invalid_targets"); summary.invalid++; continue;
      }
      const prior = targets.get(row.owner_id);
      if (prior) {
        await issue(row, "multiple_target_profiles");
        summary.invalid++;
      }
      if (!prior || (page.last_edited_time ?? "") > prior.edited)
        targets.set(row.owner_id, { kcal, protein, fat, edited: page.last_edited_time ?? "" });
    }
    for (const [user, target] of targets) {
      await db.query("INSERT INTO nutrition.targets (user_id,kcal,protein,fat) VALUES ($1,$2,$3,$4)", [user,target.kcal,target.protein,target.fat]);
      summary.targets++;
    }
    await db.query("INSERT INTO migration_input.domain_imports (domain,snapshot_id,summary) VALUES ('nutrition',$1,$2)", [snapshot,summary]);
    await db.query("COMMIT");
    return { ...summary, replay: false };
  } catch (error) {
    try { await db.query("ROLLBACK"); }
    catch (rollbackError) { releaseError = rollbackError; }
    throw error;
  } finally { db.release(releaseError); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.env.DATABASE_URL) throw new Error("Set DATABASE_URL to a migrated PostgreSQL target.");
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  try {
    const result = await importNutritionSnapshot(pool, process.env.DACHO_NOTION_SNAPSHOT_ID);
    console.log("Nutrition import:", JSON.stringify(result));
  } catch (error) {
    console.error("Nutrition import failed" + (error.code ? " (database error " + error.code + ")." : " while validating the snapshot."));
    process.exitCode = 1;
  } finally { await pool.end(); }
}
