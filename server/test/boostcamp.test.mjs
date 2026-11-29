import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";

const root = await mkdtemp(path.join(os.tmpdir(), "dacho-boostcamp-test-"));
process.env.UPLOAD_DIR = path.join(root, "uploads");
process.env.BETTER_AUTH_SECRET = "test-secret-with-at-least-thirty-two-characters";
process.env.EMAIL_TRANSPORT = "test";
const build = process.env.DACHO_TEST_BUILD_DIR || "../dist";
const { buildApp } = await import(`${build}/src/app.js`);
const { db } = await import(`${build}/src/shared/database.js`);
const { hashPassword } = await import(`${build}/src/shared/security.js`);
const storage = await import(`${build}/src/domains/boostcamp/storage.js`);
const connections = await import(`${build}/src/domains/integrations/connection-store.js`);
const app = await buildApp();
after(async () => { await app.close(); db.close(); await rm(root, { recursive: true, force: true }); });

const headers = { host: "dacho.me", origin: "https://dacho.me" };
const password = "sync-test-password-123";
async function account(id) {
  const email = `${id}@example.test`, time = Date.now();
  db.prepare("INSERT INTO user (id,name,email,emailVerified,createdAt,updatedAt,role) VALUES (?,?,?,?,?,?,?)")
    .run(id, id, email, 1, time, time, "user");
  db.prepare("INSERT INTO account (id,accountId,providerId,userId,password,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?)")
    .run(`credential-${id}`, id, "credential", id, await hashPassword(password), time, time);
  db.prepare("INSERT INTO user_modules (user_id,files,atlas,boostcamp,nutrition) VALUES (?,0,0,1,0)").run(id);
  const signedIn = await app.inject({ method: "POST", url: "/auth/sign-in/email", headers, payload: { email, password } });
  assert.equal(signedIn.statusCode, 200);
  return { ...headers, cookie: signedIn.cookies.map(item => `${item.name}=${item.value}`).join("; ") };
}

test("Boostcamp status and commands require a browser session", async () => {
  for (const [method, url] of [["GET", "/boostcamp/status"], ["POST", "/boostcamp/sync"], ["PUT", "/boostcamp/schedule"], ["DELETE", "/boostcamp/connection"]]) {
    const response = await app.inject({ method, url, headers });
    assert.equal(response.statusCode, 401);
    assert.equal(response.headers["x-robots-tag"], "noindex, nofollow");
  }
});

test("automatic intervals are per-account and cannot be set below twenty minutes", async () => {
  const first = await account("schedule-owner"), second = await account("schedule-other");
  const request = (intervalMinutes) => app.inject({ method: "PUT", url: "/boostcamp/schedule",
    headers: first, payload: { intervalMinutes } });
  assert.equal((await request(19)).statusCode, 400);
  assert.equal((await request(20.5)).statusCode, 400);
  assert.equal((await request(20)).json().intervalMinutes, 20);
  assert.equal((await request(45)).json().intervalMinutes, 45);
  assert.equal(connections.connection("schedule-owner").next_run, null);
  assert.equal((await app.inject({ url: "/boostcamp/status", headers: second })).json().intervalMinutes, 20);
  const owner = "schedule-owner";
  db.prepare("UPDATE boostcamp_connections SET notion_secret=?, boostcamp_secret=? WHERE user_id=?")
    .run(connections.seal(owner, "notion", "mock-notion"), connections.seal(owner, "boostcamp", "mock-boostcamp"), owner);
  const before = Date.now();
  const saved = (await request(90)).json();
  assert.equal(saved.intervalMinutes, 90);
  assert.ok(Date.parse(saved.nextRun) >= before + 90 * 60_000);
  assert.ok(Date.parse(saved.nextRun) <= Date.now() + 90 * 60_000);
});

test("credentials, status, and state are isolated to the signed-in account", async () => {
  const alice = await account("alice"), bob = await account("bob");
  const source = "7d272bd0-007e-4c5e-9f37-15a877413928";
  connections.ensureConnection("alice");
  const encrypted = connections.seal("alice", "notion", "private-token");
  db.prepare("UPDATE boostcamp_connections SET notion_source=?,notion_secret=? WHERE user_id=?").run(source, encrypted, "alice");
  assert.equal(connections.unseal("alice", "notion", encrypted), "private-token");
  assert.throws(() => connections.unseal("bob", "notion", encrypted));
  assert.notEqual(storage.stateDirectory("alice", source), storage.stateDirectory("bob", source));
  const own = await app.inject({ url: "/boostcamp/status", headers: alice });
  assert.equal(own.json().dataSource, source);
  assert.ok(!own.body.includes(encrypted) && !own.body.includes("private-token"));
  const other = await app.inject({ url: "/boostcamp/status?userId=alice", headers: bob });
  assert.equal(other.json().dataSource, null);
  const denied = await app.inject({ method: "DELETE", url: "/boostcamp/connection", headers: { ...alice, origin: "https://other.example" } });
  assert.equal(denied.statusCode, 403);
  const duplicate = await app.inject({ method: "PUT", url: "/boostcamp/notion", headers: bob, payload: { dataSource: source, token: "appropriate-shape-token" } });
  assert.equal(duplicate.statusCode, 409);
  const disconnected = await app.inject({ method: "DELETE", url: "/boostcamp/connection", headers: bob });
  assert.equal(disconnected.statusCode, 200);
  assert.equal(connections.connection("alice").notion_secret, encrypted);
});

test("latest workout finish time survives an empty check and stays account-scoped", async () => {
  const first = await account("latest-owner"), second = await account("latest-other");
  const owner = "latest-owner";
  const url = "/boostcamp/status";
  const saved = (finishedAt) => storage.recordSuccessfulSync(owner, null, {}, finishedAt, "scheduled");
  connections.ensureConnection(owner);
  assert.equal((await app.inject({ url, headers: first })).json().latestWorkoutFinishedAt, null);
  saved("2026-11-20T18:40:55+01:00");
  saved(null);
  saved("2026-11-19T19:00:00Z");
  const response = (await app.inject({ url, headers: first })).json();
  assert.equal(response.latestWorkoutFinishedAt, "2026-11-20T17:40:55.000Z");
  assert.notEqual(response.latestWorkoutFinishedAt, response.lastSuccess);
  assert.equal((await app.inject({ url, headers: second })).json().latestWorkoutFinishedAt, null);
});

test("recent workouts and run history are bounded, retain verified details and stay private", async () => {
  const owner = await account("activity-owner"), other = await account("activity-other");
  const userId = "activity-owner";
  const url = "/boostcamp/status";
  connections.ensureConnection(userId);
  for (let i = 1; i <= 8; i++) {
    const time = new Date(Date.UTC(2026, 10, i)).toISOString();
    storage.recordSuccessfulSync(userId, null, { attention: false }, time, "scheduled", [
      { id: String(i), title: "Workout " + i, startedAt: time, sets: i },
    ]);
  }
  storage.recordSuccessfulSync(userId, null, { attention: true }, null, "manual", [
    { id: "8", title: "Updated workout", startedAt: "2026-11-08T00:00:00.000Z", sets: 12 },
  ]);
  storage.recordFailedSync(userId, null, "Try again later.", "scheduled");
  const result = (await app.inject({ url, headers: owner })).json();
  assert.equal(result.error, "Try again later.");
  assert.deepEqual(result.recentWorkouts.map(item => item.id), ["8", "7", "6", "5", "4"]);
  assert.equal(result.recentWorkouts[0].title, "Updated workout");
  assert.equal(result.recentWorkouts[0].sets, 12);
  assert.deepEqual(result.syncHistory.map(({ outcome, trigger }) => [outcome, trigger]), [
    ["failed", "scheduled"], ["review", "manual"],
    ...Array.from({ length: 4 }, () => ["success", "scheduled"]),
  ]);
  const isolated = (await app.inject({ url: url + "?userId=" + userId, headers: other })).json();
  assert.deepEqual(isolated.recentWorkouts, []);
  assert.deepEqual(isolated.syncHistory, []);
  await app.inject({ url: "/boostcamp/connection", method: "DELETE", headers: owner });
  const cleared = (await app.inject({ url, headers: owner })).json();
  assert.deepEqual(cleared.recentWorkouts, []);
  assert.deepEqual(cleared.syncHistory, []);
});
