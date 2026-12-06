import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { access, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { before, after } from "node:test";

const root = await mkdtemp(path.join(os.tmpdir(), "dacho-mcp-test-"));
process.env.UPLOAD_DIR = path.join(root, "uploads");
process.env.BETTER_AUTH_SECRET = "mcp-test-secret-with-at-least-thirty-two-characters";
process.env.EMAIL_TRANSPORT = "test";
process.env.NODE_ENV = "production";
const buildRoot = process.env.DACHO_TEST_BUILD_DIR || "../dist";
const { buildApp } = await import(`${buildRoot}/src/app.js`);
const { db } = await import(`${buildRoot}/src/shared/database.js`);
const { hashPassword, tokenHash } = await import(`${buildRoot}/src/shared/security.js`);
const { setModules } = await import(`${buildRoot}/src/domains/identity/modules.js`);
const { ensureConnection, seal } = await import(`${buildRoot}/src/domains/integrations/connection-store.js`);
const { issuer, resource, clientId, chatgptMetadataClientId, claudeClientId } = await import(`${buildRoot}/src/domains/integrations/oauth.js`);
const redirect = "https://chatgpt.com/connector_platform_oauth_redirect";
let app, aliceCookie, bobCookie;
let sequence = 0;
const req = (url, options = {}) => app.inject({ url, ...options, headers: { host: "app.dacho.me", "x-real-ip": `198.51.${Math.floor(++sequence / 250)}.${sequence % 250}`, ...options.headers } });
const form = (url, body, headers = {}) => req(url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", ...headers }, payload: new URLSearchParams(body).toString() });
async function login(email) {
  const response = await req("/auth/sign-in/email", { method: "POST", headers: { origin: issuer, "content-type": "application/json" }, payload: { email, password: "correct horse battery" } });
  assert.equal(response.statusCode, 200, response.body);
  return response.headers["set-cookie"].find((value) => value.includes("session_token=")).split(";")[0];
}
function authorizationParams(scope = "files:read collections:read links:write") {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, query: { client_id: clientId, redirect_uri: redirect, response_type: "code", scope, resource, state: "opaque-state", code_challenge_method: "S256", code_challenge: createHash("sha256").update(verifier).digest("base64url") } };
}
function consentCallback(response) {
  assert.equal(response.statusCode, 200, response.body);
  const target = response.body.match(/<a href="([^"]+)" rel="noreferrer">Return to /)[1];
  return new URL(target.replaceAll("&amp;", "&"));
}
async function authorize(cookie = aliceCookie, scope) {
  const { verifier, query } = authorizationParams(scope);
  const response = await req(`/oauth/authorize?${new URLSearchParams(query)}`, { headers: { cookie } });
  assert.equal(response.statusCode, 200, response.body);
  const consent = response.body.match(/name="consent" value="([^"]+)"/)[1];
  const approved = await form("/oauth/authorize", { consent, decision: "allow" }, { cookie, origin: issuer });
  const location = consentCallback(approved);
  assert.equal(location.searchParams.get("state"), "opaque-state");
  assert.equal(location.searchParams.get("iss"), issuer);
  return { code: location.searchParams.get("code"), verifier, consent };
}
const exchange = ({ code, verifier }, overrides = {}) => form("/oauth/token", { grant_type: "authorization_code", client_id: clientId, code, code_verifier: verifier, redirect_uri: redirect, resource, ...overrides });
async function connect(cookie = aliceCookie, scope) {
  const result = await exchange(await authorize(cookie, scope));
  assert.equal(result.statusCode, 200, result.body);
  return result.json();
}
const rpc = (token, method, params, headers = {}) => req("/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }, payload: { jsonrpc: "2.0", id: ++sequence, method, ...(params ? { params } : {}) } });
async function call(token, name, args = {}) {
  const response = await rpc(token, "tools/call", { name, arguments: args });
  assert.equal(response.statusCode, 200, response.body);
  return response.json().result;
}
before(async () => {
  const password = await hashPassword("correct horse battery");
  for (const name of ["alice", "bob"]) {
    db.prepare("INSERT INTO user (id,name,email,emailVerified,createdAt,updatedAt) VALUES (?,?,?,1,?,?)").run(name, name, `${name}@example.com`, Date.now(), Date.now());
    db.prepare("INSERT INTO account (id,accountId,providerId,userId,password,createdAt,updatedAt) VALUES (?,?,'credential',?,?,?,?)").run(name, name, name, password, Date.now(), Date.now());
    setModules(name, { files: true, atlas: false });
  }
  const addFile = db.prepare("INSERT INTO files (id,stored_name,original_name,mime,size,created_at,expires_at,visibility,password_hash,user_id) VALUES (?,?,?,'image/png',123,?,?,?,?,?)");
  addFile.run("alice-one", "alice-one.png", "Screenshot 100%.png", Date.parse("2026-09-20T10:00:00Z"), null, "private", null, "alice");
  addFile.run("alice-two", "alice-two.png", "Screenshot two.png", Date.parse("2026-09-21T10:00:00Z"), null, "protected", "secret-password-hash", "alice");
  addFile.run("alice-old", "alice-old.png", "Expired.png", 1, 2, "public", null, "alice");
  addFile.run("bob-one", "bob-one.png", "Bob secret.png", Date.now(), null, "private", null, "bob");
  const addCollection = db.prepare("INSERT INTO bundles (id,name,created_at,visibility,user_id) VALUES (?,?,?,'private',?)");
  addCollection.run("alice-collection", "Alice screenshots", Date.now(), "alice");
  addCollection.run("bob-collection", "Bob private", Date.now(), "bob");
  db.prepare("INSERT INTO bundle_files (bundle_id,file_id,position) VALUES ('alice-collection',?,?)").run("alice-one", 0);
  db.prepare("INSERT INTO bundle_files (bundle_id,file_id,position) VALUES ('alice-collection',?,?)").run("alice-two", 1);
  // Defend even against an inconsistent pre-existing cross-owner membership.
  db.prepare("INSERT INTO bundle_files (bundle_id,file_id,position) VALUES ('alice-collection','bob-one',2)").run();
  app = await buildApp();
  aliceCookie = await login("alice@example.com");
  bobCookie = await login("bob@example.com");
});
after(async () => { await app?.close(); db.close(); await rm(root, { recursive: true, force: true }); });

test("OAuth discovery, unauthenticated challenge, and host/origin isolation", async () => {
  const meta = await req("/.well-known/oauth-protected-resource/mcp");
  assert.equal(meta.json().resource, "https://app.dacho.me/mcp");
  assert.equal(meta.headers["cache-control"], "no-store");
  const auth = (await req("/.well-known/oauth-authorization-server")).json();
  assert.equal(auth.issuer, "https://app.dacho.me");
  assert.equal(auth.client_id_metadata_document_supported, true);
  assert.deepEqual(auth.code_challenge_methods_supported, ["S256"]);
  assert.deepEqual(auth.token_endpoint_auth_methods_supported, ["none"]);
  const response = await rpc(null, "tools/list");
  assert.equal(response.statusCode, 401);
  assert.match(response.headers["www-authenticate"], /oauth-protected-resource\/mcp/);
  assert.equal((await rpc(null, "tools/list", null, { cookie: aliceCookie })).statusCode, 401);
  assert.equal((await req("/.well-known/oauth-authorization-server", { headers: { host: "f.dacho.me" } })).statusCode, 404);
  assert.equal((await rpc(null, "tools/list", null, { host: "dacho.me" })).statusCode, 404);
  assert.equal((await rpc(null, "tools/list", null, { origin: "https://evil.example" })).statusCode, 403);
});

test("consent requires login, validated redirects, account binding, and same-origin approval", async () => {
  const { query } = authorizationParams();
  const url = `/oauth/authorize?${new URLSearchParams(query)}`;
  const anonymous = await req(url);
  assert.equal(anonymous.statusCode, 302);
  assert.equal(new URL(anonymous.headers.location, issuer).searchParams.get("next"), url);
  const invalid = await req(`/oauth/authorize?${new URLSearchParams({ ...query, redirect_uri: "https://evil.example" })}`);
  assert.equal(invalid.statusCode, 400);
  assert.equal(invalid.headers.location, undefined);
  const consentPage = await req(url, { headers: { cookie: aliceCookie } });
  assert.match(consentPage.body, /Create public short links/);
  assert.match(consentPage.body, /<title>Connect<\/title>/);
  const consent = consentPage.body.match(/name="consent" value="([^"]+)"/)[1];
  assert.equal((await form("/oauth/authorize", { consent, decision: "allow" }, { cookie: aliceCookie })).statusCode, 403);
  assert.equal((await form("/oauth/authorize", { consent, decision: "allow" }, { cookie: bobCookie, origin: issuer })).statusCode, 400);
  const denied = await form("/oauth/authorize", { consent, decision: "deny" }, { cookie: aliceCookie, origin: issuer });
  assert.equal(consentCallback(denied).searchParams.get("error"), "access_denied");
  assert.equal(consentCallback(denied).searchParams.get("iss"), issuer);
  assert.equal((await form("/oauth/authorize", { consent, decision: "allow" }, { cookie: aliceCookie, origin: issuer })).statusCode, 400);
});

test("consent survives replacement of the browser session for the same account", async () => {
  const oldCookie = await login("alice@example.com");
  const { query } = authorizationParams();
  const consentPage = await req("/oauth/authorize?" + new URLSearchParams(query), { headers: { cookie: oldCookie } });
  const consent = consentPage.body.match(/name="consent" value="([^"]+)"/)[1];
  assert.equal((await req("/auth/sign-out", {
    method: "POST", headers: { origin: issuer, cookie: oldCookie, "content-type": "application/json" }, payload: {},
  })).statusCode, 200);
  const approved = await form("/oauth/authorize", { consent, decision: "allow" }, { cookie: aliceCookie, origin: issuer });
  assert.ok(consentCallback(approved).searchParams.get("code"));
  const replay = await form("/oauth/authorize", { consent, decision: "allow", retry: new URLSearchParams(query).toString() }, { cookie: aliceCookie, origin: issuer });
  assert.equal(replay.statusCode, 400);
  assert.match(replay.headers["content-type"], /^text\/html/);
  assert.match(replay.body, /href="\/oauth\/authorize\?client_id=/);
});

test("authorization codes enforce PKCE, client, resource, redirect URI, and single use", async () => {
  const grant = await authorize();
  for (const override of [{ code_verifier: "x".repeat(43) }, { redirect_uri: "https://evil.example" }, { client_id: "other" }, { resource: "https://other.example/mcp" }]) {
    assert.equal((await exchange(grant, override)).statusCode, 400);
  }
  const tokens = await exchange(grant);
  assert.equal(tokens.statusCode, 200, tokens.body);
  assert.equal(tokens.json().expires_in, 3600);
  assert.equal((await exchange(grant)).statusCode, 400);
  assert.equal(db.prepare("SELECT 1 FROM mcp_oauth_tokens WHERE hash=?").get(tokens.json().access_token), undefined);
});

test("ChatGPT can use its published OAuth identity with the stable callback", async () => {
  const { verifier, query } = authorizationParams("files:read");
  query.client_id = chatgptMetadataClientId;
  const authorizeWith = overrides => req("/oauth/authorize?" + new URLSearchParams({ ...query, ...overrides }),
    { headers: { cookie: aliceCookie } });
  assert.equal((await authorizeWith({ redirect_uri: "https://claude.ai/api/mcp/auth_callback" })).statusCode, 400);
  assert.equal((await authorizeWith({ client_id: chatgptMetadataClientId + "?other=1" })).statusCode, 400);
  const consentPage = await authorizeWith({});
  assert.equal(consentPage.statusCode, 200, consentPage.body);
  const consent = consentPage.body.match(/name="consent" value="([^"]+)"/)[1];
  const returned = consentCallback(await form("/oauth/authorize", { consent, decision: "allow" },
    { cookie: aliceCookie, origin: issuer }));
  assert.equal(returned.origin + returned.pathname, redirect);
  assert.equal(returned.searchParams.get("iss"), issuer);

  const grant = { code: returned.searchParams.get("code"), verifier };
  assert.equal((await exchange(grant)).statusCode, 400);
  const reply = await exchange(grant, { client_id: chatgptMetadataClientId });
  assert.equal(reply.statusCode, 200, reply.body);
  const { access_token, refresh_token } = reply.json();
  assert.equal((await call(access_token, "search_files")).isError, undefined);
  assert.match((await req("/oauth/connections", { headers: { cookie: aliceCookie } })).body, /<h2>ChatGPT<\/h2>/);
  const refresh = await form("/oauth/token", { grant_type: "refresh_token", client_id: chatgptMetadataClientId, refresh_token, resource });
  assert.equal(refresh.statusCode, 200, refresh.body);
  await form("/oauth/revoke", { client_id: chatgptMetadataClientId, token: refresh.json().refresh_token });
  assert.equal((await rpc(refresh.json().access_token, "tools/list")).statusCode, 401);
});

test("Claude can authorize, refresh, and revoke only its own grant", async () => {
  const { verifier, query } = authorizationParams("files:read");
  const callback = "https://claude.ai/api/mcp/auth_callback";
  const { resource: _, ...claudeQuery } = { ...query, client_id: claudeClientId, redirect_uri: callback };
  assert.equal((await req("/oauth/authorize?" + new URLSearchParams({ ...claudeQuery, redirect_uri: redirect }), { headers: { cookie: aliceCookie } })).statusCode, 400);
  const consentPage = await req("/oauth/authorize?" + new URLSearchParams(claudeQuery), { headers: { cookie: aliceCookie } });
  assert.equal(consentPage.statusCode, 200, consentPage.body);
  assert.match(consentPage.body, /Connect Claude to dacho.me/);
  const consent = consentPage.body.match(/name="consent" value="([^"]+)"/)[1];
  const approved = await form("/oauth/authorize", { consent, decision: "allow" }, { cookie: aliceCookie, origin: issuer });
  const returned = consentCallback(approved);
  assert.equal(returned.origin + returned.pathname, callback);
  assert.equal(returned.searchParams.get("iss"), issuer);
  const request = { grant_type: "authorization_code", client_id: claudeClientId, code: returned.searchParams.get("code"), code_verifier: verifier, redirect_uri: callback };
  assert.equal((await form("/oauth/token", { ...request, client_id: clientId, resource })).statusCode, 400);
  assert.equal((await form("/oauth/token", { ...request, resource: "https://dacho.me/mcp" })).statusCode, 400);
  const tokenReply = await form("/oauth/token", request);
  assert.equal(tokenReply.statusCode, 200, tokenReply.body);
  const tokens = tokenReply.json();
  assert.equal((await rpc(tokens.access_token, "tools/list")).statusCode, 200);
  assert.match((await req("/oauth/connections", { headers: { cookie: aliceCookie } })).body, /<h2>Claude<\/h2>/);
  const refresh = { grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: claudeClientId };
  assert.equal((await form("/oauth/token", { ...refresh, client_id: clientId, resource })).statusCode, 400);
  await form("/oauth/revoke", { client_id: clientId, token: tokens.access_token });
  const refreshed = await form("/oauth/token", refresh);
  assert.equal(refreshed.statusCode, 200, refreshed.body);
  await form("/oauth/revoke", { client_id: claudeClientId, token: refreshed.json().refresh_token });
  assert.equal((await rpc(refreshed.json().access_token, "tools/list")).statusCode, 401);
});

test("tokens issued for the previous host require reconnecting", async () => {
  const tokens = await connect();
  db.prepare("UPDATE mcp_oauth_grants SET client_id=NULL WHERE id=(SELECT grant_id FROM mcp_oauth_tokens WHERE hash=?)").run(tokenHash(tokens.access_token));
  assert.equal((await rpc(tokens.access_token, "tools/list")).statusCode, 401);
  assert.equal((await form("/oauth/token", { grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: clientId, resource })).statusCode, 400);
});

test("MCP initialization and discovery expose exactly the intended tools", async () => {
  const tokens = await connect();
  const initialized = await rpc(tokens.access_token, "initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test", version: "1" } });
  assert.equal(initialized.statusCode, 200, initialized.body);
  assert.equal(initialized.json().result.serverInfo.name, "dacho-me");
  const discovery = await rpc(tokens.access_token, "tools/list");
  const tools = discovery.json().result.tools;
  assert.deepEqual(tools.map((tool) => tool.name).sort(), ["create_short_link", "get_collection", "get_file", "list_collections", "search_files"]);
  assert.equal(tools.find((tool) => tool.name === "create_short_link").annotations.readOnlyHint, false);
  assert.equal(tools.find((tool) => tool.name === "search_files").annotations.readOnlyHint, true);
  const get = await req("/mcp", { headers: { authorization: `Bearer ${tokens.access_token}` } });
  assert.equal(get.statusCode, 405);
  assert.equal(discovery.headers["cache-control"], "no-store");
});

test("file and collection tools enforce ownership, expiry, bounded pagination, and metadata-only results", async () => {
  const { access_token: token } = await connect();
  const first = (await call(token, "search_files", { limit: 1 })).structuredContent;
  assert.equal(first.total, 2);
  assert.equal(first.nextOffset, 1);
  const second = (await call(token, "search_files", { limit: 1, offset: first.nextOffset })).structuredContent;
  assert.notEqual(first.items[0].id, second.items[0].id);
  assert.equal(second.nextOffset, null);
  assert.equal((await call(token, "search_files", { query: "100%" })).structuredContent.total, 1);
  assert.equal((await call(token, "search_files", { query: "' OR 1=1 --" })).structuredContent.total, 0);
  assert.equal((await call(token, "search_files", { created_after: "2026-09-21T00:00:00Z", created_before: "2026-09-22T00:00:00Z" })).structuredContent.total, 1);
  assert.equal((await call(token, "search_files", { limit: 51 })).isError, true);
  for (const file_id of ["bob-one", "alice-old", "missing"]) assert.equal((await call(token, "get_file", { file_id })).isError, true);
  const own = (await call(token, "get_file", { file_id: "alice-one" })).structuredContent.file;
  assert.equal(own.access, "owner_session_required");
  assert.equal(own.visibility, "private");
  const listed = (await call(token, "list_collections")).structuredContent;
  assert.equal(listed.total, 1);
  assert.equal(listed.items[0].fileCount, 2);
  const collection = (await call(token, "get_collection", { collection_id: "alice-collection", limit: 1 })).structuredContent;
  assert.equal(collection.files.total, 2);
  assert.equal(collection.files.nextOffset, 1);
  assert.equal((await call(token, "get_collection", { collection_id: "bob-collection" })).isError, true);
  assert.doesNotMatch(JSON.stringify({ first, second, own, listed, collection }), /password_hash|secret-password|stored_name|storage|bob-one/);
});

test("scopes prevent writes; short links reuse validation and do not expose private file contents", async () => {
  const read = await connect(aliceCookie, "files:read");
  assert.equal((await call(read.access_token, "search_files")).structuredContent.total, 2);
  const denied = await call(read.access_token, "create_short_link", { target: "https://example.com" });
  assert.equal(denied.isError, true);
  assert.deepEqual((await rpc(read.access_token, "tools/list")).json().result.tools.map(tool => tool.name).sort(),
    ["get_file", "search_files"]);
  assert.equal((await call(read.access_token, "list_collections")).isError, true);
  const write = await connect(aliceCookie, "links:write");
  const created = await call(write.access_token, "create_short_link", { target: "https://f.dacho.me/raw/alice-one.png", slug: "mcp-test-link", expiry: "1h" });
  assert.equal(created.structuredContent.link.url, "https://s.dacho.me/mcp-test-link");
  assert.equal(db.prepare("SELECT user_id FROM short_links WHERE slug='mcp-test-link'").get().user_id, "alice");
  assert.equal(db.prepare("SELECT visibility FROM files WHERE id='alice-one'").get().visibility, "private");
  assert.equal((await call(write.access_token, "create_short_link", { target: "https://example.com", slug: "mcp-test-link" })).isError, true);
  for (const target of ["javascript:alert(1)", "https://user:password@example.com", "https://s.dacho.me/loop"]) {
    assert.equal((await call(write.access_token, "create_short_link", { target })).isError, true);
  }
});

test("Boostcamp review distinguishes pending, verified unchanged, legacy, and held imports", async () => {
  const priorFetch = global.fetch;
  setModules("alice", { boostcamp: true });
  try {
    const { access_token: token } = await connect(aliceCookie, "training:read training:sync");
    const names = (await rpc(token, "tools/list")).json().result.tools;
    assert.equal(names.find(tool => tool.name === "get_boostcamp_sync").outputSchema.type, "object");
    assert.ok(names.find(tool => tool.name === "get_training_session").outputSchema);
    const start = await call(token, "start_boostcamp_sync", { requestId: randomUUID() });
    assert.equal(JSON.parse(start.content[0].text).code, "sync_not_configured");
    assert.equal((await call(token, "get_boostcamp_sync")).structuredContent.run, null);
    const runId = randomUUID();
    const now = Date.now();
    db.prepare("INSERT INTO boostcamp_runs (id,user_id,started_at) VALUES (?,?,?)").run(runId, "alice", now);
    const read = async () => (await call(token, "get_boostcamp_sync", { runId })).structuredContent;
    assert.equal((await read()).state, "interrupted");
    assert.equal((await read()).nextAction, null);
    const finish = result => db.prepare("UPDATE boostcamp_runs SET finished_at=?,result=? WHERE id=?")
      .run(now + 1000, JSON.stringify(result), runId);
    finish({ createdSessionIds: [], changedSessionIds: [], latestVerifiedSessionId: "workout:already-synced" });
    assert.deepEqual((await read()).nextAction, { type: "get_session", selection: "latest_verified",
      arguments: { ids: ["workout:already-synced"], comparePrevious: 2 } });
    const source = randomUUID();
    ensureConnection("alice");
    db.prepare("UPDATE boostcamp_connections SET notion_secret=?,notion_source=? WHERE user_id='alice'")
      .run(seal("alice", "notion", "fixture-training-token"), source);
    const logged = (id, workout, date) => ({ id, object: "page", last_edited_time: date, properties: {
      Übung: { type: "select", select: { name: "Bench Press" } },
      Trainingstag: { type: "select", select: { name: "Torso A" } },
      Datum: { type: "date", date: { start: date } },
      Wiederholungen: { type: "number", number: 8 },
      "Gewicht (kg)": { type: "number", number: 50 },
      "Boostcamp-Quelle": { type: "rich_text", rich_text: [{ plain_text: JSON.stringify({ workout_id: workout }) }] },
    } });
    global.fetch = async (url, init) => {
      assert.equal(String(url), `https://api.notion.com/v1/data_sources/${source}/query`);
      assert.equal(init.headers.Authorization, "Bearer fixture-training-token");
      return Response.json({ results: [
        logged("one", "already-synced", "2026-12-03T19:00:00Z"),
        logged("two", "older", "2026-11-29T19:00:00Z"),
      ], has_more: false, next_cursor: null });
    };
    const session = await call(token, "get_training_session", (await read()).nextAction.arguments);
    assert.ok(!session.isError, JSON.stringify(session));
    assert.equal(session.structuredContent.sessions[0].id, "workout:already-synced");
    assert.equal(session.structuredContent.sessions[0].url, "https://app.dacho.me/training?session=workout%3Aalready-synced");
    assert.equal(session.structuredContent.sessions[0].comparisons[0].id, "workout:older");
    finish({ createdSessionIds: [], changedSessionIds: [] });
    assert.equal((await read()).nextAction.selection, "latest_recorded");
    finish({ attention: true, reviewCount: 2 });
    assert.equal((await read()).nextAction.type, "review_sync_issues");
  } finally {
    global.fetch = priorFetch;
    db.prepare("DELETE FROM boostcamp_connections WHERE user_id='alice'").run();
    setModules("alice", { boostcamp: false });
  }
});

test("rotating refresh tokens reject replay and revoke the entire connection", async () => {
  const tokens = await connect();
  const refreshBody = { grant_type: "refresh_token", client_id: clientId, resource, refresh_token: tokens.refresh_token };
  const refreshed = await form("/oauth/token", refreshBody);
  assert.equal(refreshed.statusCode, 200, refreshed.body);
  assert.notEqual(refreshed.json().refresh_token, tokens.refresh_token);
  assert.equal((await rpc(refreshed.json().access_token, "tools/list")).statusCode, 200);
  assert.equal((await form("/oauth/token", refreshBody)).statusCode, 400);
  assert.equal((await rpc(refreshed.json().access_token, "tools/list")).statusCode, 401);
  assert.equal((await rpc(tokens.access_token, "tools/list")).statusCode, 401);
});

test("expiration, module removal, and revocation invalidate access immediately", async () => {
  const expired = await connect();
  db.prepare("UPDATE mcp_oauth_tokens SET expires_at=1 WHERE hash=?").run(tokenHash(expired.access_token));
  assert.equal((await rpc(expired.access_token, "tools/list")).statusCode, 401);
  const tokens = await connect();
  setModules("alice", { files: false, atlas: false });
  assert.equal((await rpc(tokens.access_token, "tools/list")).statusCode, 403);
  setModules("alice", { files: true, atlas: false });
  const grantId = db.prepare("SELECT grant_id FROM mcp_oauth_tokens WHERE hash=?").get(tokenHash(tokens.access_token)).grant_id;
  assert.equal((await form("/oauth/connections/revoke", { id: grantId }, { cookie: aliceCookie })).statusCode, 403);
  await form("/oauth/connections/revoke", { id: grantId }, { cookie: bobCookie, origin: issuer });
  assert.equal((await rpc(tokens.access_token, "tools/list")).statusCode, 200);
  const connections = await req("/oauth/connections", { headers: { cookie: aliceCookie } });
  assert.match(connections.body, /Revoke connection/);
  assert.doesNotMatch(connections.body, new RegExp(tokens.access_token));
  await form("/oauth/connections/revoke", { id: grantId }, { cookie: aliceCookie, origin: issuer });
  assert.equal((await rpc(tokens.access_token, "tools/list")).statusCode, 401);
  assert.equal((await form("/oauth/token", { grant_type: "refresh_token", client_id: clientId, resource, refresh_token: tokens.refresh_token })).statusCode, 400);
  const other = await connect();
  assert.equal((await form("/oauth/revoke", { client_id: clientId, token: other.refresh_token })).statusCode, 200);
  assert.equal((await rpc(other.access_token, "tools/list")).statusCode, 401);
});

test("official MCP client completes initialization, notification, discovery, and tool invocation", async () => {
  const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
  const { StreamableHTTPClientTransport } = await import("@modelcontextprotocol/sdk/client/streamableHttp.js");
  const tokens = await connect();
  const transport = new StreamableHTTPClientTransport(new URL(resource), {
    requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } },
    fetch: async (input, init) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      const body = await request.text();
      const response = await req(url.pathname + url.search, {
        method: request.method, headers: Object.fromEntries(request.headers), ...(body ? { payload: body } : {}),
      });
      return new Response(response.rawPayload, { status: response.statusCode, headers: response.headers });
    },
  });
  const client = new Client({ name: "dacho-integration-test", version: "1" });
  try {
    await client.connect(transport);
    assert.equal((await client.listTools()).tools.length, 5);
    const result = await client.callTool({ name: "search_files", arguments: { query: "Screenshot" } });
    assert.equal(result.structuredContent.total, 2);
  } finally { await client.close(); }
});

test("expired codes and consent requests fail; body limits and rate limits apply", async () => {
  const expired = await authorize();
  db.prepare("UPDATE mcp_oauth_codes SET expires_at=1 WHERE hash=?").run(tokenHash(expired.code));
  assert.equal((await exchange(expired)).statusCode, 400);
  const { query } = authorizationParams();
  const response = await req(`/oauth/authorize?${new URLSearchParams(query)}`, { headers: { cookie: aliceCookie } });
  const consent = response.body.match(/name="consent" value="([^"]+)"/)[1];
  db.prepare("UPDATE mcp_oauth_consents SET expires_at=1 WHERE hash=?").run(tokenHash(consent));
  assert.equal((await form("/oauth/authorize", { consent, decision: "allow" }, { cookie: aliceCookie, origin: issuer })).statusCode, 400);
  const tokens = await connect();
  const oversized = await rpc(tokens.access_token, "tools/call", { name: "search_files", arguments: { query: "x".repeat(70_000) } });
  assert.equal(oversized.statusCode, 413);
  for (let count = 0; count < 120; count++) {
    assert.equal((await req("/.well-known/oauth-authorization-server", { headers: { "x-real-ip": "203.0.113.200" } })).statusCode, 200);
  }
  assert.equal((await req("/.well-known/oauth-authorization-server", { headers: { "x-real-ip": "203.0.113.200" } })).statusCode, 429);
});


test("explicit Library scopes isolate file content, batch collection changes and confirmed sharing", async () => {
  const { access_token: token } = await connect(aliceCookie, "files:content collections:write sharing:write links:read links:write");
  const { access_token: observer } = await connect(aliceCookie, "files:read");
  const tools = (await rpc(token, "tools/list")).json().result.tools.map(tool => tool.name);
  assert.ok(tools.includes("read_file_content"));
  assert.ok(!tools.includes("get_nutrient_coverage"));
  assert.ok(!tools.includes("update_training_program"));
  const text = "αβγ private content";
  await writeFile(path.join(root, "uploads", "alice-text.txt"), text);
  db.prepare("INSERT INTO files (id,stored_name,original_name,mime,size,created_at,visibility,user_id) VALUES (?,?,?,?,?,?,'private','alice')")
    .run("alice-text", "alice-text.txt", "Example.txt", "text/plain", Buffer.byteLength(text), Date.now());
  assert.equal((await call(observer, "read_file_content", { fileId: "alice-text" })).isError, true);
  assert.equal((await call(token, "read_file_content", { fileId: "bob-one" })).isError, true);
  const first = (await call(token, "read_file_content", { fileId: "alice-text", limit: 3 })).structuredContent;
  assert.equal(first.text, "αβγ");
  assert.equal(first.nextOffset, 3);
  assert.equal((await call(token, "read_file_content", { fileId: "alice-text", offset: first.nextOffset })).structuredContent.text, " private content");

  const args = { requestId: randomUUID(), name: "Batch", addFileIds: ["alice-text", "alice-one"] };
  const creation = (await call(token, "save_collection", args)).structuredContent;
  assert.equal(creation.collection.fileCount, 2);
  assert.deepEqual((await call(token, "save_collection", args)).structuredContent, creation);
  assert.equal((await call(token, "save_collection", { ...args, name: "Other" })).isError, true);
  const id = creation.collection.id;
  const target = { type: "collection", id, visibility: "public" };
  const preview = (await call(token, "update_sharing", { target })).structuredContent;
  assert.equal(preview.current.visibility, "private");
  assert.equal(preview.affectedFiles.length, 2);
  const update = await call(token, "save_collection", { requestId: randomUUID(), collectionId: id, removeFileIds: ["alice-one"] });
  assert.equal(update.structuredContent.collection.fileCount, 1);
  assert.equal((await call(token, "update_sharing", { target, confirmation: preview.confirmation, requestId: randomUUID() })).isError, true);
  const newPreview = (await call(token, "update_sharing", { target })).structuredContent;
  const confirmed = { target, confirmation: newPreview.confirmation, requestId: randomUUID() };
  const published = (await call(token, "update_sharing", confirmed)).structuredContent;
  assert.equal(published.current.visibility, "public");
  assert.deepEqual((await call(token, "update_sharing", confirmed)).structuredContent, published);

  const linkArgs = { requestId: randomUUID(), target: "https://example.com/library", name: "Batch link" };
  const link = (await call(token, "create_short_link", linkArgs)).structuredContent.link;
  assert.equal((await call(token, "create_short_link", linkArgs)).structuredContent.link.id, link.id);
  const disable = { type: "short_link", id: link.id, disable: true };
  const linkPreview = (await call(token, "update_sharing", { target: disable })).structuredContent;
  const disabled = (await call(token, "update_sharing", { target: disable, confirmation: linkPreview.confirmation, requestId: randomUUID() })).structuredContent;
  assert.equal(disabled.disabled, true);
  assert.equal((await call(token, "list_short_links", { query: "Batch link", status: "expired" })).structuredContent.items[0].id, link.id);
});

test("PDF content reports page and text continuation", async t => {
  const bundled = await access(new URL(`${buildRoot}/poppler/bin/pdfinfo`, import.meta.url)).then(() => true, () => false);
  if (!bundled && ["pdftotext", "pdfinfo"].some(command => spawnSync(command, ["-v"]).status !== 0)) {
    t.skip("Poppler is unavailable");
    return;
  }
  const { access_token: token } = await connect(aliceCookie, "files:content");
  const stream = "BT /F1 14 Tf 50 80 Td (Document content) Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 150] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = pdf.length;
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = pdf.length;
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.map(offset => String(offset).padStart(10, "0") + " 00000 n \n").join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  await writeFile(path.join(root, "uploads", "alice-document.pdf"), pdf);
  db.prepare("INSERT INTO files (id,stored_name,original_name,mime,size,created_at,visibility,user_id) VALUES (?,?,?,?,?,?,'private','alice')")
    .run("alice-document", "alice-document.pdf", "Document.pdf", "application/pdf", pdf.length, Date.now());
  const file = (await call(token, "read_file_content", { fileId: "alice-document", limit: 8, pageCount: 1 })).structuredContent;
  assert.equal(file.text, "Document");
  assert.equal(file.nextOffset, 8);
  assert.equal(file.nextFirstPage, null);
  assert.equal(file.totalPages, 1);
  assert.equal((await call(token, "read_file_content", { fileId: "alice-document", firstPage: 2 })).isError, true);
});

test("fitness media MCP requires Library and tracker scopes and separates metadata reads from writes", async () => {
  setModules("alice", { weight: true, boostcamp: true });
  setModules("bob", { weight: true });
  db.prepare("UPDATE files SET final_hash='fixture' WHERE id='alice-one'").run();
  try {
    const { access_token: library } = await connect(aliceCookie, "files:read");
    const { access_token: read } = await connect(aliceCookie, "files:read body:read training:read");
    const { access_token: write } = await connect(aliceCookie, "files:read body:read body:media-write");
    const { access_token: other } = await connect(bobCookie, "files:read body:read body:media-write");
    const toolNames = async token => (await rpc(token, "tools/list")).json().result.tools.map(tool => tool.name);
    assert.ok(!(await toolNames(library)).includes("list_body_media"));
    assert.ok((await toolNames(read)).includes("list_training_media_targets"));
    assert.ok(!(await toolNames(read)).includes("attach_body_media"));
    const input = { fileId: "alice-one", category: "photo", day: "2026-02-01", notes: "MCP note", requestId: randomUUID() };
    assert.equal((await call(other, "attach_body_media", input)).isError, true);
    const own = (await call(write, "attach_body_media", input)).structuredContent;
    assert.ok(own?.id);
    assert.deepEqual((await call(write, "attach_body_media", input)).structuredContent, own);
    assert.equal((await call(write, "update_body_media", { id: own.id, notes: "MCP edit" })).structuredContent.id, own.id);
    assert.equal((await call(other, "update_body_media", { id: own.id, notes: "Bad edit" })).isError, true);
    const { items } = (await call(read, "list_body_media", { id: own.id })).structuredContent;
    assert.equal(items[0].notes, "MCP edit");
    assert.equal(items[0].fileId, input.fileId);
    assert.equal(items[0].mediaUrl, undefined);
    assert.equal(items[0].downloadUrl, undefined);
    assert.deepEqual((await call(other, "list_body_media", { id: own.id })).structuredContent.items, []);
    setModules("alice", { files: false });
    assert.ok(!(await toolNames(read)).includes("list_body_media"));
  } finally {
    setModules("alice", { files: true, weight: false, boostcamp: false });
    setModules("bob", { weight: false });
  }
});
