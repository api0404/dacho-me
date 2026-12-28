import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash, randomUUID } from "node:crypto";
import { disposablePostgres } from "../../scripts/fixtures/disposable-postgres.mjs";
import { seedAccount, signIn } from "./accounts.mjs";
import { oauth, rpc } from "./oauth.mjs";

test("Production release tools require explicit owner consent, verify exact main and reserve dispatch once", async t => {
  const fixture = await disposablePostgres();
  t.after(() => fixture.close());
  const keys = ["DACHO_RELEASE_MCP_ENABLED", "DACHO_RELEASE_GITHUB_TOKEN", "DACHO_RELEASE_OWNER_ID",
    "DACHO_NOTION_ADAPTER_ENABLED", "DACHO_NOTION_COMMANDS_ENABLED"];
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
  const { commandPoll, executeNotionCommand: execute } = await import("../../dist/src/domains/notion/commands.js");
  const { seal } = await import("../../dist/src/shared/credential-seal.js");
  const { defaultNotionScopes, connectionPermissions } = await import("../../dist/src/domains/notion/permissions.js");
  const { noModules } = await import("../../dist/src/domains/identity/modules.js");
  const { deployRelease, advanceQueuedRelease } = await import("../../dist/src/domains/integrations/release-tools.js");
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
  assert.deepEqual(native.json().result.tools.map(tool => tool.name).sort(), ["deploy_release", "get_assistant_guide", "get_deployment_status", "get_release_status"]);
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
      return json({ workflow_runs: event === "push" ? ci === "missing" ? [] : [run("push", ci === "pending" ? "in_progress" : "completed", ci === "pending" ? null : ci, 1, "Checks")] : dispatched ? [dispatched] : [] });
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
  ci = "pending";
  const request = command("deploy_release", { expectedSha: sha, confirm: true });
  const results = await Promise.all([execute(owner, request), deployRelease(owner, sha), deployRelease(owner, sha)]);
  assert.equal(sent, 0, "pending CI must not occupy an Actions runner");
  assert.ok(results.some(result => (result.data ?? result).request?.state === "queued"));
  assert.equal((await advanceQueuedRelease(owner, sha)).state, "queued");
  ci = "success";
  await Promise.all([advanceQueuedRelease(owner, sha), advanceQueuedRelease(owner, sha)]);
  assert.equal(sent, 1);
  assert.equal((await advanceQueuedRelease(owner, sha)).state, "accepted");
  assert.equal((await execute(owner, request)).data.duplicate, true);
  assert.equal((await execute(owner, command("get_deployment_status", { sha }))).data.promotionSucceeded, true);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM core.write_receipts WHERE operation='release-deployment'")).rows[0].n, 1);

  sha = "b".repeat(40); dispatched = null; mode = "unknown"; ci = "missing";
  const queued = await deployRelease(owner, sha);
  assert.equal(queued.request.state, "queued");
  assert.equal(sent, 1);
  const lost = await advanceQueuedRelease(owner, sha, Date.now()+61_000);
  assert.equal(lost.state, "unknown");
  assert.equal((await deployRelease(owner, sha)).duplicate, true);
  assert.equal(sent, 2, "a missing push run may queue validation, but a lost dispatch response must never trigger a second request");

  const lostSha = sha;
  sha = "c".repeat(40); ci = "pending";
  assert.equal((await deployRelease(owner, sha)).request.state, "queued");
  const superseded = sha;
  sha = "d".repeat(40);
  assert.equal((await advanceQueuedRelease(owner, superseded)).state, "superseded");
  assert.equal((await deployRelease(owner, sha)).request.state, "queued");
  ci = "failure";
  assert.equal((await advanceQueuedRelease(owner, sha)).state, "blocked");
  assert.equal(sent, 2);
  sha = lostSha;

  await t.test("release API 502 stays local, retries back off and terminal acknowledgement does not execute again", async t => {
    process.env.DACHO_NOTION_ADAPTER_ENABLED = "true";
    process.env.DACHO_NOTION_COMMANDS_ENABLED = "true";
    const { rows: [connection] } = await pool.query(
      "UPDATE core.notion_connections SET token_sealed=$2 WHERE user_id=$1 RETURNING parent_id,command_database_id,command_source_id",
      [owner, seal(owner, "notion-adapter", "test-token")],
    );
    const { parent_id: parent, command_database_id: database, command_source_id: source } = connection;
    const pages = new Map();
    const add = (action, input) => {
      const { requestId, ...envelope } = command(action, input);
      const page = { object: "page", id: randomUUID(), parent: { data_source_id: source }, properties: {
        Arguments: { rich_text: [{ plain_text: JSON.stringify({ ...envelope, requestId }) }] },
        Submitted: { checkbox: true },
      }};
      pages.set(page.id, page);
      return page;
    };
    const result = page => JSON.parse(page.properties.Result.rich_text[0].text.content);
    const failing = add("get_release_status"), healthy = add("describe_tools");
    const deployment = add("deploy_release", { expectedSha: sha, confirm: true });
    const seedFailure = async page => {
      const args = page.properties.Arguments.rich_text[0].plain_text;
      await pool.query(`INSERT INTO core.notion_command_attempts
        (user_id,source_id,page_id,args_hash,trigger,started_at,execution_ms,status,error_code)
        VALUES($1,$2,$3,$4,'Polling',now(),0,'Transport error',502)`,
      [owner, source, page.id, createHash("sha256").update(args).digest("hex")]);
    };
    await seedFailure(deployment);
    let queries = 0, githubReads = 0, rejectAck = false;
    const remote = t.mock.method(globalThis, "fetch", async (input, init) => {
      const url = new URL(input);
      if (url.hostname === "api.github.com") {
        assert.equal(init.method, "GET");
        githubReads++;
        return new Response(null, { status: 401 });
      }
      const [group, id, operation] = url.pathname.slice(4).split("/");
      if (group === "databases") return json({ object: "database", id: database, parent: { page_id: parent }, data_sources: [{ id: source }] });
      if (group === "data_sources" && operation !== "query") return json({
        object: "data_source", id: source, parent: { database_id: database },
        properties: { Name: { type: "title" }, Arguments: { type: "rich_text" }, Submitted: { type: "checkbox" }, Result: { type: "rich_text" } },
      });
      if (operation === "query") {
        queries++;
        const { start_cursor: cursor, page_size: size } = JSON.parse(init.body);
        const rows = [...pages.values()];
        const pending = rows.slice(cursor ? rows.findIndex(page => page.id === cursor) + 1 : 0)
          .filter(page => page.properties.Submitted.checkbox);
        const selected = pending.slice(0, size);
        return json({ results: selected, has_more: pending.length > size, next_cursor: selected.at(-1)?.id });
      }
      const page = pages.get(id);
      assert.ok(page);
      if (init.method === "PATCH") {
        if (rejectAck && page === failing) return new Response(null, { status: 502 });
        Object.assign(page.properties, JSON.parse(init.body).properties);
      }
      return json(page);
    });
    const ageFailures = () => pool.query("UPDATE core.notion_command_attempts SET started_at=now()-interval '2 minutes' WHERE page_id=$1", [failing.id]);
    try {
      const first = await commandPoll(owner);
      assert.ok(first.retryAt.getTime() - Date.now() > 10_000);
      assert.equal(result(healthy).status, "success");
      assert.match(result(deployment).message, /Check deployment status/);
      assert.equal(githubReads, 1, "an older failed deployment must never be attempted again");
      const coolingRows = [];
      for (let i=0; i<9; i++) {
        const cooling = add("get_release_status");
        coolingRows.push(cooling.id);
        await seedFailure(cooling);
        await seedFailure(cooling);
      }
      const later = add("describe_tools"), before = queries;
      await commandPoll(owner);
      assert.ok(queries >= before + 2, "cooled commands cannot hide the next page of submissions");
      assert.equal(result(later).status, "success");
      assert.equal(githubReads, 1);
      for (const id of coolingRows) pages.delete(id);
      await ageFailures();
      const second = await commandPoll(owner);
      assert.ok(second.retryAt.getTime() - Date.now() > 35_000);
      assert.equal(githubReads, 2);
      await ageFailures();
      rejectAck = true;
      await commandPoll(owner);
      assert.equal(failing.properties.Submitted.checkbox, true);
      assert.equal(githubReads, 3);
      rejectAck = false;
      await commandPoll(owner);
      assert.equal(failing.properties.Submitted.checkbox, false);
      assert.equal(result(failing).status, "error");
      assert.equal(githubReads, 3, "a dead-letter acknowledgement is retried without invoking the tool again");
    } finally {
      remote.mock.restore();
    }
  });
  await pool.query('UPDATE identity."user" SET role=$2 WHERE id=$1', [owner, "user"]);
  await assert.rejects(deployRelease(owner, sha), /not enabled/);
  await assert.rejects(execute(owner, command("get_release_status")), /Unsupported/);
});
