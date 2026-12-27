import type { Pool, PoolClient } from "pg";
import { postgresConnection, postgresPool, inTransaction } from "./postgres.js";
import {
  calendarFor,
  defaultTimezone,
  normalizeTimezone,
  resolvedTimezone,
} from "./calendar.js";
import { HttpError } from "./errors.js";
import { recordsChanged } from "./record-events.js";

export async function accountTimezone(
  user: string,
  db: Pool | PoolClient = postgresConnection(),
) {
  const {
    rows: [row],
  } = await db.query<{ calendar_timezone: string }>(
    'SELECT calendar_timezone FROM identity."user" WHERE id=$1',
    [user],
  );
  return row?.calendar_timezone ?? defaultTimezone;
}
export async function accountToday(user: string) {
  return calendarFor(await accountTimezone(user)).dayAt(Date.now());
}
// Browsers report some zones under an outdated alias. Find the name that this
// PostgreSQL installation uses for the same zone.
async function databaseTimezone(db: PoolClient, timezone: string) {
  const { rows } = await db.query<{ name: string }>(
    "SELECT name FROM pg_timezone_names WHERE name !~ '^(posix|right)/' ORDER BY name",
  );
  const names = rows.map((row) => row.name);
  const same = names.find(
    (name) => name.toLowerCase() === timezone.toLowerCase(),
  );
  if (same) return same;
  const target = resolvedTimezone(timezone);
  const alias = names.find((name) => resolvedTimezone(name) === target);
  if (!alias)
    throw new HttpError(
      400,
      "Time zone is not supported by the calendar database.",
    );
  return alias;
}
export async function setAccountTimezone(user: string, value: unknown) {
  const requested = normalizeTimezone(value);
  const result = await inTransaction(postgresPool(), async (db) => {
    const {
      rows: [prior],
    } = await db.query<{ calendar_timezone: string }>(
      'SELECT calendar_timezone FROM identity."user" WHERE id=$1 FOR UPDATE',
      [user],
    );
    if (!prior) throw new HttpError(404, "Account not found.");
    const timezone =
      prior.calendar_timezone === requested
        ? requested
        : await databaseTimezone(db, requested);
    if (prior.calendar_timezone !== timezone) {
      await db.query(
        'UPDATE identity."user" SET calendar_timezone=$2 WHERE id=$1',
        [user, timezone],
      );
      // Existing occurrences keep their original timestamps. Rules already using
      // the account calendar follow the new zone; explicit legacy overrides remain.
      await db.query(
        "UPDATE journal.rules SET timezone=$2,revision=gen_random_uuid(),active_since=now() WHERE user_id=$1 AND timezone=$3",
        [user, timezone, prior.calendar_timezone],
      );
    }
    return { timezone };
  });
  recordsChanged(user);
  return result;
}
