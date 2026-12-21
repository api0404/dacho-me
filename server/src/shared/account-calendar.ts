import type { Pool, PoolClient } from "pg";
import { postgresConnection, postgresPool, inTransaction } from "./postgres.js";
import { calendarFor, defaultTimezone, normalizeTimezone } from "./calendar.js";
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
export async function setAccountTimezone(user: string, value: unknown) {
  const timezone = normalizeTimezone(value);
  const result = await inTransaction(postgresPool(), async (db) => {
    const {
      rows: [prior],
    } = await db.query<{ calendar_timezone: string }>(
      'SELECT calendar_timezone FROM identity."user" WHERE id=$1 FOR UPDATE',
      [user],
    );
    if (!prior) throw new HttpError(404, "Account not found.");
    if (prior.calendar_timezone !== timezone) {
      const supported = await db.query(
        "SELECT 1 FROM pg_timezone_names WHERE name=$1",
        [timezone],
      );
      if (!supported.rowCount)
        throw new HttpError(
          400,
          "Time zone is not supported by the calendar database.",
        );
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
