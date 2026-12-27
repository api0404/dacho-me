import { accountTimezone } from "../../shared/account-calendar.js";
import { instant, shiftDay } from "../../shared/calendar.js";
import { HttpError } from "../../shared/errors.js";
import {
  inTransaction,
  postgresConnection,
  postgresPool,
} from "../../shared/postgres.js";
import {
  estimateNight,
  sleepClock,
  type SleepClock,
  type SleepSignal,
  type SleepSignalKind,
} from "./sleep-model.js";

export const recentNights = 14;
export const sleepHistoryNights = 90;
const minutesBetween = (from: number, to: number) =>
  Math.round((to - from) / 60_000);

/** Afternoon signals only update the setup status; they cannot describe a night. */
export async function recordSleepSignal(
  user: string,
  key: string,
  kind: SleepSignalKind,
  now = Date.now(),
) {
  const clock = sleepClock(await accountTimezone(user));
  const at = instant(Math.floor(now / 1000) * 1000);
  const recorded = clock.nightAt(now) !== undefined;
  await inTransaction(postgresPool(), async (client) => {
    await client.query(
      "UPDATE activity.keys SET last_used_at=CURRENT_TIMESTAMP WHERE user_id=$1 AND id=$2",
      [user, key],
    );
    await client.query(
      `INSERT INTO activity.sleep_status (user_id,last_signal_at,last_signal_kind) VALUES ($1,$2,$3)
       ON CONFLICT (user_id) DO UPDATE SET last_signal_at=excluded.last_signal_at,last_signal_kind=excluded.last_signal_kind`,
      [user, at, kind],
    );
    if (recorded)
      await client.query(
        "INSERT INTO activity.sleep_signals (user_id,at,kind) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING",
        [user, at, kind],
      );
  });
  return { recorded };
}

/** Estimates and confirmed times by wake-up date, newest first. */
async function readNights(
  user: string,
  clock: SleepClock,
  first: string,
  last: string,
  now: number,
) {
  const db = postgresConnection();
  const [signals, nights] = await Promise.all([
    db.query<{ at: Date; kind: SleepSignalKind }>(
      "SELECT at,kind FROM activity.sleep_signals WHERE user_id=$1 AND at>=$2 AND at<=$3 ORDER BY at",
      [
        user,
        instant(clock.windowOf(first).start),
        instant(Math.min(clock.windowOf(last).end, now)),
      ],
    ),
    db.query<{
      day: string;
      bedtime: Date;
      wake: Date;
      quality: number | null;
    }>(
      "SELECT day::text AS day,bedtime,wake,quality FROM activity.sleep_nights WHERE user_id=$1 AND day BETWEEN $2 AND $3",
      [user, first, last],
    ),
  ]);
  const byNight = new Map<string, SleepSignal[]>();
  for (const { at, kind } of signals.rows) {
    const night = clock.nightAt(at.getTime());
    if (!night) continue;
    const list = byNight.get(night) ?? [];
    list.push({ at: at.getTime(), kind });
    byNight.set(night, list);
  }
  const confirmed = new Map(nights.rows.map((row) => [row.day, row]));
  const result = [];
  for (let day = last; day >= first; day = shiftDay(day, -1)) {
    const estimate = estimateNight(byNight.get(day) ?? [], day, clock, now);
    const saved = confirmed.get(day);
    if (estimate || saved)
      result.push({
        day,
        estimate,
        confirmed: saved
          ? {
              bedtime: saved.bedtime.getTime(),
              wake: saved.wake.getTime(),
              quality: saved.quality,
            }
          : null,
      });
  }
  return result;
}

export async function sleepOverview(
  user: string,
  now = Date.now(),
  length = recentNights,
) {
  const timezone = await accountTimezone(user);
  const clock = sleepClock(timezone);
  const day = clock.dayAt(now);
  const [nights, status] = await Promise.all([
    readNights(user, clock, shiftDay(day, 1 - length), day, now),
    postgresConnection().query<{
      last_signal_at: Date;
      last_signal_kind: SleepSignalKind;
    }>(
      "SELECT last_signal_at,last_signal_kind FROM activity.sleep_status WHERE user_id=$1",
      [user],
    ),
  ]);
  const items = nights.map(({ day, estimate, confirmed }) => ({
    day,
    estimate: estimate && {
      bedtime: estimate.bedtime && clock.timeAt(estimate.bedtime),
      wake: estimate.wake && clock.timeAt(estimate.wake),
      minutes:
        estimate.bedtime && estimate.wake
          ? minutesBetween(estimate.bedtime, estimate.wake)
          : null,
    },
    confirmed: confirmed && {
      bedtime: clock.timeAt(confirmed.bedtime),
      wake: clock.timeAt(confirmed.wake),
      minutes: minutesBetween(confirmed.bedtime, confirmed.wake),
      quality: confirmed.quality,
    },
  }));
  const time = clock.timeAt(now);
  const last = status.rows[0];
  return {
    timezone,
    day,
    // Ask from the early morning until signals start to describe the next night.
    check:
      time >= "05:00" &&
      time < "18:00" &&
      items.some((night) => night.day === day && !night.confirmed),
    lastSignal: last
      ? { at: last.last_signal_at.toISOString(), kind: last.last_signal_kind }
      : null,
    nights: items,
  };
}

/** Nights with both times known. Confirmed times replace the estimate. */
export async function sleepIntervals(
  user: string,
  first: string,
  last: string,
  timezone: string,
  now = Date.now(),
) {
  const clock = sleepClock(timezone);
  const nights = await readNights(user, clock, first, last, now);
  return nights.flatMap(({ day, estimate, confirmed }) => {
    const { bedtime, wake } = confirmed ?? estimate ?? {};
    return bedtime && wake
      ? [
          {
            day,
            bedtime,
            wake,
            confirmed: !!confirmed,
            quality: confirmed?.quality ?? null,
          },
        ]
      : [];
  });
}

/** Leaving out the quality keeps a saved one. */
export async function saveSleepNight(
  user: string,
  day: string,
  input: { bedtime: string; wake: string; quality?: number | null },
  now = Date.now(),
) {
  const clock = sleepClock(await accountTimezone(user));
  const today = clock.dayAt(now);
  if (day > today || day < shiftDay(today, 1 - sleepHistoryNights))
    throw new HttpError(400, "Choose one of the last 90 nights.");
  const wake = clock.at(day, input.wake);
  const bedtime = clock.at(
    input.bedtime < input.wake ? day : shiftDay(day, -1),
    input.bedtime,
  );
  if (wake > now)
    throw new HttpError(400, "The wake-up time is still in the future.");
  const minutes = minutesBetween(bedtime, wake);
  if (minutes < 30 || minutes > 16 * 60)
    throw new HttpError(
      400,
      "Check the times. A night lasts from 30 minutes to 16 hours.",
    );
  const { rows } = await postgresConnection().query<{
    quality: number | null;
  }>(
    `INSERT INTO activity.sleep_nights (user_id,day,bedtime,wake,quality) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (user_id,day) DO UPDATE SET bedtime=excluded.bedtime,wake=excluded.wake,
       quality=CASE WHEN $6 THEN excluded.quality ELSE sleep_nights.quality END,updated_at=CURRENT_TIMESTAMP
     RETURNING quality`,
    [
      user,
      day,
      instant(bedtime),
      instant(wake),
      input.quality ?? null,
      input.quality !== undefined,
    ],
  );
  return { day, minutes, quality: rows[0].quality };
}

export async function exportSleep(user: string) {
  const db = postgresConnection();
  const [signals, nights] = await Promise.all([
    db.query(
      "SELECT at,kind FROM activity.sleep_signals WHERE user_id=$1 ORDER BY at,kind",
      [user],
    ),
    db.query(
      "SELECT day::text AS day,bedtime,wake,quality FROM activity.sleep_nights WHERE user_id=$1 ORDER BY day",
      [user],
    ),
  ]);
  return { signals: signals.rows, nights: nights.rows };
}

export type SleepMetric = "sleep.duration" | "sleep.quality";
/** Confirmed nights only, by wake-up date. Estimates are not observations. */
export async function sleepObservations(
  user: string,
  metric: SleepMetric,
  start: string,
  end: string,
) {
  const value =
    metric === "sleep.quality"
      ? "quality::float8"
      : "(extract(epoch FROM wake-bedtime)/3600)::float8";
  const { rows } = await postgresConnection().query<{
    day: string;
    value: number;
  }>(
    `SELECT day::text AS day,${value} AS value FROM activity.sleep_nights
     WHERE user_id=$1 AND day BETWEEN $2 AND $3 AND ${value} IS NOT NULL ORDER BY day`,
    [user, start, end],
  );
  return rows;
}
