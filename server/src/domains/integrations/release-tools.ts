import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { HttpError } from "../../shared/errors.js";
import { postgresPool } from "../../shared/postgres.js";
import type { Scope } from "./oauth.js";
import { activeReleaseAccess } from "./release-access.js";
import { readHints, security, type RunTool } from "./tool-contract.js";

const repository = "api0404/dacho-me";
const workflow = "release.yml";
const root = "/repos/" + repository;
const operation = "release-deployment";
const shaSchema = z.string().length(40).regex(/^[a-f0-9]{40}$/);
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
  name: z.string(), status: z.string(), conclusion: z.string().nullable(),
  steps: z.array(z.object({ name: z.string(), status: z.string(), conclusion: z.string().nullable() })).optional(),
});
type Run = z.infer<typeof runSchema>;
type Receipt = { state: "reserved" | "accepted" | "unknown" | "rejected"; requestedAt: string; updatedAt?: string };
const title = (sha: string) => "MCP deploy " + sha;
const link = (id: number) => "https://github.com/" + repository + "/actions/runs/" + id;

async function github(path: string, method: "GET" | "POST" = "GET", body?: unknown) {
  const token = process.env.DACHO_RELEASE_GITHUB_TOKEN?.trim();
  if (!token) throw new HttpError(503, "Release integration is not configured.");
  // All paths originate here, never from tool inputs. Do not follow redirects
  // or expose GitHub response bodies, headers, or credentials in tool errors.
  try {
    return await fetch("https://api.github.com" + root + path, {
      method, redirect: "error", signal: AbortSignal.timeout(15_000),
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
  if (!response.ok) throw new HttpError(502, "GitHub release API returned HTTP " + response.status + ".");
  try {
    return schema.parse(await response.json());
  } catch {
    throw new HttpError(502, "GitHub returned an unexpected release response.");
  }
}

async function mainSha() {
  const ref = await read("/git/ref/heads/main", z.object({ object: z.object({ sha: shaSchema }) }));
  return ref.object.sha;
}
async function workflowRuns(sha: string, event: "push" | "workflow_dispatch") {
  const query = new URLSearchParams({ branch: "main", head_sha: sha, event, per_page: "100" });
  const result = await read("/actions/workflows/" + workflow + "/runs?" + query, runsSchema);
  return result.workflow_runs.filter(run => run.head_sha === sha && run.head_branch === "main" && run.event === event)
    .sort((a, b) => b.id - a.id);
}
function formatRun(run: Run | undefined) {
  return run ? { runId: run.id, url: link(run.id), sha: run.head_sha, status: run.status, conclusion: run.conclusion,
    createdAt: run.created_at, updatedAt: run.updated_at } : null;
}
function resolveServerSha() {
  try {
    return /\/srv\/dacho-releases\/([a-f0-9]{40})-[a-z0-9_]{8}\//.exec(realpathSync(fileURLToPath(import.meta.url)))?.[1] ?? null;
  } catch { return null; }
}
// Capture the revision of this running process, not a later filesystem switch.
const runningServerSha = resolveServerSha();
async function assertAccess(user: string) {
  if (!await activeReleaseAccess(user))
    throw new HttpError(403, "Production release access is not enabled for this account.");
}
async function receipt(user: string, sha: string) {
  const { rows: [row] } = await postgresPool().query<{ result: Receipt }>(
    "SELECT result FROM core.write_receipts WHERE user_id=$1 AND operation=$2 AND request_id=$3",
    [user, operation, sha],
  );
  return row?.result ?? null;
}

export async function releaseStatus(user: string) {
  await assertAccess(user);
  const sha = await mainSha();
  const [checks, dispatches, request] = await Promise.all([
    workflowRuns(sha, "push"), workflowRuns(sha, "workflow_dispatch"), receipt(user, sha),
  ]);
  return { repository, workflow, branch: "main", mainSha: sha, runningServerSha,
    mainChecks: formatRun(checks[0]), deploymentRequest: request,
    deploymentRun: formatRun(dispatches.find(run => run.display_title === title(sha))),
    actionsUrl: "https://github.com/" + repository + "/actions/workflows/" + workflow };
}

export async function deploymentStatus(user: string, sha: string) {
  await assertAccess(user);
  shaSchema.parse(sha);
  const [request, runs] = await Promise.all([receipt(user, sha), workflowRuns(sha, "workflow_dispatch")]);
  const run = runs.find(item => item.display_title === title(sha));
  const jobs = run ? (await read("/actions/runs/" + run.id + "/jobs?per_page=100",
    z.object({ jobs: z.array(jobSchema) }))).jobs : [];
  const promotion = jobs.find(job => job.name === "deploy")?.steps?.find(step => step.name === "Migrate PostgreSQL and deploy to dacho.me");
  return { sha, request, run: formatRun(run), jobs, promotionSucceeded: promotion?.conclusion === "success",
    runningServerSha: runningServerSha, runningRequestedCommit: runningServerSha === sha,
    note: !run && request ? "Run not visible yet; never dispatch blindly again. Check Actions if the request remains unresolved." : null };
}

export async function deployRelease(user: string, sha: string) {
  await assertAccess(user);
  shaSchema.parse(sha);
  const prior = await receipt(user, sha);
  if (prior) return { sha, request: prior, duplicate: true, note: "Request already reserved; use get_deployment_status. A failed or uncertain dispatch requires manual review." };
  if (await mainSha() !== sha) throw new HttpError(409, "Main changed; get release status and approve the new commit.");
  const check = (await workflowRuns(sha, "push"))[0];
  // The release workflow waits for the exact push package or performs its own
  // full validation when no reusable package exists. Only reject a known failure.
  if (check?.status === "completed" && check.conclusion !== "success")
    throw new HttpError(409, "The exact main commit has an unsuccessful push workflow. Resolve it before deployment.");
  if (runningServerSha === sha)
    return { sha, alreadyRunning: true, duplicate: false };
  const existing = (await workflowRuns(sha, "workflow_dispatch")).find(run => run.display_title === title(sha));
  if (existing) return { sha, duplicate: true, run: formatRun(existing) };
  // External side effects cannot be rolled back with a database transaction.
  // Reserve durably BEFORE calling GitHub, even after a crash or lost response.
  // A single owner and one reservation per commit prevent concurrent duplicates.
  const reserved: Receipt = { state: "reserved", requestedAt: new Date().toISOString() };
  const inserted = await postgresPool().query(
    `INSERT INTO core.write_receipts(user_id,operation,request_id,fingerprint,result)
      SELECT id,$2,$3,$3,$4::jsonb FROM identity."user" WHERE id=$1 AND role='admin'
        AND "emailVerified" AND (NOT coalesce(banned,false) OR "banExpires" <= CURRENT_TIMESTAMP)
      ON CONFLICT (user_id,operation,request_id) DO NOTHING`,
    [user, operation, sha, JSON.stringify(reserved)],
  );
  if (!inserted.rowCount) {
    const current = await receipt(user, sha);
    if (!current) throw new HttpError(403, "Release authorization changed.");
    return { sha, request: current, duplicate: true };
  }
  let state: Receipt["state"] = "unknown";
  try {
    await assertAccess(user);
    const response = await github("/actions/workflows/" + workflow + "/dispatches", "POST",
      { ref: "main", inputs: { deploy: "true", expected_sha: sha } });
    state = response.ok ? "accepted" : response.status >= 400 && response.status < 500 && response.status !== 408 ? "rejected" : "unknown";
  } catch {
    // Network failure is ambiguous: GitHub might have accepted the dispatch.
    // The durable reservation intentionally prevents automatic retries.
  }
  const request: Receipt = { ...reserved, state, updatedAt: new Date().toISOString() };
  await postgresPool().query(
    "UPDATE core.write_receipts SET result=$4 WHERE user_id=$1 AND operation=$2 AND request_id=$3",
    [user, operation, sha, JSON.stringify(request)],
  );
  console.info(JSON.stringify({ component: "release-mcp", event: "dispatch", user, sha, state }));
  return { sha, request, duplicate: false, note: state === "accepted"
    ? "GitHub accepted the dispatch. The workflow waits for the exact checked package or validates it before promotion. Check get_deployment_status."
    : "Dispatch not confirmed. Inspect GitHub Actions before any manual retry." };
}

export function registerReleaseTools(server: McpServer, user: string, run: RunTool, has: (scope: Scope) => boolean) {
  if (has("deployment:read")) {
    const scope = "deployment:read";
    const meta = { annotations: { ...readHints, openWorldHint: true }, _meta: security(scope) };
    server.registerTool("get_release_status", {
      ...meta, description: "Read exact main commit, latest main checks, current running server SHA and MCP deployment request. Admin only.",
      inputSchema: {},
    }, () => run(scope, () => releaseStatus(user)));
    server.registerTool("get_deployment_status", {
      ...meta, description: "Check MCP release dispatch, GitHub jobs and promotion result for the specified commit.",
      inputSchema: { sha: shaSchema },
    }, ({ sha }) => run(scope, () => deploymentStatus(user, sha)));
  }
  if (has("deployment:write")) {
    const scope = "deployment:write";
    server.registerTool("deploy_release", {
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
      _meta: security(scope),
      description: "Queue deployment of the exact main commit via release.yml, including while its push checks are pending. The workflow enforces package validation before promotion. Obtain explicit user approval for expectedSha before invoking. One durable dispatch reservation per commit. Never retries an uncertain dispatch.",
      inputSchema: { expectedSha: shaSchema, confirm: z.literal(true) },
    }, ({ expectedSha }) => run(scope, () => deployRelease(user, expectedSha)));
  }
}
