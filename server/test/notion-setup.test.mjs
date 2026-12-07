import { mockNotionClock } from "./notion-clock.mjs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const root = await mkdtemp(path.join(os.tmpdir(), "dacho-notion-setup-"));
process.env.UPLOAD_DIR = path.join(root, "uploads");
process.env.BETTER_AUTH_SECRET = "test-secret-with-at-least-thirty-two-characters";
const build = process.env.DACHO_TEST_BUILD_DIR || "../dist";
const { db } = await import(build + "/src/shared/database.js");
const { buildApp } = await import(build + "/src/app.js");
const { hashPassword } = await import(build + "/src/shared/security.js");
const { notionPageId } = await import(build + "/src/domains/integrations/notion-setup.js");

test("Notion setup provisions enabled modules, resumes safely, and keeps configured sources", async t => {
  await mockNotionClock(t);
  const originalFetch = global.fetch;
  const page = randomUUID();
  const compact = page.replaceAll("-", "");
  const databases = new Map();
  const sources = new Map();
  let entryFailure = true;
  let weightTimeout = true;
  global.fetch = async (input, init = {}) => {
    const url = new URL(input);
    assert.equal(url.origin, "https://api.notion.com");
    assert.equal(init.headers.Authorization, "Bearer setup-test-integration-token");
    const [, , kind, id] = url.pathname.split("/");
    const reply = (body, status = 200) => Response.json(body, { status });
    if (kind === "users") return reply({ type: "bot" });
    if (kind === "pages") return id === page ? reply({ id, object: "page" }) : reply({}, 404);
    if (kind === "blocks") return reply({
      results: [...databases.values()].map(database => ({
        id: database.id, type: "child_database", child_database: { title: database.title[0].text.content },
      })),
      has_more: false, next_cursor: null,
    });
    if (kind === "databases" && init.method === "POST") {
      const input = JSON.parse(init.body);
      const label = input.title[0].text.content;
      assert.equal(input.parent.page_id, page);
      if (label === "Food Entries" && entryFailure) {
        entryFailure = false;
        return reply({}, 400);
      }
      assert.equal([...databases.values()].filter(db => db.title[0].text.content === label).length, 0);
      const sid = randomUUID();
      const database = { ...input, id: randomUUID(), data_sources: [{ id: sid }] };
      databases.set(database.id, database);
      sources.set(sid, {
        id: sid, parent: { database_id: database.id },
        properties: Object.fromEntries(Object.entries(input.initial_data_source.properties).map(([name, spec]) => {
          const [type, value] = Object.entries(spec)[0];
          return [name, { type, [type]: value }];
        })),
      });
      if (label === "Weight" && weightTimeout) {
        weightTimeout = false;
        return reply({}, 503);
      }
      return reply(database);
    }
    if (kind === "databases") return reply(databases.get(id));
    if (kind === "data_sources") return reply(sources.get(id));
    return reply({}, 404);
  };
  const app = await buildApp();
  t.after(async () => {
    global.fetch = originalFetch;
    await app.close();
    db.close();
    await rm(root, { recursive: true, force: true });
  });

  assert.equal(notionPageId("https://app.notion.com/p/My-page-" + compact + "?pvs=4"), page);
  assert.equal(notionPageId("https://workspace.notion.site/" + page), page);
  assert.throws(() => notionPageId("https://notion.so.example.test/" + compact), /Paste a Notion page link/);
  const user = "notion-setup-tenant";
  const email = "setup@example.test";
  const password = "long and unique test password";
  const now = Date.now();
  db.prepare("INSERT INTO user (id,name,email,emailVerified,createdAt,updatedAt,role) VALUES (?,?,?,?,?,?,?)")
    .run(user, "Setup Tenant", email, 1, now, now, "user");
  db.prepare("INSERT INTO account (id,accountId,providerId,userId,password,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?)")
    .run(user, user, "credential", user, await hashPassword(password), now, now);
  db.prepare("INSERT INTO user_modules (user_id,files,atlas,boostcamp,nutrition,weight) VALUES (?,0,0,0,1,1)").run(user);
  const headers = { host: "dacho.me", origin: "https://dacho.me" };
  const signIn = await app.inject({ method: "POST", url: "/auth/sign-in/email", headers, payload: { email, password } });
  assert.equal(signIn.statusCode, 200, signIn.body);
  const cookie = signIn.cookies.map(({ name, value }) => name + "=" + value).join("; ");
  const request = (method, url, payload) => app.inject({ method, url, headers: { ...headers, cookie }, payload });
  const setup = "/account/notion/setup";
  const provision = (area, destination = page) => request("POST", setup, { area, page: destination });

  assert.equal((await app.inject({ method: "GET", url: setup, headers })).statusCode, 401);
  assert.equal((await provision("weight")).statusCode, 409);
  assert.equal((await request("PUT", "/account/notion", { token: "setup-test-integration-token" })).statusCode, 200);
  assert.deepEqual((await request("GET", setup)).json().areas.map(area => area.key), ["nutrition", "goals", "weight", "body"]);
  assert.equal((await provision("training")).statusCode, 403);
  assert.equal((await provision("weight", randomUUID())).statusCode, 409);
  assert.equal(databases.size, 0);
  assert.equal((await provision("nutrition")).statusCode, 422);
  assert.equal(databases.size, 2);
  const resumed = await provision("nutrition");
  assert.equal(resumed.statusCode, 200, resumed.body);
  assert.equal(databases.size, 4);
  assert.equal(resumed.json().areas[0].ready, true);
  assert.equal((await request("POST", "/nutrition/check", {})).statusCode, 200);
  const weight = await provision("weight");
  assert.equal(weight.statusCode, 200, weight.body);
  const body = await provision("body");
  assert.equal(body.statusCode, 200, body.body);
  assert.equal(body.json().areas.filter(area => area.key !== "goals").every(area => area.ready), true);
  assert.equal(databases.size, 6);
  const goalSetup = await provision("goals");
  assert.equal(goalSetup.statusCode, 200, goalSetup.body);
  assert.equal(goalSetup.json().areas.find(area => area.key === "goals").ready, true);
  assert.equal(databases.size, 8);
  assert.equal((await provision("goals")).statusCode, 200);
  assert.equal(databases.size, 8, "Goal table setup is idempotent");

  const again = await provision("nutrition", randomUUID());
  assert.equal(again.statusCode, 200, again.body);
  assert.equal(databases.size, 8);
});

