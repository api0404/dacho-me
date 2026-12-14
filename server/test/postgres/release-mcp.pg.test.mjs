import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { disposablePostgres } from "../../scripts/fixtures/disposable-postgres.mjs";
import { seedAccount, signIn } from "./accounts.mjs";
import { oauth, rpc } from "./oauth.mjs";

test("Production release tools require explicit owner consent, verify exact main and reserve dispatch once", async t => {
  const fixture = await disposablePostgres();
  t.after(() => fixture.close());
  const keys = ["DACHO_RELEASE_MCP_ENABLED", "DACHO_RELEASE_GITHUB_TOKEN", "DACHO_RELEASE_OWNER_ID"];
  const old = keys.map(key => process.env[key]);
  t.after(() => keys.forEach((key, i) => old[i] === undefined ? delete process.env[key] : process.env[key] = old[i]));
  const owner = "release-owner", other = "release-other";
  process.env.DACHO_RELEASE_MCP_ENABLED = "true";
  process.env.DACHO_RELEASE_GITHUB_TOKEN = "synthetic-release-token";
  process.env.DACHO_RELEASE_OWNER_ID = owner;
  const { pool } = fixture;
  const app = await fixture.startApp();
  const ownerSession = (await signIn(app, await seedAccount(pool, owner, {}, "admin"))).headers;
  const otherSession = (await signIn(app, await seedAccount(pool, other, {}, "admin"))).headers;
  const { executeNotionCommand: execute } = await import("../../dist/src/domains/notion/commands.js");
  const { defaultNotionScopes, connectionPermissions } = await import("../../dist/src/domains/notion/permissions.js");
  const { noModules } = await import("../../dist/src/domains/identity/modules.js");
  const { deployRelease } = await import("../../dist/src/domains/integrations/release-tools.js");
  assert.ok(!defaultNotionScopes.some(scope => scope.startsWith("deployment:")));
  assert.ok(!connectionPermissions({ command_source_id: "source", command_scopes: null }, noModules, true).effective.some(scope => scope.startsWith("deployment:")));
  const permissions = ["deployment:read", "deployment:write"];
  for (const id of [owner, other]) {
    const source = randomUUID();
    await pool.query("INSERT INTO core.notion_connections(user_id,token_sealed,parent_id,command_source_id,command_database_id,command_enabled,command_scopes,command_permission_source_id,command_permission_revision) VALUES($1,$2,$3,$4,$5,true,$6,$4,$7)",
      [id, "fixture-token", randomUUID(), source, randomUUID(), permissions, randomUUID()]);
  }
  const command = (action, input = {}) => ({ action, requestId: randomUUID(), input });
  const denied = await oauth(app).authorize(oauth(app).authorization(permissions.join(" ")).query, otherSession);
  assert.match(denied.headers.location ?? denied.body, /access_denied/);
  const { access_token: token } = await oauth(app).connect(ownerSession, permissions.join(" "));
  const native = await rpc(app, token, "tools/list");
  assert.deepEqual(native.json().result.tools.map(tool => tool.name).sort(), ["deploy_release", "get_deployment_status", "get_release_status"]);
  const discovery = await execute(owner, command("describe_tools"));
  assert.deepEqual(discovery.data.tools.map(tool => tool.name).sort(), ["deploy_release", "get_deployment_status", "get_release_status"]);
  await assert.rejects(execute(other, command("get_release_status")), /Unsupported/);

  let sha = "a".repeat(40), ci = "failure", sent = 0, mode = "accepted", dispatched = null;
  const run = (event, status, conclusion, id, display_title) => ({
    id, head_sha: sha, head_branch: "main", event, status, conclusion, display_title,
    created_at: "2026-01-01T10:00:00Z", updated_at: "2026-01-01T10:00:01Z",
  });
  const json = data => new Response(JSON.stringify(data), { status: 200 });
  t.mock.method(globalThis, "fetch", async (input, init) => {
    const url = new URL(input);
    assert.equal(url.origin, "https://api.github.com");
    assert.ok(url.pathname.startsWith("/repos/api0404/dacho-me/"));
    assert.equal(init.headers.Authorization, "Bearer synthetic-release-token");
    assert.equal(init.redirect, "error");
    if (url.pathname.endsWith("/git/ref/heads/main")) return json({ object: { sha } });
    if (url.pathname.endsWith("/release.yml/runs")) {
      assert.equal(url.searchParams.get("branch"), "main");
      const event = url.searchParams.get("event");
      return json({ workflow_runs: event === "push" ? [run("push", "completed", ci, 1, "Checks")] : dispatched ? [dispatched] : [] });
    }
    if (url.pathname.endsWith("/release.yml/dispatches")) {
      assert.equal(init.method, "POST");
      assert.deepEqual(JSON.parse(init.body), { ref: "main", inputs: { deploy: "true", expected_sha: sha } });
      sent++;
      if (mode === "unknown") throw Error("synthetic transport loss");
      dispatched = run("workflow_dispatch", "completed", "success", 2, "MCP deploy " + sha);
      return new Response(null, { status: 204 });
    }
    if (url.pathname.endsWith("/actions/runs/2/jobs")) return json({
      jobs: [{ name: "deploy", status: "completed", conclusion: "success",
        steps: [{ name: "Migrate PostgreSQL and deploy to dacho.me", status: "completed", conclusion: "success" }] }],
    });
    throw Error("Unexpected GitHub request");
  });
  assert.equal((await execute(owner, command("get_release_status"))).data.mainSha, sha);
  await assert.rejects(execute(owner, command("deploy_release", { expectedSha: sha, confirm: false })), /Invalid tool input/);
  await assert.rejects(deployRelease(owner, "b".repeat(40)), /Main changed/);
  await assert.rejects(deployRelease(owner, sha), /push workflow/);
  assert.equal(sent, 0);
  ci = "success";
  const request = command("deploy_release", { expectedSha: sha, confirm: true });
  const results = await Promise.all([execute(owner, request), deployRelease(owner, sha), deployRelease(owner, sha)]);
  assert.equal(sent, 1);
  assert.ok(results.some(result => (result.data ?? result).request?.state === "accepted"));
  assert.equal((await execute(owner, request)).data.duplicate, true);
  assert.equal((await execute(owner, command("get_deployment_status", { sha }))).data.promotionSucceeded, true);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM core.write_receipts WHERE operation='release-deployment'")).rows[0].n, 1);

  sha = "b".repeat(40); dispatched = null; mode = "unknown";
  const lost = await deployRelease(owner, sha);
  assert.equal(lost.request.state, "unknown");
  assert.equal((await deployRelease(owner, sha)).duplicate, true);
  assert.equal(sent, 2, "lost dispatch response must never trigger a second request");
  await pool.query('UPDATE identity."user" SET role=$2 WHERE id=$1', [owner, "user"]);
  await assert.rejects(deployRelease(owner, sha), /not enabled/);
  await assert.rejects(execute(owner, command("get_release_status")), /Unsupported/);
});
