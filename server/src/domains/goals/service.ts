import {
  accountTimezone,
  accountToday,
} from "../../shared/account-calendar.js";
import { defaultTimezone, today } from "../../shared/calendar.js";
import { HttpError } from "../../shared/errors.js";
import { inTransaction, postgresPool } from "../../shared/postgres.js";
import { onRecordsChanged } from "../../shared/record-events.js";
import { modulesFor, type ModuleGrants } from "../identity/modules.js";
import { trainingAnalytics } from "../training/service.js";
import { readWeights } from "../weight/body.js";
import {
  createdDay,
  evaluateGoal,
  historyFor,
  relevantWeightGoal,
  type Goal,
  type Session,
  type Weight,
} from "./model.js";
import { readGoals, readMilestones } from "./store.js";

const syncErrors = new Map<string, string>();
export const supported = (grants: ModuleGrants, type: unknown) =>
  type === "body_weight"
    ? grants.weight
    : ["weight_reps", "sets_reps"].includes(String(type)) && grants.boostcamp;
export async function performance(user: string) {
  const grants = await modulesFor(user);
  const [training, weight] = await Promise.allSettled([
    grants.boostcamp ? trainingAnalytics(user) : Promise.resolve(null),
    grants.weight
      ? readWeights(user).then((result) => result.measurements)
      : Promise.resolve([]),
  ]);
  const analytics = training.status === "fulfilled" ? training.value : null;
  return {
    sessions: analytics?.sessions ?? ([] as Session[]),
    weights: weight.status === "fulfilled" ? weight.value : ([] as Weight[]),
    errors: [
      ...(training.status === "rejected"
        ? ["Training data could not be refreshed."]
        : []),
      ...(weight.status === "rejected"
        ? ["Weight data could not be refreshed."]
        : []),
    ],
    exercises: [
      ...new Map(
        analytics?.sessions
          .flatMap((session) =>
            session.exercises.map((e) => ({
              series: e.series,
              name: e.name,
              aliases: e.aliases,
              mode: e.mode,
              perSide: e.perSide,
            })),
          )
          .map((e) => [e.series, e]) ?? [],
      ).values(),
    ],
  };
}
export function baselineFor(
  goal: Pick<
    Goal,
    "type" | "exercise" | "target" | "targetMax" | "reps" | "sets"
  >,
  data: Awaited<ReturnType<typeof performance>>,
  createdAt: string,
  timezone = defaultTimezone,
) {
  const history = historyFor(
    goal,
    data.weights,
    data.sessions,
    today(timezone),
  );
  const previous = history
    .filter((p) => p.day <= createdDay(createdAt, timezone))
    .at(-1);
  const age = previous
    ? (Date.parse(createdDay(createdAt, timezone)) - Date.parse(previous.day)) /
      86400000
    : Infinity;
  const point =
    age <= (goal.type === "body_weight" ? 7 : 21)
      ? previous
      : history.find((p) => p.day >= createdDay(createdAt, timezone));
  return point
    ? { value: point.value, day: point.day, label: point.label }
    : null;
}
async function readGoalOverview(user: string) {
  const grants = await modulesFor(user);
  const types = ["body_weight", "weight_reps", "sets_reps"].filter((type) =>
    supported(grants, type),
  );
  if (!types.length)
    return { types, goals: [], milestones: [], exercises: [], errors: [] };
  const [rows, milestones, data] = await Promise.all([
    readGoals(user),
    readMilestones(user),
    performance(user),
  ]);
  const timezone = await accountTimezone(user),
    now = today(timezone);
  const goals = rows
    .filter((row) => types.includes(row.type))
    .map((row) => {
      const goal = {
        ...row,
        baseline:
          row.baseline ?? baselineFor(row, data, row.createdAt, timezone),
      };
      return {
        ...evaluateGoal(
          goal,
          milestones.find((milestone) => milestone.id === goal.milestone),
          data.weights,
          data.sessions,
          now,
          timezone,
        ),
        revision: row.revision,
      };
    });
  return {
    types,
    goals,
    milestones: milestones.map((milestone) => ({
      ...milestone,
      remainingDays: Math.ceil(
        (Date.parse(milestone.deadline) - Date.parse(now)) / 86400000,
      ),
      total: goals.filter((goal) => goal.milestone === milestone.id).length,
      achieved: goals.filter(
        (goal) => goal.milestone === milestone.id && goal.achievedAt,
      ).length,
    })),
    exercises: data.exercises,
    errors: [
      ...data.errors,
      ...(syncErrors.has(user) ? [syncErrors.get(user)!] : []),
    ],
  };
}

export async function reconcileGoals(user: string) {
  try {
    const timezone = await accountTimezone(user);
    const overview = await readGoalOverview(user);
    if (overview.errors.some((error) => error !== syncErrors.get(user)))
      throw new HttpError(503, "Goal inputs could not be refreshed.");
    await inTransaction(postgresPool(), async (client) => {
      for (const goal of overview.goals) {
        if (!goal.baseline && !goal.achievedAt) continue;
        await client.query(
          `
          UPDATE goals.goals SET baseline_value=coalesce(baseline_value,$4),baseline_day=coalesce(baseline_day,$5),
            baseline_label=coalesce(baseline_label,$6),achieved_day=coalesce(achieved_day,$7)
          WHERE user_id=$1 AND id=$2 AND revision=$3
            AND ((baseline_value IS NULL AND $4::double precision IS NOT NULL) OR
                 (achieved_day IS NULL AND $7::date IS NOT NULL))
        `,
          [
            user,
            goal.id,
            goal.revision,
            goal.baseline?.value ?? null,
            goal.baseline?.day ?? null,
            goal.baseline?.label ?? null,
            goal.achievedAt ? createdDay(goal.achievedAt, timezone) : null,
          ],
        );
      }
    });
    syncErrors.delete(user);
  } catch (error) {
    syncErrors.set(
      user,
      "Goal progress could not be saved. Synchronization will retry.",
    );
    throw error;
  } finally {
    overviewCache.delete(user);
  }
}

// Home and Body share the same short-lived read; permission/source changes use a new key.
const overviewCache = new Map<
  string,
  {
    key: string;
    expires: number;
    result: Promise<Awaited<ReturnType<typeof readGoalOverview>>>;
  }
>();
onRecordsChanged((user) => {
  overviewCache.delete(user);
});
export async function goalOverview(user: string) {
  const timezone = await accountTimezone(user);
  const key = JSON.stringify([
    await modulesFor(user),
    timezone,
    today(timezone),
  ]);
  const prior = overviewCache.get(user);
  if (prior?.key === key && prior.expires > Date.now()) return prior.result;
  if (overviewCache.size >= 64)
    overviewCache.delete(overviewCache.keys().next().value!);
  const entry = { key, expires: Infinity, result: readGoalOverview(user) };
  overviewCache.set(user, entry);
  entry.result.then(
    () => {
      entry.expires = Date.now() + 5_000;
    },
    () => {
      if (overviewCache.get(user) === entry) overviewCache.delete(user);
    },
  );
  return entry.result;
}
export async function effectiveWeightSettings(user: string) {
  const overview = await goalOverview(user);
  const goal = relevantWeightGoal(overview.goals, await accountToday(user));
  const milestone =
    goal && overview.milestones.find((m) => m.id === goal.milestone);
  return {
    goalsManaged: !!goal,
    activeGoal: goal
      ? {
          id: goal.id,
          name: goal.name,
          target: goal.target,
          targetMax: goal.targetMax,
          deadline: goal.deadline,
          milestone: milestone?.name ?? null,
          achievedAt: goal.achievedAt,
          direction: goal.weightDirection ?? "unknown",
        }
      : null,
    target: goal?.target ?? null,
    direction: goal?.weightDirection ?? "unknown",
  };
}
