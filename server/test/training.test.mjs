import { mockNotionClock } from "./notion-clock.mjs";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
const root = await mkdtemp(path.join(os.tmpdir(), "dacho-training-"));
process.env.UPLOAD_DIR = path.join(root, "uploads");
process.env.BETTER_AUTH_SECRET = "test-secret-with-at-least-thirty-two-characters";
process.env.EMAIL_TRANSPORT = "test";
const build = process.env.DACHO_TEST_BUILD_DIR || "../dist";
const { programFrom, sessionsFrom } = await import(build + "/src/domains/training/model.js");
const { buildApp } = await import(build + "/src/app.js");
const { db } = await import(build + "/src/shared/database.js");
const { hashPassword } = await import(build + "/src/shared/security.js");
const { setModules } = await import(build + "/src/domains/identity/modules.js");
const { ensureConnection, seal } = await import(build + "/src/domains/integrations/connection-store.js");
const { legacySource } = await import(build + "/src/domains/boostcamp/storage.js");

const planSource = "421c198e-f614-8155-982a-000b12e74f50";
const text = value => ({ type: "rich_text", rich_text: [{ plain_text: value }] });
const choice = value => ({ type: "select", select: value ? { name: value } : null });
const number = value => ({ type: "number", number: value });
const check = checkbox => ({ type: "checkbox", checkbox });
const date = start => ({ type: "date", date: { start } });
const page = (id, properties, edited = "2026-11-23T22:00:00Z") => ({
  id, object: "page", properties, last_edited_time: edited,
});
const squat = "High-Bar Squat (Barbell)", curl = "Incline Curl (Dumbbell)", lunge = "Reverse Lunge (Dumbbell)";
const plan = (id, exercise, day = "Limbs B", order = 1, active = true) => page(id, {
  "Übung": text(exercise), "Boostcamp-Name": text(exercise), Aktiv: check(active),
  Trainingstag: choice(day), Wochentag: choice(day === "Limbs A" ? "Montag" : "Freitag"), Reihenfolge: number(order),
  Sätze: number(3), "Wdh min": number(8), "Wdh max": number(10),
  "RIR min": number(2), "RIR max": number(3), Planversion: text("2026-11-23"),
});
const slots = [plan("lunge", lunge, "Limbs B", 2), plan("squat", squat), plan("curl", curl, "Limbs B", 3),
  plan("other", squat, "Limbs A"), plan("unused", "Inactive", "Limbs A", 2, false)];
const logged = (id, exercise, opts = {}) => page(id, {
  "Übung": choice(exercise), Datum: date(opts.date ?? "2026-11-23T19:05:00Z"), Trainingstag: choice(opts.day),
  "Gewicht (kg)": number(opts.load ?? 90), Wiederholungen: number(opts.reps ?? 9), RIR: number(null), Satznummer: number(1),
  "Boostcamp-ID": text(opts.stableId ?? id), "Boostcamp-Quelle": text(JSON.stringify({
    workout_id: opts.workout ?? "dAUzb8DKXZNSZmJ0", exercise_id: opts.exerciseId ?? exercise,
    set_id: "duplicate-upstream-set-id", title: "Week 3 · Day 4",
    ...(opts.metadata ?? {}),
  })),
}, opts.edited);
const log = [logged("s1", squat), logged("l1", lunge, { load: 15 }), logged("c1", curl, { load: 12 })];

test("reconstructs Boostcamp sessions, preserves missing RIR and keeps comparable equipment separate", () => {
  const program = programFrom(slots);
  assert.deepEqual(program.days.map(day => day.name), ["Limbs A", "Limbs B"]);
  assert.equal(program.sets, 12);
  assert.deepEqual(program.days[1].slots.map(slot => slot.name), [squat, lunge, curl]);
  const result = sessionsFrom([
    ...log, logged("old-edit", squat, { stableId: "s1", load: 50, edited: "2026-11-22T18:00:01Z" }),
    logged("older", squat, { date: "2026-11-20T18:00:00Z", workout: "earlier", day: "Limbs B" }),
    logged("other", squat, { workout: "another", exerciseId: "other-equipment" }),
    logged("same-day-only", squat, { date: "2026-11-23", metadata: { workout_id: "" } }),
    logged("same-day-only-2", squat, { date: "2026-11-23", metadata: { workout_id: "" } }),
  ], program);
  assert.equal(result.sessions.length, 5);
  const latest = result.sessions.find(session => session.id === "workout:dAUzb8DKXZNSZmJ0");
  assert.equal(latest.split, "Limbs B");
  assert.equal(latest.inferred, true);
  assert.equal(latest.count, 3);
  assert.equal(latest.exercises[0].sets[0].load, 90);
  assert.equal(latest.exercises[0].sets[0].pageId, "s1");
  assert.equal(latest.exercises[0].sets[0].rir, null);
  assert.equal(latest.exercises.find(exercise => exercise.name === lunge).sets[0].load, 15);
  assert.equal(latest.exercises.find(exercise => exercise.name === lunge).mode, "dumbbell");
  assert.equal(latest.exercises[0].target.sets, 3);
  assert.equal(result.sessions.find(session => session.id === "workout:earlier").exercises[0].target, null);
  assert.equal(result.sessions.find(session => session.id === "workout:another").split, null);
  assert.notEqual(result.sessions.find(session => session.id === "workout:another").exercises[0].series, latest.exercises[0].series);
  assert.equal(result.omitted, 1);
});

test("prefers recorded exercise positions and uses plan order for incomplete history", () => {
  const program = programFrom(slots);
  const withPosition = (id, exercise, position) => logged(id, exercise, {
    day: "Limbs B", metadata: { exercise_order: position },
  });
  const [recorded] = sessionsFrom([
    withPosition("s", squat, 2), withPosition("c", curl, 3), withPosition("l", lunge, 1),
  ], program).sessions;
  assert.deepEqual(recorded.exercises.map(exercise => exercise.name), [lunge, squat, curl]);
  assert.equal(recorded.orderSource, "boostcamp");
  const [partial] = sessionsFrom([
    withPosition("l", lunge, 1), withPosition("c", curl, 3), withPosition("s", squat, undefined),
  ], program).sessions;
  assert.deepEqual(partial.exercises.map(exercise => exercise.name), [squat, lunge, curl]);
  assert.equal(partial.orderSource, "program");
});

test("workout duration is counted once per session and conflicts remain unknown", () => {
  const program = programFrom(slots);
  const session = (rows) => sessionsFrom(rows, program).sessions[0];
  const timed = (id, seconds, extra = {}) => logged(id, squat, {
    metadata: { duration_seconds: seconds, ...extra },
  });
  assert.equal(session([timed("a", 5633), timed("b", 5633)]).durationSeconds, 5633);
  assert.equal(session([timed("a", 5633), logged("b", squat)]).durationSeconds, 5633);
  assert.equal(session([timed("a", 5633), timed("b", 5000)]).durationSeconds, null);
  for (const value of [undefined, null, 0, -1, true, "5633", 1.5])
    assert.equal(session([timed("a", value)]).durationSeconds, null);
  // A historical edit can make the finish timestamp days later; never derive duration.
  assert.equal(session([logged("a", squat, {
    metadata: { completed_at: "2026-11-29T19:00:00Z" },
  })]).durationSeconds, null);
});
test("analytics uses scoped credentials, validates plan settings, paginates and serves partial data", async t => {
  await mockNotionClock(t);
  const app = await buildApp();
  const prior = global.fetch;
  t.after(async () => { global.fetch = prior; await app.close(); db.close(); await rm(root, { recursive: true, force: true }); });
  const request = (method, url, cookie, payload) => app.inject({
    method, url, payload, headers: { host: "dacho.me", origin: "https://dacho.me", ...(cookie && { cookie }) },
  });
  const password = "long test password";
  async function account(id, granted) {
    const email = id + "@example.test", now = Date.now();
    db.prepare("INSERT INTO user (id,name,email,emailVerified,createdAt,updatedAt,role) VALUES (?,?,?,?,?,?,?)")
      .run(id, id, email, 1, now, now, "user");
    db.prepare("INSERT INTO account (id,accountId,providerId,userId,password,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?)")
      .run(id, id, "credential", id, await hashPassword(password), now, now);
    setModules(id, { boostcamp: granted });
    ensureConnection(id);
    db.prepare("UPDATE boostcamp_connections SET notion_secret=? WHERE user_id=?").run(seal(id, "notion", "training-test-" + id), id);
    const result = await request("POST", "/auth/sign-in/email", null, { email, password });
    assert.equal(result.statusCode, 200, result.body);
    return result.cookies.map(item => item.name + "=" + item.value).join("; ");
  }
  const owner = await account("owner", true);
  const other = await account("other", true);
  const denied = await account("denied", false);
  db.prepare("UPDATE boostcamp_connections SET notion_source=? WHERE user_id='owner'").run(legacySource);
  let queries = 0;
  global.fetch = async (url, init) => {
    const [, , , source, endpoint] = new URL(url).pathname.split("/");
    if (init.headers.Authorization === "Bearer training-test-owner") {
      if (source === planSource) return Response.json({}, { status: 404 });
      assert.equal(source, legacySource);
      assert.equal(endpoint, "query");
      const offset = Number(JSON.parse(init.body).start_cursor || 0);
      queries++;
      return Response.json({ results: log.slice(offset, offset + 2), has_more: offset === 0, next_cursor: offset === 0 ? "2" : null });
    }
    assert.equal(init.headers.Authorization, "Bearer training-test-other");
    assert.equal(source, planSource);
    if (!endpoint) return Response.json({ properties: slots[0].properties });
    assert.equal(JSON.parse(init.body).filter.checkbox.equals, true);
    return Response.json({ results: slots, has_more: false, next_cursor: null });
  };
  assert.equal((await request("GET", "/training/analytics")).statusCode, 401);
  assert.equal((await request("GET", "/training/analytics", denied)).statusCode, 403);
  const ownerResult = await request("GET", "/training/analytics", owner);
  assert.equal(ownerResult.headers["x-robots-tag"], "noindex, nofollow");
  assert.equal(ownerResult.json().sessions[0].count, 3);
  assert.match(ownerResult.json().planError, /Share it/);
  assert.equal((await request("GET", "/training/analytics", owner)).json().sessions[0].count, 3);
  assert.equal(queries, 2);
  assert.equal((await request("GET", "/training/settings", other)).json().planSource, null);
  assert.equal((await request("PUT", "/training/settings", other, { source: planSource })).statusCode, 200);
  const otherResult = (await request("GET", "/training/analytics", other)).json();
  assert.equal(otherResult.sessions.length, 0);
  assert.equal(otherResult.program.sets, 12);
  assert.equal((await request("PUT", "/training/settings", other, { source: null })).json().planSource, null);
});
