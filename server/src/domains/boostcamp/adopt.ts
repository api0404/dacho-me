import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { adminEmail } from "../../shared/config.js";
import { db } from "../../shared/database.js";
import { connection, minimumIntervalMinutes, seal } from "../integrations/connection-store.js";
import { sealNotionToken } from "../integrations/notion/connection.js";
import { intervalMs, legacySource, stateDirectory } from "./storage.js";

const chunks: Buffer[] = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const legacy = JSON.parse(Buffer.concat(chunks).toString("utf8"));
const owner = db.prepare<[string], { id: string }>("SELECT id FROM user WHERE lower(email)=? AND role='admin' AND emailVerified=1").get(adminEmail);
if (!owner) throw new Error("The configured dacho.me administrator must already have a verified account.");
if (db.prepare("SELECT 1 FROM user_profiles WHERE slug='boostcamp'").get())
  throw new Error("An existing public profile already uses /boostcamp.");
const existing = connection(owner.id);
if (existing?.notion_source && existing.notion_source !== legacySource)
  throw new Error("The administrator already has a different Notion connection.");
if (!legacy.notionToken || !legacy.refreshToken || !legacy.state) throw new Error("The existing sync state is incomplete.");

if (!existing?.notion_source) {
  const directory = stateDirectory(owner.id, legacySource);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  for (const [name, content] of [
    ["state.sqlite", Buffer.from(legacy.state, "base64")],
    ["settings.json", Buffer.from(legacy.settings || '{"archived_weight_unit":"lb"}')],
  ] as const) {
    await writeFile(path.join(directory, name), content, { mode: 0o600, flag: "wx" }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "EEXIST") throw error;
    });
  }
  const lastSuccess = Date.parse(legacy.health?.last_success || "") || null;
  const lastAttempt = Date.parse(legacy.health?.last_attempt || "") || null;
  const { workouts, create, update, unchanged, attention } = legacy.health || {};
  db.prepare(`INSERT INTO boostcamp_connections
    (user_id, notion_source, notion_secret, boostcamp_secret, cutoff, next_run, last_attempt, last_success, summary)
    VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET notion_source=excluded.notion_source,
    notion_secret=excluded.notion_secret, boostcamp_secret=excluded.boostcamp_secret, cutoff=excluded.cutoff,
    next_run=excluded.next_run,last_attempt=excluded.last_attempt,last_success=excluded.last_success,summary=excluded.summary`)
    .run(owner.id, legacySource, sealNotionToken(owner.id, legacy.notionToken), seal(owner.id, "boostcamp", legacy.refreshToken),
         "2026-11-20", Date.now() + intervalMs(existing?.interval_minutes ?? minimumIntervalMinutes), lastAttempt, lastSuccess,
         lastSuccess ? JSON.stringify({ workouts, create, update, unchanged, attention }) : null);
}
console.log("Existing Boostcamp sync connected to the verified dacho.me administrator.");
db.close();
