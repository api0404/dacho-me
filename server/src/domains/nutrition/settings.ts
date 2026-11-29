import { db } from "../../shared/database.js";
import { adminEmail } from "../../shared/config.js";
import { HttpError } from "../../shared/errors.js";
import { connection, unseal } from "../boostcamp/storage.js";
import { Notion, uuid } from "./notion.js";

db.exec(`CREATE TABLE IF NOT EXISTS nutrition_settings (
  user_id TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
  catalog TEXT NOT NULL, entries TEXT NOT NULL, daily TEXT NOT NULL, goals TEXT
)`);

export interface Sources { catalog: string; entries: string; daily: string; goals: string | null }
export function sourcesFor(userId: string) {
  return db.prepare<[string], Sources>("SELECT catalog, entries, daily, goals FROM nutrition_settings WHERE user_id=?").get(userId);
}
export function notionFor(userId: string) {
  const secret = connection(userId)?.notion_secret;
  return secret ? new Notion(unseal(userId, "notion", secret)) : null;
}
export function assertSourcesOwned(userId: string, sources: Sources) {
  const ids = [sources.catalog, sources.entries, sources.daily, sources.goals];
  const taken = db.prepare(`SELECT 1 FROM nutrition_settings WHERE user_id<>? AND (
    catalog IN (?,?,?,?) OR entries IN (?,?,?,?) OR daily IN (?,?,?,?) OR goals IN (?,?,?,?)
  ) LIMIT 1`).get(userId, ...ids, ...ids, ...ids, ...ids);
  if (taken) throw new HttpError(409, "A Notion nutrition data source is already assigned to another account.");
}
export function saveSources(userId: string, sources: Sources, onlyIfMissing = false) {
  const operation = onlyIfMissing ? "INSERT OR IGNORE" : "INSERT OR REPLACE";
  db.transaction(() => {
    if (onlyIfMissing && sourcesFor(userId)) return;
    assertSourcesOwned(userId, sources);
    db.prepare(operation + " INTO nutrition_settings (user_id,catalog,entries,daily,goals) VALUES (?,?,?,?,?)")
      .run(userId, sources.catalog, sources.entries, sources.daily, sources.goals);
  }).immediate();
}
export function ownerIdentity() {
  if (!adminEmail) throw new Error("ADMIN_EMAIL is missing from the site configuration.");
  const owner = db.prepare<[string], { id: string }>(
    "SELECT id FROM user WHERE lower(email)=? AND role='admin' AND emailVerified=1",
  ).get(adminEmail);
  if (!owner) throw new Error("The configured verified administrator account was not found.");
  return owner.id;
}

export const catalogFields = {
  "Lebensmittel": "title", "Marke": "rich_text", "Kategorie": "select", "Basis": "select",
  "kcal/100": "number", "Protein/100 (g)": "number", "Kohlenhydrate/100 (g)": "number",
  "Fett/100 (g)": "number", "Quelle": "select", "Hinweise": "rich_text", "Favorit": "checkbox",
  "Typische Menge": "number", "Historische Nennungen": "number",
};
export const entryFields = {
  "Eintrag": "title", "Datum": "date", "Lebensmittel": "relation", "Tageslog": "relation",
  "Menge": "number", "Einheit": "select", "Kalorien (kcal)": "number", "Protein (g)": "number",
  "Kohlenhydrate (g)": "number", "Fett (g)": "number", "Mengenstatus": "select",
  "Quelle": "select", "Notiz": "rich_text",
};
export const goalFields = { "Ziel": "title", "Kalorien": "number", "Protein": "number", "Fett": "number" };
export const dailyFields = { Tag: "title", Datum: "date", Vollständigkeit: "select" };
export const requestProperty = "dacho.me Buchungs-ID";

export async function validateSources(notion: Notion, settings: Sources) {
  if (new Set(Object.values(settings).filter(Boolean)).size !== Object.values(settings).filter(Boolean).length)
    throw new HttpError(400, "Choose a different data source for each purpose.");
  for (const [label, id, fields] of [
    ["Food catalog", settings.catalog, catalogFields],
    ["Food entries", settings.entries, entryFields],
    ["Daily log", settings.daily, dailyFields],
    ["Goals", settings.goals, goalFields],
  ] as const) {
    if (!id) continue;
    const source = await notion.source(id);
    for (const [field, type] of Object.entries(fields)) {
      if (source.properties[field]?.type !== type)
        throw new HttpError(422, label + " needs the Notion property “" + field + "” (" + type + ").");
    }
    if (label === "Food entries") {
      for (const [field, target] of [["Lebensmittel", settings.catalog], ["Tageslog", settings.daily]]) {
        const relation = source.properties[field].relation;
        if (!relation || Array.isArray(relation) || !relation.data_source_id || uuid(relation.data_source_id) !== target)
          throw new HttpError(422, "The “" + field + "” relation must point to the configured data source.");
      }
      const marker = source.properties[requestProperty];
      if (marker && marker.type !== "rich_text")
        throw new HttpError(422, "The booking ID property must be a Notion text property.");
    }
  }
}
