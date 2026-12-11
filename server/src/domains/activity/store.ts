import { randomBytes, randomUUID } from "node:crypto";
import { HttpError } from "../../shared/errors.js";
import {
  inTransaction,
  postgresConnection,
  postgresPool,
} from "../../shared/postgres.js";
import { tokenHash } from "../../shared/security.js";
import {
  activityCalendar,
  calendarDate,
  defaultActivityZone,
  instant,
  mergeActivityDay,
  shiftDay,
  type ActivityBatch,
  type BucketValues,
  type StoredActivityDay,
} from "./model.js";

const keyPrefix = "dacho_activity_";

export async function activitySettings(user: string) {
  const { rows } = await postgresConnection().query<{
    timezone: string | null;
  }>("SELECT timezone FROM activity.settings WHERE user_id=$1", [user]);
  return rows[0] ?? { timezone: null };
}

export async function activityKey(raw: unknown, lock = false) {
  if (
    typeof raw !== "string" ||
    !/^dacho_activity_[A-Za-z0-9_-]{43}$/.test(raw)
  )
    return;
  const { rows } = await postgresConnection().query<{
    id: string;
    user_id: string;
  }>(
    `
    SELECT id,user_id FROM activity.keys WHERE hash=$1 AND revoked_at IS NULL ${lock ? "FOR UPDATE" : ""}
  `,
    [tokenHash(raw)],
  );
  return rows[0];
}

export async function issueActivityKey(user: string, name: string) {
  return inTransaction(postgresPool(), async (client) => {
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
      ["activity-keys:" + user],
    );
    const {
      rows: [{ count }],
    } = await client.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM activity.keys WHERE user_id=$1 AND revoked_at IS NULL",
      [user],
    );
    if (count >= 5)
      throw new HttpError(
        409,
        "Revoke an existing Activity key before creating another.",
      );
    const token = keyPrefix + randomBytes(32).toString("base64url"),
      id = randomUUID();
    await client.query(
      "INSERT INTO activity.keys (id,user_id,hash,name) VALUES ($1,$2,$3,$4)",
      [id, user, tokenHash(token), name],
    );
    return { id, name, token };
  });
}

export async function revokeActivityKey(user: string, id: string) {
  const result = await postgresConnection().query(
    "UPDATE activity.keys SET revoked_at=coalesce(revoked_at,CURRENT_TIMESTAMP) WHERE user_id=$1 AND id=$2",
    [user, id],
  );
  if (!result.rowCount) throw new HttpError(404, "Activity key not found.");
}

export async function listActivityKeys(user: string) {
  const { rows } = await postgresConnection().query<{
    id: string;
    name: string;
    created_at: Date;
    last_used_at: Date | null;
    revoked_at: Date | null;
  }>(
    "SELECT id,name,created_at,last_used_at,revoked_at FROM activity.keys WHERE user_id=$1 ORDER BY created_at DESC LIMIT 50",
    [user],
  );
  return rows.map(({ id, name, created_at, last_used_at, revoked_at }) => ({
    id,
    name,
    createdAt: created_at.toISOString(),
    lastUsedAt: last_used_at?.toISOString() ?? null,
    revokedAt: revoked_at?.toISOString() ?? null,
  }));
}

type Diagnostic = {
  error?: string;
  capturedAt?: string;
  windowStart?: string;
  samples?: number;
  changed?: number;
  closed?: number;
  unchanged?: number;
  stale?: number;
  daysWritten?: number;
};

export function recordActivityAttempt(
  user: string,
  key: string,
  result: Diagnostic,
) {
  return inTransaction(postgresPool(), async (client) => {
    await client.query(
      "UPDATE activity.keys SET last_used_at=CURRENT_TIMESTAMP WHERE user_id=$1 AND id=$2",
      [user, key],
    );
    await client.query(
      `
      INSERT INTO activity.diagnostics AS previous (user_id,attempted_at,successful_at,last_result)
      VALUES ($1,CURRENT_TIMESTAMP,CASE WHEN $2 THEN NULL ELSE CURRENT_TIMESTAMP END,$3)
      ON CONFLICT (user_id) DO UPDATE SET attempted_at=excluded.attempted_at,
        successful_at=coalesce(excluded.successful_at,previous.successful_at),last_result=excluded.last_result
    `,
      [user, !!result.error, result],
    );
  });
}

export async function activityDiagnostics(user: string) {
  const {
    rows: [row],
  } = await postgresConnection().query<{
    attempted_at: Date;
    successful_at: Date | null;
    last_result: Diagnostic | null;
  }>(
    "SELECT attempted_at,successful_at,last_result FROM activity.diagnostics WHERE user_id=$1",
    [user],
  );
  return row
    ? {
        attemptedAt: row.attempted_at.toISOString(),
        successfulAt: row.successful_at?.toISOString() ?? null,
        result: row.last_result ?? {},
      }
    : null;
}

type Bucket = {
  day: string;
  start_at: Date;
  steps: number;
  captured_at: Date;
  high_water_at: Date;
};

async function hourlyRows(user: string, from: string, to: string) {
  return (
    await postgresConnection().query<Bucket>(
      `
    SELECT day::text,start_at,steps,captured_at,high_water_at FROM activity.hourly_observations
    WHERE user_id=$1 AND day BETWEEN $2 AND $3 ORDER BY day,start_at
  `,
      [user, from, to],
    )
  ).rows;
}

export async function syncActivity(user: string, batch: ActivityBatch) {
  return inTransaction(postgresPool(), async (client) => {
    const result = {
      capturedAt: instant(batch.capturedAt),
      windowStart: instant(batch.windowStart),
      samples: batch.count,
      changed: 0,
      closed: 0,
      unchanged: 0,
      stale: 0,
      daysWritten: 0,
    };
    if (!batch.days.size) return result;
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
      "activity-sync:" + user,
    ]);
    const { timezone } = await activitySettings(user);
    if (timezone && timezone !== batch.timezone)
      throw new HttpError(
        409,
        "Use the activity time zone " + timezone + " in the Shortcut.",
      );
    await client.query(
      `
      INSERT INTO activity.settings (user_id,timezone) VALUES ($1,$2)
      ON CONFLICT (user_id) DO UPDATE SET timezone=coalesce(activity.settings.timezone,excluded.timezone)
    `,
      [user, batch.timezone],
    );
    const days = [...batch.days.keys()].sort();
    const rows = await hourlyRows(user, days[0], days.at(-1)!);
    const byDay = new Map<
      string,
      { record: StoredActivityDay; checkpoints: BucketValues }
    >();
    for (const row of rows) {
      const current = byDay.get(row.day) ?? {
        record: { steps: {}, captures: {} },
        checkpoints: {},
      };
      const slot = row.start_at.toISOString();
      current.record.steps[slot] = row.steps;
      current.record.captures[slot] = row.captured_at.getTime();
      current.checkpoints[slot] = row.high_water_at.getTime();
      byDay.set(row.day, current);
    }
    const { buckets } = activityCalendar(batch.timezone);
    const writes = [];
    for (const day of days) {
      const previous = byDay.get(day);
      const samples = batch.days.get(day)!;
      const merged = mergeActivityDay(
        previous?.record ?? { steps: {}, captures: {} },
        previous?.checkpoints ?? {},
        samples,
        batch.capturedAt,
        buckets(day),
      );
      for (const [slot] of samples) {
        if (
          merged.next.captures[slot] !== batch.capturedAt ||
          (previous?.checkpoints[slot] ?? -Infinity) > batch.capturedAt
        )
          continue;
        writes.push({
          day,
          start_at: slot,
          steps: merged.next.steps[slot],
          captured_at: instant(batch.capturedAt),
          high_water_at: instant(merged.highWater[slot]),
        });
      }
      result.changed += merged.changed;
      result.closed += merged.closed;
      result.unchanged += merged.unchanged;
      result.stale += merged.stale;
      if (merged.changed || merged.closed) result.daysWritten++;
    }
    if (writes.length)
      await client.query(
        `
      INSERT INTO activity.hourly_observations (user_id,day,start_at,steps,captured_at,high_water_at)
      SELECT $1,day,start_at,steps,captured_at,high_water_at FROM jsonb_to_recordset($2::jsonb)
        AS row(day date,start_at timestamptz,steps integer,captured_at timestamptz,high_water_at timestamptz)
      ON CONFLICT (user_id,start_at) DO UPDATE SET day=excluded.day,steps=excluded.steps,
        captured_at=excluded.captured_at,high_water_at=excluded.high_water_at
    `,
        [user, JSON.stringify(writes)],
      );
    return result;
  });
}

export interface ActivityBucket {
  start: string;
  end: string;
  steps: number | null;
  complete: boolean;
}
export interface DailyActivity {
  day: string;
  steps: number;
  capturedAt: string;
  buckets: ActivityBucket[];
}

export async function readActivityDays(
  user: string,
  from: string,
  to: string,
): Promise<DailyActivity[]> {
  if (
    !Number.isFinite(calendarDate(from)) ||
    !Number.isFinite(calendarDate(to)) ||
    from > to
  )
    throw new HttpError(400, "Choose a valid Activity date range.");
  const [{ timezone }, rows] = await Promise.all([
    activitySettings(user),
    hourlyRows(user, from, to),
  ]);
  const { buckets } = activityCalendar(timezone ?? defaultActivityZone);
  const dates = new Map<string, Bucket[]>();
  for (const row of rows) {
    const records = dates.get(row.day) ?? [];
    records.push(row);
    dates.set(row.day, records);
  }
  return [...dates].map(([day, records]) => {
    const values = new Map(
      records.map((row) => [row.start_at.toISOString(), row]),
    );
    return {
      day,
      steps: records.reduce((total, row) => total + row.steps, 0),
      capturedAt: instant(
        Math.max(...records.map((row) => row.captured_at.getTime())),
      ),
      buckets: [...buckets(day)].map(([start, end]) => {
        const row = values.get(start);
        return {
          start,
          end: instant(end),
          steps: row?.steps ?? null,
          complete: row ? row.captured_at.getTime() >= end : false,
        };
      }),
    };
  });
}

export async function activityHistory(
  user: string,
  length: number,
  now = Date.now(),
) {
  const timezone =
    (await activitySettings(user)).timezone ?? defaultActivityZone;
  const to = activityCalendar(timezone).dayAt(now),
    from = shiftDay(to, 1 - length);
  return { timezone, from, to, days: await readActivityDays(user, from, to) };
}
