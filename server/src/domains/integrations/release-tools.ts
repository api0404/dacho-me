import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { HttpError } from "../../shared/errors.js";
import { postgresPool } from "../../shared/postgres.js";
import type { Scope } from "./oauth.js";
import { activeReleaseAccess } from "./release-access.js";
import {
  readHints,
  security,
  type RunTool,
  withInboxPolicy,
} from "./tool-contract.js";

const repository = "api0404/dacho-me";
const workflow = "release.yml";
const root = "/repos/" + repository;
const operation = "release-deployment";
const shaSchema = z
  .string()
  .length(40)
  .regex(/^[a-f0-9]{40}$/);
const runSchema = z.object({
  id: z.number().int().positive(),
  head_sha: shaSchema,
  head_branch: z.string(),
  event: z.string(),
  display_title: z.string(),
  status: z.string(),
  conclusion: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});
const runsSchema = z.object({ workflow_runs: z.array(runSchema) });
const jobSchema = z.object({
  name: z.string(),
  status: z.string(),
  conclusion: z.string().nullable(),
  steps: z
    .array(
      z.object({
        name: z.string(),
        status: z.string(),
        conclusion: z.string().nullable(),
      }),
    )
    .optional(),
});
type Run = z.infer<typeof runSchema>;
type Receipt = {
  state:
    | "queued"
    | "reserved"
    | "accepted"
    | "unknown"
    | "rejected"
    | "blocked"
    | "superseded";
  requestedAt: string;
  updatedAt?: string;
  reason?: string;
};
const title = (sha: string) => "MCP deploy " + sha;
const link = (id: number) =>
  "https://github.com/" + repository + "/actions/runs/" + id;

async function github(
  path: string,
  method: "GET" | "POST" = "GET",
  body?: unknown,
) {
  const token = process.env.DACHO_RELEASE_GITHUB_TOKEN?.trim();
  if (!token)
    throw new HttpError(503, "Release integration is not configured.");
  // All paths originate here, never from tool inputs. Do not follow redirects
  // or expose GitHub response bodies, headers, or credentials in tool errors.
  try {
    return await fetch("https://api.github.com" + root + path, {
      method,
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
      headers: {
        Authorization: "Bearer " + token,
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch {
    throw new HttpError(502, "GitHub release API could not be reached.");
  }
}

async function read<T>(path: string, schema: z.ZodType<T>): Promise<T> {
  const response = await github(path);
  if (!response.ok)
    throw new HttpError(
      502,
      "GitHub release API returned HTTP " + response.status + ".",
    );
  try {
    return schema.parse(await response.json());
  } catch {
    throw new HttpError(502, "GitHub returned an unexpected release response.");
  }
}

async function mainSha() {
  const ref = await read(
    "/git/ref/heads/main",
    z.object({ object: z.object({ sha: shaSchema }) }),
  );
  return ref.object.sha;
}
async function workflowRuns(sha: string, event: "push" | "workflow_dispatch") {
  const query = new URLSearchParams({
    branch: "main",
    head_sha: sha,
    event,
    per_page: "100",
  });
  const result = await read(
    "/actions/workflows/" + workflow + "/runs?" + query,
    runsSchema,
  );
  return result.workflow_runs
    .filter(
      (run) =>
        run.head_sha === sha &&
        run.head_branch === "main" &&
        run.event === event,
    )
    .sort((a, b) => b.id - a.id);
}
function formatRun(run: Run | undefined) {
  return run
    ? {
        runId: run.id,
        url: link(run.id),
        sha: run.head_sha,
        status: run.status,
        conclusion: run.conclusion,
        createdAt: run.created_at,
        updatedAt: run.updated_at,
      }
    : null;
}
function resolveServerSha() {
  try {
    return (
      /\/srv\/dacho-releases\/([a-f0-9]{40})-[a-z0-9_]{8}\//.exec(
        realpathSync(fileURLToPath(import.meta.url)),
      )?.[1] ?? null
    );
  } catch {
    return null;
  }
}
// Capture the revision of this running process, not a later filesystem switch.
const runningServerSha = resolveServerSha();
async function assertAccess(user: string) {
  if (!(await activeReleaseAccess(user)))
    throw new HttpError(
      403,
      "Production release access is not enabled for this account.",
    );
}
async function receipt(user: string, sha: string) {
  const {
    rows: [row],
  } = await postgresPool().query<{ result: Receipt }>(
    "SELECT result FROM core.write_receipts WHERE user_id=$1 AND operation=$2 AND request_id=$3",
    [user, operation, sha],
  );
  return row?.result ?? null;
}

export async function releaseStatus(user: string) {
  await assertAccess(user);
  const sha = await mainSha();
  const [checks, dispatches, request] = await Promise.all([
    workflowRuns(sha, "push"),
    workflowRuns(sha, "workflow_dispatch"),
    receipt(user, sha),
  ]);
  return {
    repository,
    workflow,
    branch: "main",
    mainSha: sha,
    runningServerSha,
    mainChecks: formatRun(checks[0]),
    deploymentRequest: request,
    deploymentRun: formatRun(
      dispatches.find((run) => run.display_title === title(sha)),
    ),
    actionsUrl:
      "https://github.com/" + repository + "/actions/workflows/" + workflow,
  };
}

export async function deploymentStatus(user: string, sha: string) {
  await assertAccess(user);
  shaSchema.parse(sha);
  const [request, runs] = await Promise.all([
    receipt(user, sha),
    workflowRuns(sha, "workflow_dispatch"),
  ]);
  const run = runs.find((item) => item.display_title === title(sha));
  const jobs = run
    ? (
        await read(
          "/actions/runs/" + run.id + "/jobs?per_page=100",
          z.object({ jobs: z.array(jobSchema) }),
        )
      ).jobs
    : [];
  const promotion = jobs
    .find((job) => job.name === "deploy")
    ?.steps?.find(
      (step) => step.name === "Migrate PostgreSQL and deploy to dacho.me",
    );
  return {
    sha,
    request,
    run: formatRun(run),
    jobs,
    promotionSucceeded: promotion?.conclusion === "success",
    runningServerSha: runningServerSha,
    runningRequestedCommit: runningServerSha === sha,
    note:
      request?.state === "queued"
        ? "Waiting for exact main checks outside GitHub Actions."
        : !run && request
          ? "Run not visible; do not dispatch blindly again."
          : null,
  };
}

async function transition(
  user: string,
  sha: string,
  from: Receipt["state"],
  to: Receipt,
  requireAccess = false,
) {
  const { rowCount } = await postgresPool().query(
    `UPDATE core.write_receipts SET result=$4::jsonb
      WHERE user_id=$1 AND operation=$2 AND request_id=$3 AND result->>'state'=$5
        AND (NOT $6::boolean OR EXISTS (SELECT 1 FROM identity."user" WHERE id=$1 AND role='admin'
          AND "emailVerified" AND (NOT coalesce(banned,false) OR "banExpires" <= CURRENT_TIMESTAMP)))`,
    [user, operation, sha, JSON.stringify(to), from, requireAccess],
  );
  return rowCount === 1;
}

// Only the queued -> reserved compare-and-set may initiate an external write.
// A crashed/ambiguous reservation is never automatically retried.
export async function advanceQueuedRelease(
  user: string,
  sha: string,
  now = Date.now(),
): Promise<Receipt | null> {
  const current = await receipt(user, sha);
  if (!current || current.state !== "queued") return current;
  async function finish(state: Receipt["state"], reason: string) {
    const next = {
      ...current!,
      state,
      reason,
      updatedAt: new Date().toISOString(),
    };
    await transition(user, sha, "queued", next);
    return receipt(user, sha);
  }
  if (!(await activeReleaseAccess(user)))
    return finish("blocked", "Release authorization revoked");
  if (now - Date.parse(current.requestedAt) > 2 * 3600000)
    return finish("blocked", "Queued approval expired");
  if ((await mainSha()) !== sha)
    return finish("superseded", "Main changed after approval");
  if (runningServerSha === sha)
    return finish("superseded", "Commit already running");
  const check = (await workflowRuns(sha, "push"))[0];
  if (check?.status === "completed" && check.conclusion !== "success")
    return finish("blocked", "Exact main checks did not succeed");
  // Allow GitHub to register the push. A docs-only commit may have no push run.
  if (
    check
      ? check.status !== "completed"
      : now - Date.parse(current.requestedAt) < 60_000
  )
    return current;
  const existing = (await workflowRuns(sha, "workflow_dispatch")).find(
    (run) => run.display_title === title(sha),
  );
  if (existing) return finish("accepted", "Matching dispatch already exists");
  if ((await mainSha()) !== sha)
    return finish("superseded", "Main changed after approval");
  await assertAccess(user);
  const reserved: Receipt = {
    ...current,
    state: "reserved",
    updatedAt: new Date().toISOString(),
  };
  if (!(await transition(user, sha, "queued", reserved, true)))
    return receipt(user, sha);
  let state: Receipt["state"] = "unknown";
  try {
    await assertAccess(user);
    const response = await github(
      "/actions/workflows/" + workflow + "/dispatches",
      "POST",
      { ref: "main", inputs: { deploy: "true", expected_sha: sha } },
    );
    state = response.ok
      ? "accepted"
      : response.status >= 400 &&
          response.status < 500 &&
          response.status !== 408
        ? "rejected"
        : "unknown";
  } catch {
    // Network failure is ambiguous. The durable reservation prevents retries.
  }
  const request: Receipt = {
    ...reserved,
    state,
    updatedAt: new Date().toISOString(),
  };
  await transition(user, sha, "reserved", request);
  console.info(
    JSON.stringify({
      component: "release-mcp",
      event: "dispatch",
      user,
      sha,
      state,
    }),
  );
  return request;
}

export function startReleaseScheduler() {
  let stopped = false,
    running: Promise<void> | undefined;
  function tick() {
    if (stopped || running || process.env.DACHO_RELEASE_MCP_ENABLED !== "true")
      return;
    running = (async () => {
      const owner = process.env.DACHO_RELEASE_OWNER_ID;
      if (!owner) return;
      const { rows } = await postgresPool().query<{ request_id: string }>(
        "SELECT request_id FROM core.write_receipts WHERE user_id=$1 AND operation=$2 AND result->>'state'='queued' ORDER BY request_id LIMIT 20",
        [owner, operation],
      );
      for (const row of rows) {
        try {
          await advanceQueuedRelease(owner, row.request_id);
        } catch {
          console.warn(
            "Queued release check failed; no unreserved dispatch attempted.",
          );
        }
      }
    })()
      .catch(() => console.warn("Release queue unavailable"))
      .finally(() => {
        running = undefined;
      });
  }
  const timer = setInterval(tick, 15_000);
  timer.unref();
  tick();
  return async () => {
    stopped = true;
    clearInterval(timer);
    await running;
  };
}

export async function deployRelease(user: string, sha: string) {
  await assertAccess(user);
  shaSchema.parse(sha);
  const prior = await receipt(user, sha);
  if (prior)
    return {
      sha,
      request: prior,
      duplicate: true,
      note: "Request already exists; use get_deployment_status. A failed or uncertain dispatch requires manual review.",
    };
  if ((await mainSha()) !== sha)
    throw new HttpError(
      409,
      "Main changed; get release status and approve the new commit.",
    );
  const check = (await workflowRuns(sha, "push"))[0];
  if (check?.status === "completed" && check.conclusion !== "success")
    throw new HttpError(
      409,
      "The exact main commit has an unsuccessful push workflow. Resolve it before deployment.",
    );
  if (runningServerSha === sha)
    return { sha, alreadyRunning: true, duplicate: false };
  const existing = (await workflowRuns(sha, "workflow_dispatch")).find(
    (run) => run.display_title === title(sha),
  );
  if (existing) return { sha, duplicate: true, run: formatRun(existing) };
  const queued: Receipt = {
    state: "queued",
    requestedAt: new Date().toISOString(),
  };
  const inserted = await postgresPool().query(
    `INSERT INTO core.write_receipts(user_id,operation,request_id,fingerprint,result)
      SELECT id,$2,$3,$3,$4::jsonb FROM identity."user" WHERE id=$1 AND role='admin'
        AND "emailVerified" AND (NOT coalesce(banned,false) OR "banExpires" <= CURRENT_TIMESTAMP)
      ON CONFLICT (user_id,operation,request_id) DO NOTHING`,
    [user, operation, sha, JSON.stringify(queued)],
  );
  if (!inserted.rowCount) {
    const current = await receipt(user, sha);
    if (!current) throw new HttpError(403, "Release authorization changed.");
    return { sha, request: current, duplicate: true };
  }
  // Dispatch immediately only when checks are already successful; otherwise the
  // durable queue survives restarts and waits without occupying an Actions runner.
  const request =
    check?.conclusion === "success"
      ? await advanceQueuedRelease(user, sha)
      : queued;
  return {
    sha,
    request,
    duplicate: false,
    note:
      request?.state === "queued"
        ? "Approval queued on the server. No Actions runner waits for the build."
        : request?.state === "accepted"
          ? "GitHub accepted the dispatch. Check get_deployment_status."
          : "Check deployment status before any manual retry.",
  };
}

export function registerReleaseTools(
  server: McpServer,
  user: string,
  run: RunTool,
  has: (scope: Scope) => boolean,
) {
  if (has("deployment:read")) {
    const scope = "deployment:read";
    const meta = {
      annotations: { ...readHints, openWorldHint: true },
      _meta: security(scope),
    };
    server.registerTool(
      "get_release_status",
      {
        ...meta,
        description:
          "Read exact main commit, latest main checks, current running server SHA and MCP deployment request. Admin only.",
        inputSchema: {},
      },
      () => run(scope, () => releaseStatus(user)),
    );
    server.registerTool(
      "get_deployment_status",
      {
        ...meta,
        description:
          "Check MCP release dispatch, GitHub jobs and promotion result for the specified commit.",
        inputSchema: { sha: shaSchema },
      },
      ({ sha }) => run(scope, () => deploymentStatus(user, sha)),
    );
  }
  if (has("deployment:write")) {
    const scope = "deployment:write";
    server.registerTool(
      "deploy_release",
      {
        annotations: {
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: true,
          openWorldHint: true,
        },
        _meta: withInboxPolicy(security(scope), { ownTransaction: true }),
        description:
          "Queue deployment of the exact approved main commit on the server, dispatching only when checks finish successfully (or a docs-only commit has no push check). The workflow validates the package. Explicit approval for expectedSha required. Never retries an uncertain dispatch.",
        inputSchema: { expectedSha: shaSchema, confirm: z.literal(true) },
      },
      ({ expectedSha }) => run(scope, () => deployRelease(user, expectedSha)),
    );
  }
}
