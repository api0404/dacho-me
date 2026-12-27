import type { Scope } from "../integrations/oauth.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { withAccountWrite } from "../identity/account-deletion.js";
import {
  readHints,
  security,
  type RunTool,
  withInboxPolicy,
} from "../integrations/tool-contract.js";
import { boostcampRun, startBoostcampRun } from "./routes.js";

const syncState = z.enum(["running", "interrupted", "failed", "succeeded"]);
const runDetails = z.looseObject({
  createdSessionIds: z.array(z.string()).nullable().optional(),
  changedSessionIds: z.array(z.string()).nullable().optional(),
  latestVerifiedSessionId: z.string().nullable().optional(),
  attention: z.boolean().optional(),
  reviewCount: z.number().optional(),
});
const nextAction = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("poll"),
    runId: z.uuid(),
    afterSeconds: z.number().int(),
  }),
  z.object({ type: z.literal("review_sync_issues") }),
  z.object({ type: z.literal("grant_training_read") }),
  z.object({
    type: z.literal("get_session"),
    selection: z.enum([
      "latest_verified",
      "changed_by_sync",
      "latest_recorded",
    ]),
    arguments: z.object({
      ids: z.array(z.string()).optional(),
      comparePrevious: z.number().int(),
    }),
  }),
]);
const syncStatus = z.looseObject({
  run: z.null().optional().describe("Present when no import has run."),
  configured: z.boolean().optional(),
  runId: z.uuid().nullable().optional(),
  state: syncState.optional(),
  startedAt: z.string().nullable().optional(),
  finishedAt: z.string().nullable().optional(),
  error: z.string().nullable(),
  result: runDetails.nullable(),
  nextAction: nextAction.nullable().optional(),
});

const poll = (runId: string) => ({
  type: "poll" as const,
  runId,
  afterSeconds: 5,
});

function workflow(
  run: Awaited<ReturnType<typeof boostcampRun>>,
  canReadTraining: boolean,
) {
  if ("run" in run || !run.runId) return run;
  const result = runDetails.nullable().safeParse(run.result);
  const details = result.success ? result.data : null;
  const changed = [
    ...new Set([
      ...(details?.createdSessionIds ?? []),
      ...(details?.changedSessionIds ?? []),
    ]),
  ];
  let action: z.infer<typeof nextAction> | null = null;
  if (run.state === "running") action = poll(run.runId);
  if (run.state === "succeeded") {
    if (details?.attention || (details?.reviewCount ?? 0) > 0)
      action = { type: "review_sync_issues" };
    else if (!canReadTraining) action = { type: "grant_training_read" };
    else {
      const verified = details?.latestVerifiedSessionId;
      action = {
        type: "get_session",
        selection: verified
          ? "latest_verified"
          : changed.length
            ? "changed_by_sync"
            : "latest_recorded",
        arguments: {
          ...(verified
            ? { ids: [verified] }
            : changed.length
              ? { ids: changed.slice(0, 10) }
              : {}),
          comparePrevious: 2,
        },
      };
    }
  }
  return { ...run, nextAction: action };
}

export function registerBoostcampTools(
  server: McpServer,
  user: string,
  run: RunTool,
  has: (scope: Scope) => boolean,
) {
  if (has("training:sync"))
    server.registerTool(
      "start_boostcamp_sync",
      {
        description:
          "Start a Boostcamp import or reuse the running import. Poll get_boostcamp_sync with the runId and follow its nextAction before analyzing a session.",
        inputSchema: {
          requestId: z
            .uuid()
            .optional()
            .describe("Reuse to retrieve the same launched run on retry."),
        },
        outputSchema: {
          runId: z.uuid(),
          state: z.literal("running"),
          reused: z.boolean(),
          nextAction,
        },
        annotations: { destructiveHint: false, openWorldHint: true },
        _meta: withInboxPolicy(security("training:sync"), {
          commandRequestId: true,
          ownTransaction: true,
        }),
      },
      ({ requestId }) =>
        run("training:sync", async () => {
          const started = await withAccountWrite(user, () =>
            startBoostcampRun(user, true, requestId),
          );
          return { ...started, nextAction: poll(started.runId) };
        }),
    );
  server.registerTool(
    "get_boostcamp_sync",
    {
      description:
        "Check an import by run ID, or report the most recent run. Follow nextAction. latest_verified identifies a session verified by this run even if unchanged. latest_recorded is a fallback and does not prove that the workout was newly imported.",
      inputSchema: { runId: z.uuid().optional() },
      annotations: readHints,
      _meta: security("training:read", "training:sync"),
      outputSchema: syncStatus,
    },
    ({ runId }) =>
      run(["training:read", "training:sync"], async () =>
        workflow(await boostcampRun(user, runId), has("training:read")),
      ),
  );
}
