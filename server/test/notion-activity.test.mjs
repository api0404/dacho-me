import { mockNotionClock } from "./notion-clock.mjs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const root = await mkdtemp(path.join(os.tmpdir(), "dacho-notion-activity-"));
process.env.UPLOAD_DIR = path.join(root, "uploads");
process.env.BETTER_AUTH_SECRET = "test-secret-with-at-least-thirty-two-characters";
const build = process.env.DACHO_TEST_BUILD_DIR || "../dist";
const { db } = await import(build + "/src/shared/database.js");
const { buildApp } = await import(build + "/src/app.js");
const { hashPassword } = await import(build + "/src/shared/security.js");
const { ensureConnection, seal } = await import(build + "/src/domains/integrations/connection-store.js");

test("AI Activity is opt-in, scoped to the tenant, and returns first reported reads", async t => {
  await mockNotionClock(t);
  const account = "activity-owner", second = "activity-other", password = "fixture password for activity";
  const page = randomUUID(), primary = randomUUID(), parent = randomUUID(), log = randomUUID(), database = randomUUID();
  const priorFetch = global.fetch;
  let rootDatabase = true;
  let created = 0;
  let rows = [];
  global.fetch = async (input, init) => {
    const url = new URL(input);
    const [, , kind, id, action] = url.pathname.split("/");
    assert.equal(url.origin, "https://api.notion.com");
    assert.equal(init.headers.Authorization, "Bearer test-notion-activity-owner");
    if (kind === "data_sources" && id === primary)
      return Response.json({ id, parent: { database_id: parent }, properties: {} });
    if (kind === "databases" && id === parent)
      return Response.json({ parent: rootDatabase ? { type: "workspace" } : { type: "page_id", page_id: page } });
    if (kind === "pages" && id === page) return Response.json({ id, object: "page" });
    if (kind === "blocks" && id === page) return Response.json({ results: [], has_more: false });
    if (kind === "databases" && init.method === "POST") {
      const schema = JSON.parse(init.body);
      assert.equal(schema.parent.page_id, page);
      assert.equal(schema.title[0].text.content, "AI Activity");
      assert.deepEqual(Object.keys(schema.initial_data_source.properties), ["Assistant", "Tracker", "First reported"]);
      assert.deepEqual(schema.initial_data_source.properties["First reported"], { created_time: {} });
      created++;
      return Response.json({ id: database, data_sources: [{ id: log }] });
    }
    if (kind === "data_sources" && id === log && action === "query") {
      const query = JSON.parse(init.body);
      assert.deepEqual(query.sorts, [{ timestamp: "created_time", direction: "ascending" }]);
      assert.equal(query.filter, undefined);
      return Response.json({ results: rows });
    }
    if (kind === "data_sources" && id === log) return Response.json({
      id: log, parent: { database_id: database }, properties: {
        Assistant: { type: "title" }, Tracker: { type: "select" }, "First reported": { type: "created_time" },
      },
    });
    assert.fail("Unexpected Notion request " + url.pathname);
  };
  const app = await buildApp();
  t.after(async () => { global.fetch = priorFetch; await app.close(); db.close(); await rm(root, { recursive: true, force: true }); });
  const headers = { host: "dacho.me", origin: "https://dacho.me" };
  const request = (method, url, cookie, payload) => app.inject({
    method, url, headers: { ...headers, ...(cookie && { cookie }) }, payload,
  });
  const hash = await hashPassword(password);
  async function session(id) {
    const email = id + "@example.test", now = Date.now();
    db.prepare("INSERT INTO user (id,name,email,emailVerified,createdAt,updatedAt,role) VALUES (?,?,?,?,?,?,?)")
      .run(id, id, email, 1, now, now, "user");
    db.prepare("INSERT INTO account (id,accountId,providerId,userId,password,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?)")
      .run(id, id, "credential", id, hash, now, now);
    db.prepare("INSERT INTO user_modules (user_id,files,atlas,boostcamp,nutrition,weight) VALUES (?,0,0,0,0,1)").run(id);
    const response = await request("POST", "/auth/sign-in/email", null, { email, password });
    assert.equal(response.statusCode, 200, response.body);
    return response.cookies.map(cookie => cookie.name + "=" + cookie.value).join("; ");
  }
  const owner = await session(account), other = await session(second);
  ensureConnection(account);
  db.prepare("UPDATE boostcamp_connections SET notion_secret=? WHERE user_id=?")
    .run(seal(account, "notion", "test-notion-activity-owner"), account);
  db.prepare("INSERT INTO weight_settings (user_id,source) VALUES (?,?)").run(account, primary);
  const url = "/account/notion/ai-activity";
  const get = cookie => request("GET", url, cookie);
  const enable = (cookie, payload = { tracker: "weight" }) => request("POST", url, cookie, payload);

  assert.equal((await get(null)).statusCode, 401);
  assert.equal((await enable(owner, { tracker: "training" })).statusCode, 403);
  assert.deepEqual((await get(owner)).json(), { sources: { weight: primary, body: null }, activity: null });
  assert.equal(created, 0);
  assert.equal((await enable(owner)).statusCode, 422);
  assert.equal(created, 0);
  assert.equal((await enable(other)).statusCode, 409);

  const saved = await enable(owner, { tracker: "weight", page: "https://app.notion.com/p/" + page.replaceAll("-", "") });
  assert.equal(saved.statusCode, 200, saved.body);
  assert.equal(saved.json().activity.sourceId, log);
  assert.equal(saved.json().activity.url, "https://app.notion.com/p/" + database.replaceAll("-", ""));
  assert.equal(created, 1);
  assert.equal((await enable(owner)).statusCode, 200);
  assert.equal(created, 1);
  assert.deepEqual((await get(other)).json(), { sources: {}, activity: null });

  const row = (assistant, tracker, at) => ({
    object: "page", created_time: at,
    properties: { Assistant: { title: [{ plain_text: assistant }] }, Tracker: { select: { name: tracker } } },
  });
  rows = [
    row("ChatGPT", "Weight", "2026-11-26T15:00:00Z"),
    row("CHATGPT", "Weight", "2026-11-26T15:04:00Z"),
    row("Claude", "Body Measurements", "2026-11-26T15:06:00Z"),
  ];
  assert.deepEqual((await get(owner)).json().activity.entries, [
    { assistant: "ChatGPT", tracker: "Weight", firstReported: "2026-11-26T15:00:00Z" },
    { assistant: "Claude", tracker: "Body Measurements", firstReported: "2026-11-26T15:06:00Z" },
  ]);
  rootDatabase = false;
  db.prepare("DELETE FROM notion_ai_activity WHERE user_id=?").run(account);
  const automatic = await enable(owner);
  assert.equal(automatic.statusCode, 200, automatic.body);
  assert.equal(created, 2);
});

