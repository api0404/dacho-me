import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { inTransaction, postgresPool } from "../../shared/postgres.js";
import { isoWeek } from "./model.js";
import { activityCalendar } from "../activity/model.js";

const accessSQL =
  "EXISTS (SELECT 1 FROM identity.\"user\" u LEFT JOIN identity.user_modules m ON m.user_id=u.id WHERE u.id=r.user_id AND (NOT coalesce(u.banned,false) OR u.\"banExpires\"<now()) AND (u.role='admin' OR m.journal) AND (r.trigger NOT IN ('workout','nutrition_complete') OR u.role='admin' OR (r.trigger='workout' AND m.boostcamp) OR (r.trigger='nutrition_complete' AND m.nutrition)))";
type Rule = {
  user_id: string;
  id: string;
  label: string;
  prompt: string;
  timezone: string;
  metric_ids: string[];
  trigger: string;
  subject_day: string;
  scheduled_at: Date;
};
async function occurrence(
  client: PoolClient,
  r: Rule,
  key: string,
  kind: string,
  target: string,
  day: string,
  stamp: Date,
) {
  await client.query(
    "INSERT INTO journal.occurrences(user_id,id,rule_id,trigger_key,kind,target,timezone,subject_day,scheduled_at,label,prompt,metric_ids) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT(user_id,rule_id,trigger_key) DO NOTHING",
    [
      r.user_id,
      randomUUID(),
      r.id,
      key,
      kind,
      target,
      r.timezone,
      day,
      stamp,
      r.label,
      r.prompt,
      r.metric_ids,
    ],
  );
}
// Called within the canonical source transaction. No browser or external job
// can lose the event between committed data and prompt creation.
export async function journalEvent(
  client: PoolClient,
  user: string,
  trigger: "workout" | "nutrition_complete",
  target: string,
  day: string,
  completedAt?: Date,
) {
  // Do not generate prompts for historical imports or unverified completions.
  if (
    trigger === "workout" &&
    (!completedAt ||
      Date.now() - completedAt.getTime() > 24 * 3600000 ||
      completedAt.getTime() > Date.now() + 5 * 60000)
  )
    return;
  const event = await client.query(
    "INSERT INTO journal.domain_events(user_id,trigger,target) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
    [user, trigger, target],
  );
  if (!event.rowCount) return;
  const { rows } = await client.query<Rule>(
    "SELECT r.* FROM journal.rules r WHERE r.user_id=$1 AND r.trigger=$2 AND r.enabled AND " +
      accessSQL +
      " ORDER BY r.user_id,r.id FOR SHARE OF r",
    [user, trigger],
  );
  const now = new Date();
  for (const r of rows) {
    const local =
      trigger === "workout" && completedAt
        ? activityCalendar(r.timezone).dayAt(completedAt.getTime())
        : day;
    await occurrence(
      client,
      r,
      trigger + ":" + target,
      trigger === "workout" ? "workout" : "nutrition_day",
      target,
      local,
      now,
    );
  }
}
export async function tickJournal(now = new Date()) {
  return inTransaction(postgresPool(), async (client) => {
    // PostgreSQL IANA zone conversion: a nonexistent spring time shifts forward,
    // a repeated autumn time resolves to standard time. One key per local period.
    const { rows } = await client.query<Rule>(
      "SELECT r.*,($1::timestamptz AT TIME ZONE r.timezone)::date::text AS subject_day,((($1::timestamptz AT TIME ZONE r.timezone)::date + r.local_time::time) AT TIME ZONE r.timezone) AS scheduled_at FROM journal.rules r WHERE r.enabled AND r.trigger IN ('daily','weekly') AND " +
        accessSQL +
        " AND (r.trigger='daily' OR extract(isodow FROM $1::timestamptz AT TIME ZONE r.timezone)::int=ANY(r.weekdays)) AND ((($1::timestamptz AT TIME ZONE r.timezone)::date+r.local_time::time) AT TIME ZONE r.timezone) BETWEEN r.active_since AND $1::timestamptz ORDER BY r.user_id,r.id FOR SHARE OF r",
      [now],
    );
    for (const r of rows) {
      const weekly = r.trigger === "weekly",
        target = weekly ? isoWeek(r.subject_day) : r.subject_day;
      await occurrence(
        client,
        r,
        r.trigger + ":" + target,
        weekly ? "calendar_week" : "calendar_day",
        target,
        r.subject_day,
        r.scheduled_at,
      );
    }
    // Old pending prompts expire to dismissed; no unbounded backlog.
    await client.query(
      "UPDATE journal.occurrences SET status='dismissed',resolved_at=$1 WHERE status='pending' AND scheduled_at<$1::timestamptz-interval '30 days'",
      [now],
    );
    return { checked: rows.length };
  });
}
export function startJournalScheduler() {
  let running: Promise<unknown> | undefined,
    stopped = false;
  const tick = () => {
    if (!stopped && !running)
      running = tickJournal()
        .catch(() => console.error("Journal reminder check failed"))
        .finally(() => {
          running = undefined;
        });
  };
  const timer = setInterval(tick, 60000);
  timer.unref();
  tick();
  return async () => {
    stopped = true;
    clearInterval(timer);
    await running;
  };
}
