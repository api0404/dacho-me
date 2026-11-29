import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { authSecret } from "../../shared/config.js";
import { db } from "../../shared/database.js";

export const minimumIntervalMinutes = 20;
// Existing credential ciphertext is bound to this key namespace and to its user and field.
const key = createHmac("sha256", authSecret).update("dacho:boostcamp:credentials:v1").digest();

// Notion and Boostcamp share this persisted account record.
db.exec(`CREATE TABLE IF NOT EXISTS boostcamp_connections (
  user_id TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
  notion_source TEXT UNIQUE,
  notion_secret TEXT,
  boostcamp_secret TEXT,
  cutoff TEXT NOT NULL,
  interval_minutes INTEGER NOT NULL DEFAULT ${minimumIntervalMinutes}
    CHECK (typeof(interval_minutes) = 'integer' AND interval_minutes >= ${minimumIntervalMinutes}),
  next_run INTEGER,
  last_attempt INTEGER,
  last_success INTEGER,
  latest_workout_finished_at INTEGER,
  last_error TEXT,
  summary TEXT,
  activity TEXT
)`);
const columns = db.pragma("table_info(boostcamp_connections)") as { name: string }[];
if (!columns.some(column => column.name === "interval_minutes")) {
  db.exec(`ALTER TABLE boostcamp_connections ADD COLUMN interval_minutes INTEGER NOT NULL DEFAULT ${minimumIntervalMinutes}
    CHECK (typeof(interval_minutes) = 'integer' AND interval_minutes >= ${minimumIntervalMinutes})`);
}
if (!columns.some(column => column.name === "latest_workout_finished_at")) {
  db.exec("ALTER TABLE boostcamp_connections ADD COLUMN latest_workout_finished_at INTEGER");
}

if (!columns.some(column => column.name === "activity")) {
  db.exec("ALTER TABLE boostcamp_connections ADD COLUMN activity TEXT");
}

export interface Connection {
  user_id: string;
  notion_source: string | null;
  notion_secret: string | null;
  boostcamp_secret: string | null;
  cutoff: string;
  interval_minutes: number;
  next_run: number | null;
  last_attempt: number | null;
  last_success: number | null;
  latest_workout_finished_at: number | null;
  last_error: string | null;
  summary: string | null;
  activity: string | null;
}

export function seal(userId: string, field: string, value: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(JSON.stringify([userId, field])));
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64url");
}

export function unseal(userId: string, field: string, value: string) {
  const encrypted = Buffer.from(value, "base64url");
  const cipher = createDecipheriv("aes-256-gcm", key, encrypted.subarray(0, 12));
  cipher.setAAD(Buffer.from(JSON.stringify([userId, field])));
  cipher.setAuthTag(encrypted.subarray(12, 28));
  return Buffer.concat([cipher.update(encrypted.subarray(28)), cipher.final()]).toString("utf8");
}

export function connection(userId: string) {
  return db.prepare<[string], Connection>("SELECT * FROM boostcamp_connections WHERE user_id=?").get(userId);
}

export function ensureConnection(userId: string) {
  const cutoff = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Vienna" }).format(new Date());
  db.prepare("INSERT OR IGNORE INTO boostcamp_connections (user_id, cutoff) VALUES (?,?)").run(userId, cutoff);
}
