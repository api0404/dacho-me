import {
  accountTimezone,
  accountToday,
} from "../../shared/account-calendar.js";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { modulesFor } from "../identity/modules.js";
import type { Goal } from "./model.js";
import { baselineFor, performance, supported } from "./service.js";
import { HttpError } from "../../shared/errors.js";
import { inTransaction, postgresPool } from "../../shared/postgres.js";
import {
  lockGoal,
  lockMilestone,
  readGoals,
  recordGoalDefinition,
  writeGoal,
  type MilestoneRecord,
} from "./store.js";

const name = z.string().trim().min(1).max(100);
const revision = z.string().min(1).max(100);
const milestoneInput = { name, deadline: z.iso.date() };
const goalInput = z.object({
  name,
  revision: revision.optional(),
  booking: z.uuid().optional(),
  type: z.enum(["body_weight", "weight_reps", "sets_reps"]),
  exercise: z.string().max(1000).optional(),
  target: z.number().min(0).max(1000),
  targetMax: z.number().min(1).max(1000).nullish(),
  reps: z.number().int().min(0).max(100).optional(),
  sets: z.number().int().min(1).max(20).optional(),
  milestone: z.string().max(100).nullish(),
  deadline: z.union([z.literal(""), z.iso.date()]).optional(),
  baseline: z
    .object({
      value: z.number().min(0).max(100_000),
      day: z.iso.date(),
      label: z.string().trim().min(1).max(150),
    })
    // Null goes back to the recorded results; without it the start stays as it is.
    .nullish(),
});

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success)
    throw new HttpError(
      400,
      parsed.error.issues[0]?.message ?? "Invalid goal details.",
    );
  return parsed.data;
}
async function permission(user: string, type: Goal["type"]) {
  if (!supported(await modulesFor(user), type))
    throw new HttpError(403, "This goal type is not enabled for your account.");
}
function checkRevision(stored: string, submitted?: string) {
  if (submitted !== undefined && stored !== submitted)
    throw new HttpError(
      409,
      "This record changed. Read the current revision before editing.",
    );
}

export async function createMilestone(user: string, body: unknown) {
  const input = parse(z.object({ ...milestoneInput, booking: z.uuid() }), body);
  return inTransaction(postgresPool(), async (client) => {
    const {
      rows: [created],
    } = await client.query<MilestoneRecord>(
      `
      INSERT INTO goals.milestones (user_id,id,name,deadline,revision,request_id) VALUES ($1,$2,$3,$4,$5,$6)
      ON CONFLICT (user_id,request_id) DO NOTHING RETURNING id,name,deadline::text,revision
    `,
      [
        user,
        randomUUID(),
        input.name,
        input.deadline,
        randomUUID(),
        input.booking,
      ],
    );
    if (created) return created;
    const {
      rows: [prior],
    } = await client.query<MilestoneRecord>(
      "SELECT id,name,deadline::text,revision FROM goals.milestones WHERE user_id=$1 AND request_id=$2",
      [user, input.booking],
    );
    if (prior.name !== input.name || prior.deadline !== input.deadline)
      throw new HttpError(
        409,
        "This request was already saved with different milestone details.",
      );
    return prior;
  });
}

export async function updateMilestone(user: string, id: string, body: unknown) {
  const input = parse(
    z.object({ ...milestoneInput, revision: revision.optional() }),
    body,
  );
  return inTransaction(postgresPool(), async (client) => {
    const prior = await lockMilestone(client, user, id);
    checkRevision(prior.revision, input.revision);
    if (prior.name === input.name && prior.deadline === input.deadline)
      return prior;
    const updated = {
      id,
      name: input.name,
      deadline: input.deadline,
      revision: randomUUID(),
    };
    await client.query(
      "UPDATE goals.milestones SET name=$3,deadline=$4,revision=$5 WHERE user_id=$1 AND id=$2",
      [user, id, updated.name, updated.deadline, updated.revision],
    );
    await recordGoalDefinition(client, user, prior);
    return updated;
  });
}

export function deleteMilestone(user: string, id: string) {
  return inTransaction(postgresPool(), async (client) => {
    const prior = await lockMilestone(client, user, id);
    if (
      (
        await client.query(
          "SELECT 1 FROM goals.goals WHERE user_id=$1 AND milestone_id=$2",
          [user, id],
        )
      ).rowCount
    )
      throw new HttpError(409, "Move or delete this milestone’s goals first.");
    await client.query(
      "DELETE FROM goals.milestones WHERE user_id=$1 AND id=$2",
      [user, id],
    );
    await recordGoalDefinition(client, user, prior);
    return { id, deleted: true as const };
  });
}

export function deleteGoal(user: string, id: string, revision?: string) {
  return inTransaction(postgresPool(), async (client) => {
    const prior = await lockGoal(client, user, id);
    checkRevision(prior.revision, revision);
    await permission(user, prior.type);
    await client.query("DELETE FROM goals.goals WHERE user_id=$1 AND id=$2", [
      user,
      id,
    ]);
    await recordGoalDefinition(client, user, prior);
    return { id, deleted: true as const };
  });
}

export function milestoneImpact(user: string, id: string) {
  return inTransaction(postgresPool(), async (client) => {
    const milestone = await lockMilestone(client, user, id);
    const linked = (await readGoals(user, client)).filter(
      (goal) => goal.milestone === id,
    );
    for (const goal of linked) await permission(user, goal.type);
    return {
      milestone,
      goals: linked
        .map(({ id, name, revision }) => ({ id, name, revision }))
        .sort((a, b) => a.id.localeCompare(b.id)),
    };
  });
}

export function assignMilestone(
  user: string,
  id: string,
  milestone: string | null,
  revision: string,
  deadline?: string,
) {
  return inTransaction(postgresPool(), async (client) => {
    if (milestone) await lockMilestone(client, user, milestone);
    const prior = await lockGoal(client, user, id);
    await permission(user, prior.type);
    if (
      prior.milestone === milestone &&
      (milestone || prior.deadline === deadline)
    )
      return prior;
    checkRevision(prior.revision, revision);
    const saved = await writeGoal(client, user, {
      ...prior,
      milestone,
      deadline: milestone ? "" : parse(z.iso.date(), deadline),
      revision: randomUUID(),
    });
    await recordGoalDefinition(client, user, prior);
    return saved;
  });
}

export async function saveGoal(
  user: string,
  body: unknown,
  id?: string,
  loadPerformance = () => performance(user),
) {
  const input = parse(goalInput, body);
  await permission(user, input.type);
  const data = await loadPerformance();
  const exercise =
    input.type === "body_weight" ? "" : (input.exercise?.trim() ?? "");
  const eligible = data.exercises.some(
    (row) =>
      row.series === exercise &&
      (input.type !== "weight_reps" ||
        ["barbell", "dumbbell", "equipment", "weighted"].includes(row.mode)),
  );
  if (input.type !== "body_weight" && !eligible)
    throw new HttpError(
      422,
      "Choose an exercise with compatible recorded sessions.",
    );
  const min =
    input.type === "body_weight" ? 1 : input.type === "weight_reps" ? 0.1 : 0;
  if (
    input.target < min ||
    (input.type === "body_weight" &&
      input.targetMax != null &&
      input.targetMax < input.target)
  )
    throw new HttpError(422, "Enter a valid target or range.");
  const reps = input.type === "body_weight" ? 0 : (input.reps ?? 0);
  if (
    input.type !== "body_weight" &&
    (!reps || (input.type === "weight_reps" && reps > 30))
  )
    throw new HttpError(422, "Enter a valid repetition target.");
  if (input.baseline && input.baseline.day > (await accountToday(user)))
    throw new HttpError(422, "Choose today or a past day as the start.");
  const milestone = input.milestone || null;
  const deadline = milestone ? "" : parse(z.iso.date(), input.deadline);
  return inTransaction(postgresPool(), async (client) => {
    if (milestone) await lockMilestone(client, user, milestone);
    const prior = id ? await lockGoal(client, user, id) : null;
    if (prior) {
      await permission(user, prior.type);
      checkRevision(prior.revision, input.revision);
    }
    const changed =
      !prior || prior.type !== input.type || prior.exercise !== exercise;
    const sets = input.type === "sets_reps" ? (input.sets ?? 1) : 1;
    const max = input.type === "body_weight" ? (input.targetMax ?? null) : null;
    const targetChanged =
      changed ||
      prior.target !== input.target ||
      prior.targetMax !== max ||
      prior.reps !== reps ||
      prior.sets !== sets;
    const kept = changed || input.baseline === null ? null : prior.baseline;
    const draft = {
      id: id ?? randomUUID(),
      name: input.name,
      type: input.type,
      exercise,
      target: input.target,
      targetMax: max,
      reps,
      sets,
      milestone,
      deadline,
      createdAt: changed ? new Date().toISOString() : prior.createdAt,
      // A different start can change the direction of a goal, so it is judged again.
      achievedAt:
        targetChanged || input.baseline !== undefined ? null : prior.achievedAt,
      baseline: input.baseline ?? kept,
      origin: prior?.origin ?? "",
      revision: randomUUID(),
    };
    draft.baseline ??= baselineFor(
      draft,
      data,
      draft.createdAt,
      await accountTimezone(user, client),
    );
    const result = await writeGoal(
      client,
      user,
      draft,
      prior ? undefined : parse(z.uuid(), input.booking),
    );
    if (prior) await recordGoalDefinition(client, user, prior);
    return result;
  });
}
