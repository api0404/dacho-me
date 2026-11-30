import { randomBytes, randomUUID } from "node:crypto";
import { db } from "../../shared/database.js";
import { HttpError } from "../../shared/errors.js";
import { tokenHash } from "../../shared/security.js";
import { serialize } from "../../shared/serialize.js";
import { instant, type BucketValues } from "./model.js";

db.exec(`
  CREATE TABLE IF NOT EXISTS activity_settings (
    user_id TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
    source TEXT UNIQUE,
    timezone TEXT
  );
  CREATE TABLE IF NOT EXISTS activity_keys (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
    hash TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    last_used_at INTEGER,
    revoked_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS activity_source_owners (
    source TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS activity_keys_user ON activity_keys(user_id);
  CREATE TABLE IF NOT EXISTS activity_checkpoints (
    user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
    source TEXT NOT NULL,
    day TEXT NOT NULL,
    captures TEXT NOT NULL,
    PRIMARY KEY (user_id, source, day)
  );
  CREATE TABLE IF NOT EXISTS activity_pending (
    user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
    source TEXT NOT NULL,
    day TEXT NOT NULL,
    write_id TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, source, day)
  );
  CREATE TABLE IF NOT EXISTS activity_locks (
    user_id TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
    owner TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS activity_diagnostics (
    user_id TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
    attempted_at INTEGER NOT NULL,
    successful_at INTEGER,
    last_result TEXT
  );
`);

export const activityFields = {
  Day: "title", Date: "date", "Total Steps": "number", "Hourly Steps": "rich_text",
  Source: "rich_text", Device: "rich_text", Timezone: "rich_text", "Observed Hours": "number",
  "Capture Times": "rich_text", "Last Captured At": "date", "Sync ID": "rich_text",
};

const readConfig = db.prepare<[string], { source: string | null; timezone: string | null }>(
  "SELECT source,timezone FROM activity_settings WHERE user_id=?",
);
export function activitySettings(user: string) {
  return readConfig.get(user) ?? { source: null, timezone: null };
}

export const saveActivitySource = db.transaction((user: string, source: string | null, onlyIfMissing = false) => {
  if (onlyIfMissing && activitySettings(user).source) return;
  if (source) {
    const owner = db.prepare<[string], { user_id: string }>("SELECT user_id FROM activity_source_owners WHERE source=?").get(source);
    if (owner && owner.user_id !== user) throw new HttpError(409, "This Daily Activity data source belongs to another account.");
    db.prepare("INSERT OR IGNORE INTO activity_source_owners(source,user_id) VALUES (?,?)").run(source, user);
  }
  db.prepare(`INSERT INTO activity_settings(user_id,source) VALUES (?,?)
    ON CONFLICT(user_id) DO UPDATE SET source=excluded.source`).run(user, source);
}).immediate;

export function pinActivityZone(user: string, timezone: string) {
  db.prepare("UPDATE activity_settings SET timezone=? WHERE user_id=? AND timezone IS NULL").run(timezone, user);
}

const keyPrefix = "dacho_activity_";
export function activityKey(raw: unknown) {
  if (typeof raw !== "string" || !/^dacho_activity_[A-Za-z0-9_-]{43}$/.test(raw)) return;
  return db.prepare<[string], { id: string; user_id: string }>(
    "SELECT id,user_id FROM activity_keys WHERE hash=? AND revoked_at IS NULL",
  ).get(tokenHash(raw));
}

export const issueActivityKey = db.transaction((user: string, name: string) => {
  const active = db.prepare<[string], { count: number }>(
    "SELECT count(*) AS count FROM activity_keys WHERE user_id=? AND revoked_at IS NULL",
  ).get(user)!.count;
  if (active >= 5) throw new HttpError(409, "Revoke an existing Activity key before creating another.");
  const token = keyPrefix + randomBytes(32).toString("base64url");
  const id = randomUUID();
  db.prepare("INSERT INTO activity_keys(id,user_id,hash,name,created_at) VALUES (?,?,?,?,?)")
    .run(id, user, tokenHash(token), name, Date.now());
  return { id, name, token };
}).immediate;

export function revokeActivityKey(user: string, id: string) {
  const result = db.prepare("UPDATE activity_keys SET revoked_at=coalesce(revoked_at,?) WHERE user_id=? AND id=?")
    .run(Date.now(), user, id);
  if (!result.changes) throw new HttpError(404, "Activity key not found.");
}

export function listActivityKeys(user: string) {
  return db.prepare<[string], { id: string; name: string; created_at: number; last_used_at: number | null; revoked_at: number | null }>(
    "SELECT id,name,created_at,last_used_at,revoked_at FROM activity_keys WHERE user_id=? ORDER BY created_at DESC LIMIT 50",
  ).all(user).map(row => ({
    id: row.id, name: row.name, createdAt: instant(row.created_at),
    lastUsedAt: row.last_used_at === null ? null : instant(row.last_used_at),
    revokedAt: row.revoked_at === null ? null : instant(row.revoked_at),
  }));
}

type Diagnostic = { error?: string; capturedAt?: string; windowStart?: string; samples?: number;
  changed?: number; closed?: number; unchanged?: number; stale?: number; daysWritten?: number };
export function recordActivityAttempt(user: string, key: string, result: Diagnostic) {
  const now = Date.now();
  db.transaction(() => {
    db.prepare("UPDATE activity_keys SET last_used_at=? WHERE user_id=? AND id=?").run(now, user, key);
    db.prepare(`INSERT INTO activity_diagnostics(user_id,attempted_at,successful_at,last_result) VALUES (?,?,?,?)
      ON CONFLICT(user_id) DO UPDATE SET attempted_at=excluded.attempted_at,
      successful_at=coalesce(excluded.successful_at,activity_diagnostics.successful_at), last_result=excluded.last_result`)
      .run(user, now, result.error ? null : now, JSON.stringify(result));
  })();
}

export function activityDiagnostics(user: string) {
  const row = db.prepare<[string], { attempted_at: number; successful_at: number | null; last_result: string }>(
    "SELECT attempted_at,successful_at,last_result FROM activity_diagnostics WHERE user_id=?",
  ).get(user);
  return row ? {
    attemptedAt: instant(row.attempted_at), successfulAt: row.successful_at === null ? null : instant(row.successful_at),
    result: JSON.parse(row.last_result) as Diagnostic,
  } : null;
}

export function activityCheckpoints(user: string, source: string, day: string): BucketValues {
  const record = db.prepare<[string, string, string], { captures: string }>(
    "SELECT captures FROM activity_checkpoints WHERE user_id=? AND source=? AND day=?",
  ).get(user, source, day);
  return record ? JSON.parse(record.captures) as BucketValues : {};
}

export type PendingActivityWrite = { day: string; write_id: string; started_at: number };
export const reconciliationDelay = 5 * 60_000;
export function pendingActivityWrites(user: string, source: string) {
  return db.prepare<[string, string], PendingActivityWrite>(
    "SELECT day,write_id,started_at FROM activity_pending WHERE user_id=? AND source=? ORDER BY day",
  ).all(user, source);
}

export function beginActivityWrite(user: string, source: string, day: string, id: string) {
  db.prepare("INSERT INTO activity_pending(user_id,source,day,write_id,started_at) VALUES (?,?,?,?,?)")
    .run(user, source, day, id, Date.now());
}

export function clearActivityWrite(user: string, source: string, day: string, id: string) {
  db.prepare("DELETE FROM activity_pending WHERE user_id=? AND source=? AND day=? AND write_id=?")
    .run(user, source, day, id);
}

export const finishActivityDay = db.transaction((user: string, source: string, day: string, captures: BucketValues, id?: string) => {
  db.prepare(`INSERT INTO activity_checkpoints(user_id,source,day,captures) VALUES (?,?,?,?)
    ON CONFLICT(user_id,source,day) DO UPDATE SET captures=excluded.captures`)
    .run(user, source, day, JSON.stringify(captures));
  if (id) clearActivityWrite(user, source, day, id);
});

const lockDuration = 180_000;
export function withActivityWrite<T>(user: string, action: (renew: () => void) => Promise<T>): Promise<T> {
  return serialize("daily-activity:" + user, async () => {
    const now = Date.now(), owner = randomUUID();
    const acquired = db.prepare(`INSERT INTO activity_locks(user_id,owner,expires_at) VALUES (?,?,?)
      ON CONFLICT(user_id) DO UPDATE SET owner=excluded.owner,expires_at=excluded.expires_at WHERE activity_locks.expires_at<=?`)
      .run(user, owner, now + lockDuration, now);
    if (!acquired.changes) throw new HttpError(409, "Activity sync is already running. Retry shortly.");
    function renew() {
      const time = Date.now();
      if (!db.prepare("UPDATE activity_locks SET expires_at=? WHERE user_id=? AND owner=? AND expires_at>?")
        .run(time + lockDuration, user, owner, time).changes)
        throw new HttpError(503, "Activity sync lost its write lock. Retry shortly.");
    }
    try { return await action(renew); }
    finally { db.prepare("DELETE FROM activity_locks WHERE user_id=? AND owner=?").run(user, owner); }
  });
}
