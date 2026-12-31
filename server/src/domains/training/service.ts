import { accountTimezone } from "../../shared/account-calendar.js";
import { postgresConnection } from "../../shared/postgres.js";
import {
  currentProgramSlots,
  currentProgramDays,
  type StoredPlan,
} from "./boostcamp-program.js";
import { withWorkoutPerformance } from "./workout-performance.js";
import {
  programFrom,
  sessionsFrom,
  type TrainingSet,
  type TrainingSlot,
} from "./model.js";

type PlanRow = Omit<TrainingSlot, "reps" | "rir"> & {
  repsMin: number | null;
  repsMax: number | null;
  rirMin: number | null;
  rirMax: number | null;
};
type SetRow = Omit<TrainingSet, "startedAt" | "completedAt"> & {
  started_at: Date | null;
  completed_at: Date | null;
};

export async function trainingAnalytics(
  user: string,
  range?: { start: string; end: string },
) {
  const db = postgresConnection();
  const [timezone, plan, log, imported] = await Promise.all([
    accountTimezone(user, db),
    db.query<PlanRow>(
      `
      SELECT id,name,alias,split AS day,weekday,position AS "order",sets,reps_min AS "repsMin",reps_max AS "repsMax",
        rir_min AS "rirMin",rir_max AS "rirMax",muscle,per_side AS "perSide",technique,note,version
      FROM training.plan_slots WHERE user_id=$1 AND active ORDER BY split,position,id
    `,
      [user],
    ),
    db.query<SetRow>(
      `
      SELECT s.id,s.source_page_id AS "pageId",w.id AS session,x.name AS exercise,x.series,x.aliases AS names,
        w.provider_anchor AS "workoutAnchor",x.provider_id AS "exerciseSourceId",s.provider_set_id AS "setSourceId",
        s.signature AS "setSignature",w.started_at,w.completed_at,w.day::text,w.duration_seconds AS "durationSeconds",
        w.split,w.title,w.program,w.program_context AS "programContext",s.exercise_position AS "exerciseOrder",s.set_position AS "order",s.load,s.reps,s.rir,
        s.set_type AS "setType",s.note,x.mode,x.per_side AS "perSide"
      FROM training.sets s JOIN training.sessions w ON (w.user_id,w.id)=(s.user_id,s.session_id)
      JOIN training.exercise_variants x ON (x.user_id,x.series)=(s.user_id,s.series)
      WHERE s.user_id=$1 AND ($2::date IS NULL OR w.day >= $2) AND ($3::date IS NULL OR w.day <= $3)
      ORDER BY w.day,s.exercise_position,s.set_position,s.id
    `,
      [user, range?.start ?? null, range?.end ?? null],
    ),
    db.query<StoredPlan>(
      "SELECT * FROM training.boostcamp_program_versions WHERE user_id=$1 ORDER BY major DESC, minor DESC",
      [user],
    ),
  ]);
  const legacy = programFrom(
    plan.rows.map(({ repsMin, repsMax, rirMin, rirMax, ...slot }) => ({
      ...slot,
      reps: [repsMin, repsMax],
      rir: [rirMin, rirMax],
    })),
  );
  const current = imported.rows[0];
  const weeks = [
    ...new Set(current?.snapshot.workouts.map((w) => w.week)),
  ].sort((a, b) => a - b);
  const program = current
    ? {
        ...programFrom(currentProgramSlots(current)),
        days: currentProgramDays(current),
        source: "boostcamp" as const,
        title: current.snapshot.title,
        version: `v${current.major}.${current.minor}`,
        versionCount: imported.rows.length,
        currentWeek: weeks.indexOf(current.current_week) + 1,
        nextDay: current.next_day,
        weeks: weeks.length,
        checkedAt: current.checked_at.toISOString(),
      }
    : { ...legacy, source: "legacy" as const };
  const history = sessionsFrom(
    log.rows.map(({ started_at, completed_at, ...row }) => ({
      ...row,
      startedAt:
        started_at && started_at.getTime() !== completed_at?.getTime()
          ? started_at.toISOString()
          : null,
      completedAt: completed_at?.toISOString() ?? null,
    })),
    legacy,
    imported.rows,
    timezone,
  );
  return {
    program,
    ...history,
    sessions: withWorkoutPerformance(history.sessions),
  };
}
