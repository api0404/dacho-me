import { randomUUID } from "node:crypto";
import { postgresConnection } from "../../shared/postgres.js";
import { postgresWriteReceipt } from "../integrations/postgres-receipt.js";
import { HttpError } from "../../shared/errors.js";
import { recordsChanged } from "../../shared/record-events.js";
import type { ManualInput, AnnotationInput } from "./model.js";
export async function saveManual(user: string, input: ManualInput) {
  const result = await postgresWriteReceipt(
    user,
    "physical_activity.create",
    input.requestId,
    input,
    async () => {
      const id = randomUUID();
      const seconds =
        input.startedAt && input.completedAt
          ? (Date.parse(input.completedAt) - Date.parse(input.startedAt)) / 1000
          : (input.durationSeconds ?? null);
      await postgresConnection().query(
        "INSERT INTO physical_activity.sessions(user_id,id,sport,day,timezone,started_at,completed_at,duration_seconds,duration_kind,title,location,notes,rpe,origin) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'manual')",
        [
          user,
          id,
          input.sport,
          input.day,
          input.timezone ?? null,
          input.startedAt ?? null,
          input.completedAt ?? null,
          seconds,
          input.startedAt ? "elapsed" : seconds === null ? "unknown" : "manual",
          input.title,
          input.location,
          input.notes,
          input.rpe ?? null,
        ],
      );
      return { id };
    },
  );
  recordsChanged(user);
  return result;
}
export async function deleteManual(user: string, id: string) {
  const result = await postgresConnection().query(
    "DELETE FROM physical_activity.sessions WHERE user_id=$1 AND id=$2 AND origin='manual'",
    [user, id],
  );
  if (!result.rowCount) throw new HttpError(404, "Manual activity not found.");
  recordsChanged(user);
  return { deleted: true };
}
export type SessionFilters = { sport?: string; from?: string; to?: string };
const sessionQuery = `
    SELECT * FROM (
      SELECT s.id::text, s.sport, s.day::text, s.timezone, s.started_at AS "startedAt", s.completed_at AS "completedAt", s.duration_seconds AS "durationSeconds", s.duration_kind AS "durationKind",s.interval_source AS "intervalSource",s.title,s.location,s.notes,s.rpe,s.origin,CASE WHEN EXISTS(SELECT 1 FROM physical_activity.place_decisions p WHERE p.user_id=s.user_id AND p.session_id=s.id) THEN 'places' ELSE s.origin END AS source,
        (SELECT count(*)::int FROM skiline.days d WHERE d.user_id=s.user_id AND d.session_id=s.id) AS "sourceCount",
        EXISTS(SELECT 1 FROM skiline.days d JOIN skiline.days other ON other.user_id=d.user_id AND other.account_id=d.account_id AND other.local_day=d.local_day AND other.resort_id=d.resort_id AND other.session_id<>d.session_id WHERE d.user_id=s.user_id AND d.session_id=s.id) AS "reviewRequired"
      FROM physical_activity.sessions s WHERE s.user_id=$1
      UNION ALL
      SELECT id,'Strength training',day::text,NULL::text, CASE WHEN completed_at IS NULL OR started_at<completed_at THEN started_at END,completed_at,duration_seconds,'provider',NULL::text,coalesce(nullif(split,''),title),'','',NULL,'training','training',1,false FROM training.sessions WHERE user_id=$1 AND day IS NOT NULL
    ) AS sessions`;
export async function listSessions(
  user: string,
  limit = 50,
  offset = 0,
  filters: SessionFilters = {},
) {
  const { rows } = await postgresConnection().query(
    sessionQuery +
      ` WHERE ($4::text IS NULL OR lower(sport)=lower($4)) AND ($5::text IS NULL OR day >= $5) AND ($6::text IS NULL OR day <= $6) ORDER BY day DESC,coalesce("startedAt","completedAt") DESC NULLS LAST,id LIMIT $2 OFFSET $3`,
    [
      user,
      limit + 1,
      offset,
      filters.sport ?? null,
      filters.from ?? null,
      filters.to ?? null,
    ],
  );
  return {
    items: rows.slice(0, limit),
    nextOffset: rows.length > limit ? offset + limit : null,
  };
}
export async function skiDetail(user: string, id: string) {
  const { rows } = await postgresConnection().query(
    'SELECT day_id AS id,season,local_day::text AS day,resort_id AS "resortId",summary,graph FROM skiline.days WHERE user_id=$1 AND session_id=$2 ORDER BY day_id',
    [user, id],
  );
  if (!rows.length) throw new HttpError(404, "Ski activity not found.");
  return { records: rows };
}

export async function getSession(user: string, id: string) {
  const {
    rows: [row],
  } = await postgresConnection().query(sessionQuery + " WHERE id=$2", [
    user,
    id,
  ]);
  if (!row) throw new HttpError(404, "Activity not found.");
  return row;
}
export async function updateManual(
  user: string,
  id: string,
  input: ManualInput,
) {
  const result = await postgresWriteReceipt(
    user,
    "physical_activity.update",
    input.requestId,
    { id, input },
    async () => {
      const seconds =
        input.startedAt && input.completedAt
          ? (Date.parse(input.completedAt) - Date.parse(input.startedAt)) / 1000
          : (input.durationSeconds ?? null);
      const updated = await postgresConnection().query(
        `UPDATE physical_activity.sessions SET sport=$3,day=$4,timezone=$5,started_at=$6,completed_at=$7,duration_seconds=$8,duration_kind=$9,title=$10,location=$11,notes=$12,rpe=$13,revision=revision+1 WHERE user_id=$1 AND id=$2 AND origin='manual'`,
        [
          user,
          id,
          input.sport,
          input.day,
          input.timezone ?? null,
          input.startedAt ?? null,
          input.completedAt ?? null,
          seconds,
          input.startedAt ? "elapsed" : seconds === null ? "unknown" : "manual",
          input.title,
          input.location,
          input.notes,
          input.rpe ?? null,
        ],
      );
      if (!updated.rowCount)
        throw new HttpError(404, "Manual activity not found.");
      return { id };
    },
  );
  recordsChanged(user);
  return result;
}
export async function sessionSummary(user: string, from: string, to: string) {
  if (from > to || Date.parse(to) - Date.parse(from) > 366 * 86400000)
    throw new HttpError(400, "Choose a date range of at most one year.");
  const { rows } = await postgresConnection().query(
    sessionQuery +
      ` WHERE day >= $2 AND day <= $3 ORDER BY day DESC,coalesce("startedAt","completedAt") DESC NULLS LAST,id`,
    [user, from, to],
  );
  const sports = new Map<
    string,
    { sport: string; sessions: number; seconds: number; timed: number }
  >();
  for (const row of rows) {
    const group = sports.get(row.sport) ?? {
      sport: row.sport,
      sessions: 0,
      seconds: 0,
      timed: 0,
    };
    group.sessions++;
    if (row.durationSeconds !== null && !row.reviewRequired) {
      group.seconds += row.durationSeconds;
      group.timed++;
    }
    sports.set(row.sport, group);
  }
  return {
    sessions: rows.length,
    sports: [...sports.values()],
    reviewRequired: rows.filter((r) => r.reviewRequired).length,
    latest: rows.slice(0, 5),
  };
}

export async function updateActivityAnnotations(
  user: string,
  id: string,
  input: AnnotationInput,
) {
  const result = await postgresWriteReceipt(
    user,
    "physical_activity.annotations",
    input.requestId,
    { id, input },
    async () => {
      const db = postgresConnection();
      if (input.interval !== undefined) {
        // Use the same account lock as provider reconciliation.
        await db.query(
          "SELECT pg_advisory_xact_lock(hashtext('skiline.ingest'),hashtext($1))",
          [user],
        );
        const {
          rows: [session],
        } = await db.query<{
          day: string;
          timezone: string | null;
          origin: string;
        }>(
          "SELECT day::text,timezone,origin FROM physical_activity.sessions WHERE user_id=$1 AND id=$2 FOR UPDATE",
          [user, id],
        );
        if (!session) throw new HttpError(404, "Activity not found.");
        if (session.origin !== "skiline")
          throw new HttpError(
            400,
            "Only imported ski intervals can be annotated.",
          );
        if (input.interval === null) {
          await db.query(
            "UPDATE physical_activity.sessions SET interval_source=NULL,started_at=NULL,completed_at=NULL WHERE user_id=$1 AND id=$2",
            [user, id],
          );
          await db.query("SELECT skiline.refresh_interval($1,$2)", [user, id]);
        } else {
          const { start, end, timezone } = input.interval;
          if (
            start >= end ||
            (session.timezone && session.timezone !== timezone)
          )
            throw new HttpError(
              400,
              "Choose an ordered interval in the activity timezone.",
            );
          const {
            rows: [valid],
          } = await db.query(
            "SELECT EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=$1) AS valid",
            [timezone],
          );
          if (!valid.valid) throw new HttpError(400, "Invalid timezone.");
          const result = await db.query(
            `UPDATE physical_activity.sessions SET
              started_at=(day+$3::time) AT TIME ZONE $5,
              completed_at=(day+$4::time) AT TIME ZONE $5,
              timezone=$5,interval_source='manual'
              WHERE user_id=$1 AND id=$2
                AND ((day+$4::time) AT TIME ZONE $5) > ((day+$3::time) AT TIME ZONE $5)
                AND ((day+$4::time) AT TIME ZONE $5)-((day+$3::time) AT TIME ZONE $5) <= interval '24 hours'
                AND (((day+$3::time) AT TIME ZONE $5) AT TIME ZONE $5) = day+$3::time
                AND (((day+$4::time) AT TIME ZONE $5) AT TIME ZONE $5) = day+$4::time`,
            [user, id, start, end, timezone],
          );
          if (!result.rowCount)
            throw new HttpError(400, "Invalid local activity interval.");
        }
      }
      const updated = await db.query(
        "UPDATE physical_activity.sessions SET rpe=$3,notes=$4,revision=revision+1 WHERE user_id=$1 AND id=$2",
        [user, id, input.rpe, input.notes],
      );
      if (!updated.rowCount) throw new HttpError(404, "Activity not found.");
      return { id };
    },
  );
  recordsChanged(user);
  return result;
}

// Timeline uses both canonical activity sources, but independently enforces their scopes.
export async function timelineSessions(
  user: string,
  from: string,
  to: string,
  start: Date,
  end: Date,
  training: boolean,
  sports: boolean,
) {
  const { rows } = await postgresConnection().query<{
    id: string;
    sport: string;
    day: string;
    startedAt: Date | null;
    completedAt: Date | null;
    durationSeconds: number | null;
    title: string;
    origin: string;
    source: string;
    intervalSource: string | null;
  }>(
    sessionQuery +
      ` WHERE ((origin='training' AND $6::boolean) OR (origin<>'training' AND $7::boolean)) AND ((day >= $2 AND day <= $3) OR ("startedAt"<$5 AND "completedAt">$4) OR ("startedAt">=$4 AND "startedAt"<$5) OR ("completedAt">=$4 AND "completedAt"<$5)) ORDER BY day,id LIMIT 2001`,
    [user, from, to, start, end, training, sports],
  );
  if (rows.length > 2000) throw new HttpError(422, "Choose fewer days.");
  return rows;
}
