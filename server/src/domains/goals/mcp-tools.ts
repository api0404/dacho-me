import { accountTimezone } from "../../shared/account-calendar.js";
import type { Scope } from "../integrations/oauth.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { HttpError } from "../../shared/errors.js";
import { inSavepoint } from "../../shared/postgres.js";
import { recordsChanged } from "../../shared/record-events.js";
import { serialize } from "../../shared/serialize.js";
import { withAccountWrite } from "../identity/account-deletion.js";
import {
  day,
  itemResults,
  pageInput,
  pageOf,
  readHints,
  security,
  type RunTool,
} from "../integrations/tool-contract.js";
import { previewToken } from "../../shared/intent.js";
import { postgresWriteReceipt } from "../integrations/postgres-receipt.js";
import {
  assignMilestone,
  createMilestone,
  deleteGoal,
  deleteMilestone,
  milestoneImpact,
  saveGoal,
  updateMilestone,
} from "./commands.js";
import { goalOverview, performance } from "./service.js";
import {
  readGoalDefinitions,
  readGoals,
  readMilestones,
  type GoalRecord,
} from "./store.js";
import { evaluateGoal } from "./model.js";
import { modulesFor } from "../identity/modules.js";
import { today } from "../../shared/calendar.js";

const name = z.string().trim().min(1).max(100);
const revision = z.string().min(1).max(100);
const reference = z.object({ id: z.uuid(), revision });
const type = z.enum(["body_weight", "weight_reps", "sets_reps"]);
const goal = z.object({
  requestId: z.uuid(),
  existing: reference.optional(),
  name,
  type,
  target: z
    .number()
    .min(0)
    .max(1000)
    .describe(
      "Body weight or exercise load in kg, with 0 for unassisted bodyweight sets.",
    ),
  targetMax: z.number().min(1).max(1000).optional(),
  exercise: z.string().min(1).max(1000).optional(),
  reps: z.number().int().min(1).max(100).optional(),
  sets: z.number().int().min(1).max(20).optional(),
  deadline: day.optional(),
  milestone: z.uuid().optional(),
  baseline: z
    .object({
      value: z.number().min(0).max(100_000),
      day,
      label: z.string().trim().min(1).max(150),
    })
    .optional()
    .describe(
      "Explicit baseline in kg, estimated 1RM, or qualifying repetitions according to the goal type. Omit to use recorded performance.",
    ),
});
const publicGoal = <T extends { origin: string }>(record: T) => {
  const { origin: _origin, ...result } = record;
  return result;
};

export function registerGoalTools(
  server: McpServer,
  user: string,
  run: RunTool,
  has: (scope: Scope) => boolean,
) {
  const write = (action: () => Promise<Record<string, unknown>>) =>
    run("goals:write", () =>
      withAccountWrite(user, () =>
        serialize("goals:" + user, async () => {
          try {
            return await action();
          } finally {
            recordsChanged(user);
          }
        }),
      ),
    );
  if (has("goals:read"))
    server.registerTool(
      "get_goals",
      {
        description:
          "Read goals, milestones, baselines, recent supporting records and calculated progress. Schedule progress is a numerical comparison to target and deadline.",
        inputSchema: {
          ...pageInput,
          ids: z.array(z.uuid()).max(50).optional(),
          type: type.optional(),
          historyLimit: z.number().int().min(0).max(50).default(5),
          historyOffset: z.number().int().min(0).default(0),
          includeDefinitionHistory: z.boolean().default(false),
        },
        annotations: readHints,
        _meta: security("goals:read"),
      },
      (input) =>
        run("goals:read", async () => {
          const report = await goalOverview(user);
          const page = pageOf(
            report.goals.filter(
              (goal) =>
                (!input.ids?.length || input.ids.includes(goal.id)) &&
                (!input.type || goal.type === input.type),
            ),
            input,
          );
          return {
            ...page,
            milestones: await Promise.all(
              report.milestones.map(async (milestone) => ({
                ...milestone,
                ...(input.includeDefinitionHistory &&
                  input.historyLimit > 0 && {
                    definitionHistory: await readGoalDefinitions(
                      user,
                      milestone.id,
                      input.historyLimit,
                      input.historyOffset,
                    ),
                  }),
              })),
            ),
            errors: report.errors,
            items: await Promise.all(
              page.items.map(async ({ history, records, ...record }) => ({
                ...publicGoal(record),
                ...(input.includeDefinitionHistory &&
                  input.historyLimit > 0 && {
                    definitionHistory: await readGoalDefinitions(
                      user,
                      record.id,
                      input.historyLimit,
                      input.historyOffset,
                    ),
                  }),
                history: pageOf([...history].reverse(), {
                  limit: input.historyLimit,
                  offset: input.historyOffset,
                }),
                records: pageOf([...records].reverse(), {
                  limit: input.historyLimit,
                  offset: input.historyOffset,
                }),
              })),
            ),
          };
        }),
    );
  const loadPerformance = () => {
    let report: ReturnType<typeof performance> | undefined;
    return () => (report ??= performance(user));
  };
  async function evaluated(
    record: GoalRecord,
    load: ReturnType<typeof loadPerformance>,
  ) {
    const data = await load();
    const timezone = await accountTimezone(user);
    const milestone = (await readMilestones(user)).find(
      (row) => row.id === record.milestone,
    );
    const {
      history: _history,
      records: _records,
      ...result
    } = evaluateGoal(
      record,
      milestone,
      data.weights,
      data.sessions,
      today(timezone),
      timezone,
    );
    return { ...publicGoal(result), revision: record.revision };
  }
  async function summary() {
    const grants = await modulesFor(user);
    const goals = (await readGoals(user)).filter((row) =>
      row.type === "body_weight" ? grants.weight : grants.boostcamp,
    );
    return {
      goals: goals.length,
      milestones: (await readMilestones(user)).length,
    };
  }
  const save = (
    item: z.infer<typeof goal>,
    load: ReturnType<typeof loadPerformance>,
  ) =>
    postgresWriteReceipt(user, "goal-save", item.requestId, item, async () => {
      const row = await saveGoal(
        user,
        { ...item, booking: item.requestId, revision: item.existing?.revision },
        item.existing?.id,
        load,
      );
      return { goal: await evaluated(row, load) };
    });
  if (has("goals:write"))
    server.registerTool(
      "save_goal",
      {
        description:
          "Create or replace goal definitions in a batch. For edits, supply ID and revision. Use a recorded exercise variant ID for exercise goals. Existing goal types support a body-weight target, a load × reps target, or a sets × reps target.",
        inputSchema: { items: z.array(goal).min(1).max(20) },
        _meta: security("goals:write"),
      },
      ({ items }) =>
        write(async () => {
          const load = loadPerformance();
          return {
            results: await itemResults(items, (item) => save(item, load)),
          };
        }),
    );
  if (has("goals:write"))
    server.registerTool(
      "save_milestone",
      {
        description:
          "Create or edit a milestone. Assign existing goals by ID and revision, and optionally create additional goals in the same call.",
        inputSchema: {
          requestId: z.uuid(),
          existing: reference.optional(),
          name,
          deadline: day,
          goals: z.array(reference).max(30).default([]),
          newGoals: z
            .array(
              goal.omit({ existing: true, milestone: true, deadline: true }),
            )
            .max(20)
            .default([]),
        },
        _meta: security("goals:write"),
      },
      (input) =>
        write(() =>
          postgresWriteReceipt(
            user,
            "milestone-batch-save",
            input.requestId,
            input,
            async () => {
              // Reuse milestone IDs from receipts created before whole-batch replay.
              const row = await postgresWriteReceipt(
                user,
                "milestone-save",
                input.requestId,
                { ...input, goals: undefined, newGoals: undefined },
                async () => {
                  const page = input.existing
                    ? await updateMilestone(user, input.existing.id, {
                        ...input,
                        revision: input.existing.revision,
                      })
                    : await createMilestone(user, {
                        ...input,
                        booking: input.requestId,
                      });
                  return page;
                },
              );
              const load = loadPerformance();
              const results = await itemResults(input.goals, (goal) =>
                inSavepoint(async () => {
                  const page = await assignMilestone(
                    user,
                    goal.id,
                    row.id,
                    goal.revision,
                  );
                  return { goal: await evaluated(page, load) };
                }),
              );
              const created = await itemResults(input.newGoals, (item) =>
                inSavepoint(() => save({ ...item, milestone: row.id }, load)),
              );
              return {
                milestone: row,
                results,
                created,
                summary: await summary(),
              };
            },
          ),
        ),
    );
  if (has("goals:write"))
    server.registerTool(
      "remove_goal_or_milestone",
      {
        description:
          "Remove a goal by ID and revision. For milestones, preview the linked goals, then supply the returned confirmation. Removing a milestone detaches linked goals and preserves their deadline.",
        inputSchema: {
          target: z.discriminatedUnion("type", [
            z.object({
              type: z.literal("goal"),
              id: z.uuid(),
              revision,
              requestId: z.uuid(),
            }),
            z.object({
              type: z.literal("milestone"),
              id: z.uuid(),
              confirmation: z.string().min(1).max(100).optional(),
              requestId: z.uuid().optional(),
            }),
          ]),
        },
        annotations: { destructiveHint: true },
        _meta: security("goals:write"),
      },
      ({ target }) =>
        write(async () => {
          if (target.type === "goal")
            return postgresWriteReceipt(
              user,
              "goal-remove",
              target.requestId,
              target,
              async () => {
                await deleteGoal(user, target.id, target.revision);
                return {
                  id: target.id,
                  deleted: true,
                  summary: await summary(),
                };
              },
            );
          if (!target.confirmation) {
            const impact = await milestoneImpact(user, target.id);
            return {
              preview: true,
              ...impact,
              confirmation: previewToken([user, impact]),
            };
          }
          const confirmation = target.confirmation;
          if (!target.requestId)
            throw new HttpError(
              400,
              "Supply a requestId to confirm this removal.",
            );
          return postgresWriteReceipt(
            user,
            "milestone-remove",
            target.requestId,
            target,
            async () => {
              const impact = await milestoneImpact(user, target.id);
              if (previewToken([user, impact]) !== confirmation)
                throw new HttpError(
                  409,
                  "The milestone or its linked goals changed. Request a fresh preview.",
                );
              for (const goal of impact.goals)
                await assignMilestone(
                  user,
                  goal.id,
                  null,
                  goal.revision,
                  impact.milestone.deadline,
                );
              await deleteMilestone(user, target.id);
              return { id: target.id, deleted: true, summary: await summary() };
            },
          );
        }),
    );
}
