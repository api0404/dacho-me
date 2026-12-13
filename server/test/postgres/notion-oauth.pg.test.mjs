import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { test } from "node:test";
import { disposablePostgres } from "../../scripts/fixtures/disposable-postgres.mjs";
import { host, seedAccount, signIn } from "./accounts.mjs";

test("Notion OAuth isolates sessions and workspaces, provisions, rotates and revokes credentials", async t => {
  const values = {
    DACHO_NOTION_ADAPTER_ENABLED: "true",
    DACHO_NOTION_COMMANDS_ENABLED: "true",
    DACHO_NOTION_OAUTH_CLIENT_ID: randomUUID(),
    DACHO_NOTION_OAUTH_CLIENT_SECRET: "synthetic-oauth-client-secret",
    DACHO_NOTION_OAUTH_REDIRECT_URI: "https://app.dacho.me/api/notion-adapter/oauth/callback",
    DACHO_NOTION_OAUTH_WEBHOOK_TOKEN: "synthetic-oauth-webhook-token",
  };
  const previous = Object.fromEntries(Object.keys(values).map(key => [key, process.env[key]]));
  Object.assign(process.env, values);
  t.after(() => {
    for (const [key, value] of Object.entries(previous))
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
  });
  const fixture = await disposablePostgres();
  t.after(() => fixture.close());
  const app = await fixture.startApp();
  const { pool } = fixture;
  const { unseal } = await import("../../dist/src/shared/credential-seal.js");
  const ownerEmail = await seedAccount(pool, "oauth-owner", { weight: true, nutrition: true });
  const owner = (await signIn(app, ownerEmail)).headers;
  const secondSession = (await signIn(app, ownerEmail)).headers;
  const other = (await signIn(app, await seedAccount(pool, "oauth-other", { weight: true }))).headers;
  const manual = (await signIn(app, await seedAccount(pool, "oauth-manual", { weight: true }))).headers;
  const account = name => ({
    workspace_id: randomUUID(), bot_id: randomUUID(), duplicated_template_id: randomUUID(),
    access_token: "synthetic-access-token-" + name,
    refresh_token: "synthetic-refresh-token-" + name,
  });
  const one = account("one"), two = account("two"), three = account("three");
  const refreshed = { ...one, access_token: "synthetic-access-token-refreshed", refresh_token: "synthetic-refresh-token-refreshed", duplicated_template_id: null };
  const upgraded = { ...three, duplicated_template_id: null };
  const manualToken = "synthetic-manual-notion-token";
  const reconnected = { ...refreshed, access_token: "synthetic-access-token-reconnected", refresh_token: "synthetic-refresh-token-reconnected" };
  const credentials = new Map([
    ["first", one], ["second", two], ["no-template", { ...two, duplicated_template_id: null }],
    ["reconnect", reconnected], ["upgrade", upgraded],
  ]);
  const allowed = new Map([[one.access_token, one.duplicated_template_id],
    [two.access_token, two.duplicated_template_id], [refreshed.access_token, one.duplicated_template_id],
    [reconnected.access_token, one.duplicated_template_id], [manualToken, three.duplicated_template_id],
    [three.access_token, three.duplicated_template_id]]);
  const pages = new Map(), databases = new Map(), sources = new Map();
  let exchanged = 0, refreshedCount = 0, revoked = null, rejectAccess = false;
  const response = (data, status = 200) => Response.json(data, { status });
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const target = new URL(url);
    assert.equal(target.host, "api.notion.com");
    const headers = new Headers(init.headers);
    const auth = headers.get("Authorization");
    const path = target.pathname.slice(3);
    const body = init.body ? JSON.parse(init.body) : undefined;
    if (path === "/oauth/token" || path === "/oauth/revoke") {
      assert.equal(auth, "Basic " + Buffer.from(values.DACHO_NOTION_OAUTH_CLIENT_ID + ":" + values.DACHO_NOTION_OAUTH_CLIENT_SECRET).toString("base64"));
      assert.equal(headers.get("Notion-Version"), "2026-03-11");
      if (path.endsWith("revoke")) { revoked = body.token; return response({}); }
      if (body.grant_type === "refresh_token") {
        assert.equal(body.refresh_token, one.refresh_token);
        refreshedCount++;
        return response(refreshed);
      }
      assert.equal(body.redirect_uri, values.DACHO_NOTION_OAUTH_REDIRECT_URI);
      exchanged++;
      assert.ok(credentials.has(body.code));
      return response(credentials.get(body.code));
    }
    const token = auth?.slice(7), parent = allowed.get(token);
    assert.ok(parent, "Unexpected Notion credential");
    if (token === one.access_token && rejectAccess) return response({ code: "unauthorized" }, 401);
    if (path === "/pages/" + parent) return response({ object: "page", id: parent });
    if (path === "/blocks/" + parent + "/children") return response({
      results: [...pages.values()].filter(page => page.parent.page_id === parent).map(page => ({
        type: "child_page", id: page.id, child_page: { title: "START HERE — LLM Instructions" },
      })), has_more: false,
    });
    if (path === "/pages" && init.method === "POST") {
      assert.equal(body.parent.page_id, parent);
      const page = { object: "page", id: randomUUID(), parent: body.parent };
      pages.set(page.id, page);
      return response(page);
    }
    if (path === "/databases" && init.method === "POST") {
      assert.equal(body.parent.page_id, parent);
      const id = randomUUID(), source = randomUUID();
      const database = { object: "database", id, parent: body.parent, data_sources: [{ id: source }] };
      databases.set(id, database);
      sources.set(source, { object: "data_source", id: source, parent: { database_id: id },
        properties: Object.fromEntries(Object.entries(body.initial_data_source.properties).map(([name, value]) => [name, { type: Object.keys(value)[0] }])) });
      return response(database);
    }
    const id = path.split("/")[2];
    if (path.startsWith("/pages/") && pages.get(id)?.parent.page_id === parent) return response(pages.get(id));
    if (path.startsWith("/databases/") && databases.get(id)?.parent.page_id === parent) return response(databases.get(id));
    if (path.startsWith("/data_sources/") && databases.get(sources.get(id)?.parent.database_id)?.parent.page_id === parent) return response(sources.get(id));
    return response({ code: "object_not_found" }, 404);
  });
  const path = "/notion-adapter";
  const post = (part, payload, headers = owner) => app.inject({ method: "POST", url: path + part, headers, payload });
  const status = async (headers = owner) => (await app.inject({ method: "GET", url: path, headers })).json();
  const start = async (headers = owner, enableCommands = true) => {
    const result = await post("/oauth/start", { consent: true, enableCommands }, headers);
    assert.equal(result.statusCode, 200, result.body);
    const url = new URL(result.json().url);
    assert.equal(url.origin, "https://api.notion.com");
    assert.equal(url.pathname, "/v1/oauth/authorize");
    assert.equal(url.searchParams.get("client_id"), values.DACHO_NOTION_OAUTH_CLIENT_ID);
    assert.equal(url.searchParams.get("redirect_uri"), values.DACHO_NOTION_OAUTH_REDIRECT_URI);
    assert.ok(!url.href.includes(values.DACHO_NOTION_OAUTH_CLIENT_SECRET));
    return url.searchParams.get("state");
  };
  const callback = async (state, code, headers = owner, extra = {}) => {
    const result = await app.inject({ method: "GET",
      url: path + "/oauth/callback?" + new URLSearchParams({ state, code, ...extra }), headers });
    assert.equal(result.statusCode, 303, result.body);
    assert.equal(result.headers["referrer-policy"], "no-referrer");
    return new URL(result.headers.location, "https://app.dacho.me").searchParams.get("notionOAuth");
  };
  const row = async user => (await pool.query("SELECT * FROM core.notion_connections WHERE user_id=$1", [user])).rows[0];
  assert.equal((await status()).oauthAvailable, true);
  assert.equal((await post("/oauth/start", { consent: false })).statusCode, 400);
  assert.equal((await post("/oauth/start", { consent: true }, { ...owner, origin: "https://invalid.example" })).statusCode, 403);
  const nonce = await start();
  assert.ok(nonce);
  const storedState = (await pool.query("SELECT state_hash FROM core.notion_oauth_attempts WHERE user_id='oauth-owner'")).rows[0].state_hash;
  assert.notEqual(storedState, nonce);
  assert.equal(await callback(nonce, "first", other), "error");
  assert.equal(await callback(nonce, "first", secondSession), "error");
  assert.equal(exchanged, 0);
  assert.equal(await callback(nonce, "first"), "success");
  assert.equal(await callback(nonce, "first"), "error");
  assert.equal(exchanged, 1);
  const first = await row("oauth-owner");
  assert.equal(first.oauth_bot_id, one.bot_id);
  assert.equal(first.oauth_workspace_id, one.workspace_id);
  assert.equal(first.parent_id, one.duplicated_template_id);
  assert.equal(first.command_enabled, true);
  assert.ok(first.command_source_id);
  assert.notEqual(first.token_sealed, one.access_token);
  assert.equal(unseal("oauth-owner", "notion-oauth-refresh", first.oauth_refresh_sealed), one.refresh_token);
  assert.doesNotMatch(JSON.stringify(await status()), /synthetic-access-token|synthetic-refresh-token|token_sealed/);

  // Cancellation and expiry never exchange a code.
  const cancelled = await start(other);
  assert.equal(await callback(cancelled, "", other, { error: "access_denied" }), "denied");
  const expired = await start(other);
  await pool.query("UPDATE core.notion_oauth_attempts SET expires_at=now()-interval '1 second' WHERE user_id='oauth-other'");
  assert.equal(await callback(expired, "second", other), "error");
  assert.equal(await callback(await start(other), "no-template", other), "template");
  assert.equal(await row("oauth-other"), undefined);
  assert.equal(await callback(await start(other), "second", other), "success");
  const second = await row("oauth-other");
  assert.equal(second.oauth_workspace_id, two.workspace_id);
  assert.notEqual(first.command_source_id, second.command_source_id);
  assert.equal((await status(other)).parentId, two.duplicated_template_id);

  // Only an explicit authentication rejection refreshes; both tokens rotate.
  rejectAccess = true;
  const guide = await post("/guide", {});
  assert.equal(guide.statusCode, 200, guide.body);
  assert.equal(refreshedCount, 1);
  const rotated = await row("oauth-owner");
  assert.equal(unseal("oauth-owner", "notion-adapter", rotated.token_sealed), refreshed.access_token);
  assert.equal(unseal("oauth-owner", "notion-oauth-refresh", rotated.oauth_refresh_sealed), refreshed.refresh_token);
  assert.equal((await row("oauth-other")).token_sealed, second.token_sealed);
  assert.equal((await post("/rotate", { token: manualToken })).statusCode, 409);
  assert.equal(await callback(await start(), "reconnect"), "success");
  assert.equal((await row("oauth-owner")).command_source_id, first.command_source_id);
  assert.equal((await row("oauth-owner")).command_permission_revision, first.command_permission_revision);

  // A legacy manual connection can upgrade without recreating its inbox.
  assert.equal((await post("/connect", { token: manualToken, parentId: three.duplicated_template_id, consent: true }, manual)).statusCode, 200);
  assert.equal((await post("/commands", { enabled: true, consent: true }, manual)).statusCode, 200);
  const before = await row("oauth-manual");
  assert.equal(await callback(await start(manual), "upgrade", manual), "success");
  const after = await row("oauth-manual");
  assert.equal(after.oauth_bot_id, three.bot_id);
  assert.equal(after.command_source_id, before.command_source_id);
  assert.equal(after.command_permission_revision, before.command_permission_revision);

  // Signature, workspace, bot, and inbox must match. Signed events are only wake hints.
  const event = { type: "page.created", workspace_id: one.workspace_id,
    accessible_by: [{ type: "bot", id: one.bot_id }], entity: { type: "page", id: randomUUID() },
    data: { parent: { type: "data_source", id: first.command_source_id } } };
  const notify = (event, secret = values.DACHO_NOTION_OAUTH_WEBHOOK_TOKEN) => {
    const payload = JSON.stringify(event);
    const signature = "sha256=" + createHmac("sha256", secret).update(payload).digest("hex");
    return app.inject({ method: "POST", url: "/webhooks/notion/oauth", headers: {
      host, "content-type": "application/json", "x-notion-signature": signature }, payload });
  };
  assert.equal((await notify(event, "wrong-token")).statusCode, 401);
  assert.equal((await notify({ ...event, workspace_id: two.workspace_id })).statusCode, 204);
  assert.equal((await notify({ ...event, accessible_by: [{ type: "bot", id: two.bot_id }] })).statusCode, 204);
  assert.equal((await row("oauth-owner")).command_webhook_pending, false);
  assert.equal((await notify(event)).statusCode, 204);
  assert.equal((await row("oauth-owner")).command_webhook_pending, true);
  assert.equal((await row("oauth-other")).command_webhook_pending, false);

  const disconnect = await app.inject({ method: "DELETE", url: path + "/connect", headers: owner });
  assert.equal(disconnect.statusCode, 200, disconnect.body);
  assert.equal(disconnect.json().connected, false);
  assert.equal(revoked, reconnected.access_token);
  assert.equal(await row("oauth-owner"), undefined);
  assert.ok(await row("oauth-other"));
});
