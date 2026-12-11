import type { Pool, PoolClient } from "pg";
import { HttpError } from "../../shared/errors.js";
import { postgresConnection } from "../../shared/postgres.js";
import { createdDay, type Goal, type Milestone } from "./model.js";

export type GoalRecord = Goal & { revision: string };
export type MilestoneRecord = Milestone & { revision: string };
type Database = Pool | PoolClient;
type GoalRow = Omit<GoalRecord, "createdAt" | "achievedAt"> & {
  created_day: string;
  created_at: Date | null;
  achieved_day: string | null;
  achieved_at: Date | null;
};
const goalColumns =
  'id,name,type,exercise,target,target_max AS "targetMax",repetitions AS reps,sets,milestone_id AS milestone,' +
  "coalesce(deadline::text,'') AS deadline,created_day::text,created_at,achieved_day::text,achieved_at,origin,revision," +
  "CASE WHEN baseline_value IS NOT NULL THEN jsonb_build_object('value',baseline_value,'day',baseline_day,'label',baseline_label) END AS baseline";
const goalValues = (goal: Goal) => [
  goal.name,
  goal.type,
  goal.exercise,
  goal.target,
  goal.targetMax,
  goal.reps,
  goal.sets,
  goal.milestone,
  goal.deadline || null,
  createdDay(goal.createdAt),
  goal.createdAt.length > 10 ? goal.createdAt : null,
  goal.baseline?.value ?? null,
  goal.baseline?.day ?? null,
  goal.baseline?.label ?? null,
  goal.achievedAt ? createdDay(goal.achievedAt) : null,
  goal.achievedAt && goal.achievedAt.length > 10 ? goal.achievedAt : null,
  goal.origin,
];
const goalFromRow = ({
  created_day,
  created_at,
  achieved_day,
  achieved_at,
  ...row
}: GoalRow): GoalRecord => ({
  ...row,
  createdAt: created_at?.toISOString() ?? created_day,
  achievedAt: achieved_at?.toISOString() ?? achieved_day,
});

export async function readGoals(
  user: string,
  database: Database = postgresConnection(),
) {
  const { rows } = await database.query<GoalRow>(
    `SELECT ${goalColumns} FROM goals.goals WHERE user_id=$1 ORDER BY created_day,id`,
    [user],
  );
  return rows.map(goalFromRow);
}

export async function readMilestones(
  user: string,
  database: Database = postgresConnection(),
) {
  return (
    await database.query<MilestoneRecord>(
      "SELECT id,name,deadline::text,revision FROM goals.milestones WHERE user_id=$1 ORDER BY deadline,id",
      [user],
    )
  ).rows;
}

export async function lockGoal(client: PoolClient, user: string, id: string) {
  const {
    rows: [row],
  } = await client.query<GoalRow>(
    `SELECT ${goalColumns} FROM goals.goals WHERE user_id=$1 AND id=$2 FOR UPDATE`,
    [user, id],
  );
  if (!row) throw new HttpError(404, "Goal not found.");
  return goalFromRow(row);
}

export async function lockMilestone(
  client: PoolClient,
  user: string,
  id: string,
) {
  const {
    rows: [row],
  } = await client.query<MilestoneRecord>(
    "SELECT id,name,deadline::text,revision FROM goals.milestones WHERE user_id=$1 AND id=$2 FOR UPDATE",
    [user, id],
  );
  if (!row) throw new HttpError(404, "Milestone not found.");
  return row;
}

export async function writeGoal(
  client: PoolClient,
  user: string,
  goal: GoalRecord,
  request?: string,
) {
  if (request) {
    const {
      rows: [row],
    } = await client.query<GoalRow>(
      `
      INSERT INTO goals.goals (user_id,id,name,type,exercise,target,target_max,repetitions,sets,milestone_id,
        deadline,created_day,created_at,baseline_value,baseline_day,baseline_label,achieved_day,achieved_at,origin,revision,request_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)
      ON CONFLICT (user_id,request_id) DO NOTHING RETURNING ${goalColumns}
    `,
      [user, goal.id, ...goalValues(goal), goal.revision, request],
    );
    if (row) return goalFromRow(row);
    const {
      rows: [existing],
    } = await client.query<GoalRow>(
      `SELECT ${goalColumns} FROM goals.goals WHERE user_id=$1 AND request_id=$2`,
      [user, request],
    );
    const prior = goalFromRow(existing);
    const intent = ({
      name,
      type,
      exercise,
      target,
      targetMax,
      reps,
      sets,
      milestone,
      deadline,
    }: Goal) =>
      JSON.stringify([
        name,
        type,
        exercise,
        target,
        targetMax,
        reps,
        sets,
        milestone,
        deadline,
      ]);
    if (intent(prior) !== intent(goal))
      throw new HttpError(
        409,
        "This request was already saved with different goal details.",
      );
    return prior;
  }
  const {
    rows: [row],
  } = await client.query<GoalRow>(
    `
    UPDATE goals.goals SET name=$3,type=$4,exercise=$5,target=$6,target_max=$7,repetitions=$8,sets=$9,milestone_id=$10,
      deadline=$11,created_day=$12,created_at=$13,baseline_value=$14,baseline_day=$15,baseline_label=$16,
      achieved_day=$17,achieved_at=$18,origin=$19,revision=$20 WHERE user_id=$1 AND id=$2 RETURNING ${goalColumns}
  `,
    [user, goal.id, ...goalValues(goal), goal.revision],
  );
  return goalFromRow(row);
}

export async function recordGoalDefinition(
  client: PoolClient,
  user: string,
  record: GoalRecord | MilestoneRecord,
) {
  const {
    origin: _origin,
    revision: _revision,
    ...definition
  } = { origin: "", ...record };
  await client.query(
    "INSERT INTO goals.definition_history (user_id,record_id,definition) VALUES ($1,$2,$3)",
    [user, record.id, definition],
  );
}

export async function readGoalDefinitions(
  user: string,
  id: string,
  limit: number,
  offset: number,
) {
  const { rows } = await postgresConnection().query<{
    changed_at: Date;
    definition: unknown;
  }>(
    "SELECT changed_at,definition FROM goals.definition_history WHERE user_id=$1 AND record_id=$2 ORDER BY sequence DESC LIMIT $3 OFFSET $4",
    [user, id, limit + 1, offset],
  );
  return {
    items: rows
      .slice(0, limit)
      .map((row) => ({
        changedAt: row.changed_at.toISOString(),
        definition: row.definition,
      })),
    nextOffset: rows.length > limit ? offset + limit : null,
  };
}
