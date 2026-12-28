import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { disposablePostgres } from "../../scripts/fixtures/disposable-postgres.mjs";
import { browser, host, seedAccount, signIn } from "./accounts.mjs";
import { claudeClient, clientId, oauth, resource, rpc, sdkClient } from "./oauth.mjs";

let fixture, app, owner, other, flow, tokenHash;
const openCodeClient = "https://opencode.ai/oauth/opencode/client.json";
before(async () => {
  fixture = await disposablePostgres();
  app = await fixture.startApp();
  owner = (await signIn(app, await seedAccount(fixture.pool, "owner", { weight: true, files: true }))).headers;
  other = (await signIn(app, await seedAccount(fixture.pool, "other", { files: true }))).headers;
  ({ tokenHash } = await import("../../dist/src/shared/security.js"));
  flow = oauth(app);
});
after(() => fixture?.close());

test("R3 binds OAuth consent and authorization codes to account, state, PKCE, client, resource, and redirect", async () => {
  const { query, verifier } = flow.authorization("body:read");
  assert.equal((await flow.authorize(query)).statusCode, 302);
  for (const change of [{ client_id: "unknown" }, { redirect_uri: "https://example.test/callback" }]) {
    const rejected = await flow.authorize({ ...query, ...change }, owner);
    assert.equal(rejected.statusCode, 400, rejected.body);
    assert.equal(rejected.headers.location, undefined);
  }
  assert.match((await flow.authorize({ ...query, resource: "https://example.test/mcp" }, owner)).headers.location, /invalid_request/);
  assert.match((await flow.authorize({ ...query, code_challenge_method: "plain" }, owner)).headers.location, /invalid_request/);
  assert.match((await flow.authorize({ ...query, scope: "unknown" }, owner)).headers.location, /invalid_scope/);
  assert.match((await flow.authorize(query, other)).headers.location, /access_denied/);
  const pending = await flow.consent(query, owner);
  const approval = { consent: pending, decision: "allow" };
  assert.equal((await flow.form("/oauth/authorize", approval, other)).statusCode, 400);
  assert.equal((await flow.form("/oauth/authorize", approval, { ...owner, origin: "https://example.test" })).statusCode, 403);
  assert.equal((await fixture.pool.query("SELECT id FROM core.mcp_oauth_grants")).rowCount, 0);
  const code = await flow.approve(pending, owner);
  assert.equal((await flow.form("/oauth/authorize", approval, owner)).statusCode, 400);
  const request = flow.exchange(code, verifier);
  for (const [change, error] of [
    [{ client_id: "unknown" }, "invalid_client"],
    [{ client_id: claudeClient }, "invalid_grant"],
    [{ resource: "https://example.test/mcp" }, "invalid_target"],
    [{ redirect_uri: "https://example.test/callback" }, "invalid_grant"],
    [{ code_verifier: "x".repeat(43) }, "invalid_grant"],
  ]) {
    const rejected = await flow.form("/oauth/token", { ...request, ...change });
    assert.equal(rejected.statusCode, 400, rejected.body);
    assert.equal(rejected.json().error, error);
  }
  assert.equal((await fixture.pool.query("SELECT hash FROM core.mcp_oauth_tokens")).rowCount, 0);
  const attempts = await Promise.all([flow.form("/oauth/token", request), flow.form("/oauth/token", request)]);
  assert.deepEqual(attempts.map(result => result.statusCode).sort(), [200, 400]);
  assert.equal(attempts.find(result => result.statusCode === 400).json().error, "invalid_grant");
  assert.equal((await fixture.pool.query("SELECT hash FROM core.mcp_oauth_tokens")).rowCount, 2);
});

test("OpenCode exchanges codes for its documented loopback callbacks with the exact original redirect", async () => {
  for (const redirect of [
    "http://127.0.0.1:52817/callback",
    "http://localhost:19876/callback",
    "http://127.0.0.1:49152/mcp/oauth/callback",
    "http://127.0.0.1/callback",
  ]) {
    const { query, verifier } = flow.authorization("files:read");
    const consent = await flow.authorize({ ...query, client_id: openCodeClient, redirect_uri: redirect }, owner);
    assert.equal(consent.statusCode, 200, consent.body);
    assert.match(consent.body, /Connect OpenCode to dacho\.me/);
    const pending = /name="consent" value="([^"]+)"/.exec(consent.body)?.[1];
    assert.ok(pending);
    const approved = await flow.form("/oauth/authorize", { consent: pending, decision: "allow" }, owner);
    assert.equal(approved.statusCode, 200, approved.body);
    const link = /<a href="([^"]+)" rel="noreferrer">Return to OpenCode/.exec(approved.body)?.[1];
    assert.ok(link);
    const callback = new URL(link.replaceAll("&amp;", "&"));
    assert.equal(callback.origin + callback.pathname, redirect);
    assert.equal(callback.searchParams.get("state"), query.state);
    const code = callback.searchParams.get("code");
    assert.ok(code);
    const request = { ...flow.exchange(code, verifier), client_id: openCodeClient, redirect_uri: redirect };
    if (callback.port === "52817") {
      for (const [change, error] of [
        [{ redirect_uri: "http://127.0.0.1:60123/callback" }, "invalid_grant"],
        [{ client_id: clientId }, "invalid_grant"],
        [{ code_verifier: "x".repeat(43) }, "invalid_grant"],
        [{ resource: "https://example.test/mcp" }, "invalid_target"],
      ]) {
        const rejected = await flow.form("/oauth/token", { ...request, ...change });
        assert.equal(rejected.statusCode, 400, rejected.body);
        assert.equal(rejected.json().error, error);
      }
    }
    const token = await flow.form("/oauth/token", request);
    assert.equal(token.statusCode, 200, token.body);
    assert.equal((await rpc(app, token.json().access_token, "tools/list")).statusCode, 200);
  }
});

test("Only OpenCode can use the registered loopback host and path combinations", async () => {
  const { query } = flow.authorization("files:read");
  const knownRedirect = "http://127.0.0.1:52817/callback";
  const openCode = { ...query, client_id: openCodeClient, redirect_uri: knownRedirect };
  for (const change of [
    { client_id: clientId },
    { client_id: claudeClient },
    { client_id: "https://example.test/client.json" },
    ...[
      "https://127.0.0.1:52817/callback",
      "http://127.0.0.2:52817/callback",
      "http://[::1]:52817/callback",
      "http://localhost:52817/mcp/oauth/callback",
      "http://localhost.example.test:52817/callback",
      "http://127.0.0.1:0/callback",
      "http://127.0.0.1:65536/callback",
      "http://user@127.0.0.1:52817/callback",
      "http://127.0.0.1:52817/other",
      "http://127.0.0.1:52817/path/../callback",
      "http://127.0.0.1:52817/callback?",
      "http://127.0.0.1:52817/callback#",
      "http://127.0.0.1:52817/callback\n",
    ].map(redirect_uri => ({ redirect_uri })),
  ]) {
    const rejected = await flow.authorize({ ...openCode, ...change }, owner);
    assert.equal(rejected.statusCode, 400, JSON.stringify(change));
    assert.equal(rejected.json().error, "invalid_request");
    assert.equal(rejected.headers.location, undefined);
  }
  for (const change of [
    { code_challenge_method: "plain" },
    { resource: "https://example.test/mcp" },
  ]) {
    const rejected = await flow.authorize({ ...openCode, ...change }, owner);
    assert.equal(rejected.statusCode, 302);
    const callback = new URL(rejected.headers.location);
    assert.equal(callback.origin + callback.pathname, knownRedirect);
    assert.equal(callback.searchParams.get("error"), "invalid_request");
  }
});

test("R3 rejects expired consent, codes, access and refresh tokens and supports explicit revocation and refresh rotation", async () => {
  const { pool } = fixture;
  const { query, verifier } = flow.authorization("files:read");
  const pending = await flow.consent(query, owner);
  await pool.query("UPDATE core.mcp_oauth_consents SET expires_at=now()-interval '1 second' WHERE hash=$1", [tokenHash(pending)]);
  assert.equal((await flow.form("/oauth/authorize", { consent: pending, decision: "allow" }, owner)).statusCode, 400);
  const code = await flow.approve(await flow.consent(query, owner), owner);
  await pool.query("UPDATE core.mcp_oauth_codes SET expires_at=now()-interval '1 second' WHERE hash=$1", [tokenHash(code)]);
  assert.equal((await flow.form("/oauth/token", flow.exchange(code, verifier))).json().error, "invalid_grant");

  const expired = await flow.connect(owner, "files:read");
  await pool.query("UPDATE core.mcp_oauth_tokens SET expires_at=now()-interval '1 second' WHERE hash=ANY($1)",
    [[tokenHash(expired.access_token), tokenHash(expired.refresh_token)]]);
  const refresh = token => ({ client_id: clientId, resource, grant_type: "refresh_token", refresh_token: token });
  assert.equal((await rpc(app, expired.access_token, "tools/list")).statusCode, 401);
  assert.equal((await flow.form("/oauth/token", refresh(expired.refresh_token))).json().error, "invalid_grant");

  const initial = await flow.connect(owner, "files:read");
  const input = refresh(initial.refresh_token);
  assert.equal((await flow.form("/oauth/token", { ...input, client_id: claudeClient })).json().error, "invalid_grant");
  assert.equal((await flow.form("/oauth/token", { ...input, scope: "files:read links:write" })).json().error, "invalid_grant");
  const rotated = await flow.form("/oauth/token", input);
  assert.equal(rotated.statusCode, 200, rotated.body);
  const next = rotated.json();
  assert.notEqual(next.refresh_token, initial.refresh_token);
  assert.equal((await rpc(app, next.access_token, "tools/list")).statusCode, 200);
  assert.equal((await flow.form("/oauth/token", input)).json().error, "invalid_grant");
  assert.equal((await rpc(app, initial.access_token, "tools/list")).statusCode, 401);
  assert.equal((await rpc(app, next.access_token, "tools/list")).statusCode, 401);

  const active = await flow.connect(owner, "files:read");
  const { rows: [{ grant_id: grantId }] } = await pool.query("SELECT grant_id FROM core.mcp_oauth_tokens WHERE hash=$1", [tokenHash(active.access_token)]);
  assert.equal((await flow.form("/oauth/connections/revoke", { id: grantId }, other)).statusCode, 303);
  assert.equal((await flow.form("/oauth/revoke", { client_id: claudeClient, token: active.refresh_token })).statusCode, 200);
  assert.equal((await rpc(app, active.access_token, "tools/list")).statusCode, 200);
  assert.equal((await flow.form("/oauth/revoke", { client_id: clientId, token: active.refresh_token })).statusCode, 200);
  assert.equal((await rpc(app, active.access_token, "tools/list")).statusCode, 401);
  assert.equal((await flow.form("/oauth/token", refresh(active.refresh_token))).json().error, "invalid_grant");

  const browserRevoked = await flow.connect(owner, "files:read");
  const { rows: [{ grant_id: browserGrant }] } = await pool.query(
    "SELECT grant_id FROM core.mcp_oauth_tokens WHERE hash=$1", [tokenHash(browserRevoked.access_token)]);
  const management = await app.inject({ method: "GET", url: "/oauth/connections", headers: owner });
  assert.equal(management.statusCode, 200);
  assert.match(management.body, /Connected apps/);
  assert.match(management.body, /Back to integrations/);
  assert.match(management.body, /View granted permissions \(1\)/);
  assert.match(management.body, /Files &amp; collections/);
  assert.match(management.body, /Search your files and read their names/);
  assert.ok(management.body.includes('value="' + browserGrant + '"'));
  assert.ok(!management.body.includes(browserRevoked.access_token));
  assert.ok(!management.body.includes(browserRevoked.refresh_token));
  assert.match(management.headers["content-security-policy"], /form-action 'self'/);
  const otherManagement = await app.inject({ method: "GET", url: "/oauth/connections", headers: other });
  assert.equal(otherManagement.statusCode, 200);
  assert.ok(!otherManagement.body.includes('value="' + browserGrant + '"'));
  assert.equal((await flow.form("/oauth/connections/revoke", { id: browserGrant }, owner)).statusCode, 303);
  assert.equal((await rpc(app, browserRevoked.access_token, "tools/list")).statusCode, 401);
  const revokedManagement = await app.inject({ method: "GET", url: "/oauth/connections", headers: owner });
  assert.equal(revokedManagement.statusCode, 200);
  assert.ok(!revokedManagement.body.includes('value="' + browserGrant + '"'));
});

test("R3 negotiates the real MCP SDK lifecycle and enforces host, origin, module, tool schema, and tenant scope", async t => {
  const { pool } = fixture;
  await pool.query(`
    INSERT INTO library.files (id,user_id,stored_name,original_name,mime,size,created_at,visibility)
    VALUES ('owner-file','owner','owner.txt','owner.txt','text/plain',1,now(),'private')
  `);
  const { access_token: reader } = await flow.connect(other, "files:read");
  const client = await sdkClient(app, reader);
  t.after(() => client.close());
  assert.equal(client.getServerVersion().name, "dacho-me");
  assert.deepEqual((await client.listTools()).tools.map(tool => tool.name).sort(), ["get_assistant_guide", "get_file", "search_files"]);
  assert.deepEqual((await client.callTool({ name: "search_files", arguments: {} })).structuredContent.items, []);
  assert.equal((await client.callTool({ name: "get_file", arguments: { file_id: "owner-file" } })).isError, true);
  assert.equal((await client.callTool({ name: "search_files", arguments: { query: "x".repeat(101) } })).isError, true);
  assert.equal((await client.callTool({ name: "create_short_link", arguments: { target: "https://example.test" } })).isError, true);
  assert.equal((await pool.query("SELECT id FROM library.short_links")).rowCount, 0);
  assert.equal((await rpc(app, null, "tools/list", {}, other)).statusCode, 401);
  assert.equal((await rpc(app, reader, "tools/list", {}, { host: "dacho.me" })).statusCode, 404);
  assert.equal((await rpc(app, reader, "tools/list", {}, { host, origin: "https://example.test" })).statusCode, 403);
  await pool.query("UPDATE identity.user_modules SET files=false WHERE user_id='other'");
  assert.equal((await rpc(app, reader, "tools/list")).statusCode, 403);
  await pool.query("UPDATE identity.user_modules SET files=true WHERE user_id='other'");

  const { access_token: mixed } = await flow.connect(owner, "files:read body:read");
  await pool.query("UPDATE identity.user_modules SET weight=false WHERE user_id='owner'");
  const tools = await rpc(app, mixed, "tools/list");
  assert.equal(tools.statusCode, 200, tools.body);
  assert.deepEqual(tools.json().result.tools.map(tool => tool.name).sort(), ["get_assistant_guide", "get_file", "search_files"]);
  await pool.query("UPDATE identity.user_modules SET weight=true WHERE user_id='owner'");
});
