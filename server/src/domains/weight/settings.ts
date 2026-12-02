import { sourcesFor as goalSources } from "../goals/store.js";
import { db } from "../../shared/database.js";
import { HttpError } from "../../shared/errors.js";
import { Notion } from "../integrations/notion/client.js";

export const defaultTarget = 85;
export const marker = "dacho.me Messungs-ID";

db.exec(`CREATE TABLE IF NOT EXISTS weight_settings (
  user_id TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
  source TEXT UNIQUE,
  target REAL NOT NULL DEFAULT 85 CHECK (target BETWEEN 1 AND 1000)
)`);

db.exec(`CREATE TABLE IF NOT EXISTS body_measurement_sources (
  user_id TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
  source TEXT NOT NULL UNIQUE
)`);

interface Settings { source: string | null; target: number; goalsManaged?: boolean }
export function settingsFor(userId: string): Settings {
  const settings = db.prepare<[string], Settings>("SELECT source,target FROM weight_settings WHERE user_id=?").get(userId) ?? { source: null, target: defaultTarget };
  return { ...settings, ...(goalSources(userId) && { goalsManaged: true }) };
}

export function saveSource(userId: string, source: string, onlyIfMissing = false) {
  db.transaction(() => {
    if (onlyIfMissing && settingsFor(userId).source) return;
    if (db.prepare("SELECT 1 FROM body_measurement_sources WHERE source=?").get(source))
      throw new HttpError(409, "Choose a separate data source from the body measurements table.");
    if (db.prepare("SELECT 1 FROM weight_settings WHERE source=? AND user_id<>?").get(source, userId))
      throw new HttpError(409, "This weight data source is already linked to an account.");
    db.prepare(`INSERT INTO weight_settings (user_id,source) VALUES (?,?)
      ON CONFLICT(user_id) DO UPDATE SET source=excluded.source`).run(userId, source);
  }).immediate();
}

export function saveTarget(userId: string, target: number) {
  db.prepare(`INSERT INTO weight_settings (user_id,target) VALUES (?,?)
    ON CONFLICT(user_id) DO UPDATE SET target=excluded.target`).run(userId, target);
}

export const weightFields = { Messung: "title", Datum: "date", "Gewicht (kg)": "number", Quelle: "select" };

export function bodySourceFor(userId: string) {
  return db.prepare<[string], { source: string }>(
    "SELECT source FROM body_measurement_sources WHERE user_id=?",
  ).get(userId)?.source ?? null;
}

export function saveBodySource(userId: string, source: string, onlyIfMissing = false) {
  db.transaction(() => {
    if (onlyIfMissing && bodySourceFor(userId)) return;
    if (db.prepare("SELECT 1 FROM weight_settings WHERE source=?").get(source))
      throw new HttpError(409, "Choose a separate data source from the weight table.");
    if (db.prepare("SELECT 1 FROM body_measurement_sources WHERE source=? AND user_id<>?").get(source, userId))
      throw new HttpError(409, "This body measurements source is already linked to an account.");
    db.prepare(`INSERT INTO body_measurement_sources (user_id,source) VALUES (?,?)
      ON CONFLICT(user_id) DO UPDATE SET source=excluded.source`).run(userId, source);
  }).immediate();
}

export async function validateSource(notion: Notion, source: string) {
  const data = await notion.source(source);
  for (const [name, type] of Object.entries(weightFields)) {
    if (data.properties[name]?.type !== type)
      throw new HttpError(422, "The weight data source needs the Notion property “" + name + "” (" + type + ").");
  }
  if (data.properties[marker] && data.properties[marker].type !== "rich_text")
    throw new HttpError(422, "The measurement ID in Notion must be a text property.");
  return data;
}
