import test from "node:test";
import assert from "node:assert/strict";
import { disposablePostgres } from "../../scripts/fixtures/disposable-postgres.mjs";
import { browser, seedAccount, signIn } from "./accounts.mjs";
import { exams, ics, later, moodle, qr, school, soon, timetable } from "../fixtures/school.mjs";

test("school integration", async (t) => {
  const fixture = await disposablePostgres();
  t.after(() => fixture.close());
  const { pool } = fixture;
  const adminEmail = await seedAccount(pool, "school-admin", {}, "admin");
  const memberEmail = await seedAccount(pool, "school-member", { weight: true });
  const app = await fixture.startApp();
  const service = await import("../../dist/src/integrations/school/service.js");
  const user = "school-admin";
  const titles = async () => (await pool.query("SELECT title FROM school.items ORDER BY title")).rows.map((r) => r.title);
  const feed = (url) => app.inject({ url: new URL(url).pathname.replace(/^\/api/, ""), headers: { host: browser.host } });
  const server = school();

  await t.test("only administrators can manage it", async () => {
    const member = await signIn(app, memberEmail), admin = await signIn(app, adminEmail);
    const get = (headers) => app.inject({ url: "/school", headers });
    assert.equal((await get(browser)).statusCode, 401);
    assert.equal((await get(member.headers)).statusCode, 403);
    assert.deepEqual((await get(admin.headers)).json(), { sources: [], feedUrl: null, examsUrl: null, separateExams: false, names: { subject: [], teacher: [] }, timetable: null, total: 0, upcoming: [] });
    const bad = await app.inject({ method: "PUT", url: "/school/sources/moodle", headers: admin.headers, payload: { link: "https://example.com/" } });
    assert.equal(bad.statusCode, 400);
    assert.match(bad.json().error, /not a Moodle calendar/);
  });

  await t.test("connecting stores sealed credentials and publishes a feed", async () => {
    await service.connectSchool(user, "webuntis", { link: qr }, server.http);
    const status = await service.connectSchool(user, "moodle", { link: moodle }, server.http);
    assert.equal(status.sources.length, 2);
    assert.equal(status.total, 5);
    const stored = JSON.stringify((await pool.query("SELECT * FROM school.sources")).rows) + JSON.stringify((await pool.query("SELECT * FROM school.feeds")).rows);
    assert.doesNotMatch(stored, /GEZDGNBV|authtoken|abc&/);
    assert.ok(!stored.includes(new URL(status.feedUrl).pathname.split("/").pop().replace(".ics", "")));
    const response = await feed(status.feedUrl);
    assert.equal(response.statusCode, 200);
    assert.match(response.headers["content-type"], /^text\/calendar/);
    assert.equal(status.timetable.lessons, 3);
    assert.equal(response.body.match(/^BEGIN:VEVENT/gm).length, 6);
    assert.equal((await feed("https://x/school/calendar/wrong.ics")).statusCode, 404);
  });

  await t.test("names and separate exams change the feed, not the saved items", async () => {
    const member = await signIn(app, memberEmail), admin = await signIn(app, adminEmail);
    const put = (payload, { headers } = admin) => app.inject({ method: "PUT", url: "/school/preferences", headers, payload });
    const choice = { aliases: { subject: { MATH: " Maths ", ENG: " " }, teacher: { AB: "Ms Example" } }, separateExams: false };
    assert.equal((await put(choice, member)).statusCode, 403);
    assert.equal((await put({ ...choice, aliases: { subject: { MATH: "x".repeat(101) }, teacher: {} } })).statusCode, 400);
    const before = await titles();
    const named = (await put(choice)).json();
    assert.deepEqual(named.names, { subject: [{ code: "MATH", fullName: "", alias: "Maths" }], teacher: [{ code: "AB", fullName: "", alias: "Ms Example" }] });
    assert.equal(named.examsUrl, null);
    const all = (await feed(named.feedUrl)).body;
    assert.match(all, /SUMMARY:Exam: Maths/);
    assert.match(all, /Teacher: Ms Example/);
    assert.doesNotMatch(all, /MATH/);
    assert.deepEqual(await titles(), before);
    const split = (await put({ ...choice, separateExams: true })).json();
    const main = (await feed(split.feedUrl)).body, only = (await feed(split.examsUrl)).body;
    assert.doesNotMatch(main, /SUMMARY:Exam/);
    assert.match(only, /X-WR-CALNAME:School exams/);
    assert.deepEqual(only.match(/^SUMMARY:.*/gm).map((l) => l.trim()), ["SUMMARY:Exam: Maths"]);
    assert.equal(main.match(/^BEGIN:VEVENT/gm).length + 1, all.match(/^BEGIN:VEVENT/gm).length);
    assert.equal((await feed("https://x/school/calendar/wrong/exams.ics")).statusCode, 404);
    await service.savePreferences(user, { aliases: { subject: {}, teacher: {} }, separateExams: false });
  });

  await t.test("a failed connection keeps the working one", async () => {
    await assert.rejects(service.connectSchool(user, "webuntis", { link: qr }, school({ rejected: true }).http), { status: 400 });
    assert.equal((await service.schoolStatus(user)).sources.length, 2);
    assert.equal((await titles()).length, 7);
  });

  await t.test("updates move and remove items, failures remove nothing", async () => {
    server.state.exams = { data: { exams: [{ ...exams.data.exams[0], rooms: ["R9"] }] } };
    server.state.ics = ics(["m2@x", "New task", later.replaceAll("-", "") + "T100000Z"]);
    await service.syncSchool(user, "webuntis", server.http);
    await service.syncSchool(user, "moodle", server.http);
    assert.equal((await pool.query("SELECT location FROM school.items WHERE kind='exam'")).rows[0].location, "R9");
    const now = await titles();
    assert.ok(now.includes("Moodle: New task") && !now.includes("Moodle: Project due"));
    server.state.examStatus = 403;
    await service.syncSchool(user, "webuntis", server.http);
    server.state.moodleStatus = 503;
    await service.syncSchool(user, "moodle", server.http);
    assert.deepEqual(await titles(), now);
    const { sources } = await service.schoolStatus(user);
    assert.match(sources.find((s) => s.source === "webuntis").lastError, /Not available: exams/);
    assert.ok(sources.every((s) => !s.paused));
  });

  await t.test("a cancelled lesson replaces itself and unread weeks keep their lessons", async () => {
    delete server.state.examStatus;
    server.state.moodleStatus = 200;
    const cancelled = structuredClone(timetable);
    for (const entry of cancelled.days[0].gridEntries) if (entry.ids[0] === 11) entry.status = "CANCELLED";
    server.state.timetable = cancelled;
    await pool.query("INSERT INTO school.items(user_id,source,kind,id,title,starts_at,ends_at) VALUES($1,'webuntis','lesson','far','Far lesson',now()+interval '60 days',now()+interval '61 days')", [user]);
    server.state.failFrom = soon;
    await service.syncSchool(user, "webuntis", server.http);
    const kinds = async (id) => (await pool.query("SELECT kind FROM school.items WHERE id=$1", [id])).rows.map((r) => r.kind);
    assert.deepEqual(await kinds("11"), ["cancelled"]);
    assert.deepEqual(await kinds("far"), ["lesson"]);
    delete server.state.failFrom;
    await service.syncSchool(user, "webuntis", server.http);
    assert.deepEqual(await kinds("far"), []);
    server.state.moodleStatus = 503;
  });

  await t.test("past items stay when the source drops them", async () => {
    await pool.query("UPDATE school.items SET starts_at=now()-interval '3 days',ends_at=now()-interval '3 days' WHERE source='moodle'");
    Object.assign(server.state, { moodleStatus: 200, ics: ics() });
    await service.syncSchool(user, "moodle", server.http);
    assert.ok((await titles()).includes("Moodle: New task"));
  });

  await t.test("the scheduler runs due work once and stops after rejected access", async () => {
    server.calls.length = 0;
    await service.startSchoolScheduler(server.http)();
    assert.equal(server.calls.length, 0);
    server.state.ics = "Invalid authentication";
    await pool.query("UPDATE school.sources SET next_run=now() WHERE source='moodle'");
    await service.startSchoolScheduler(server.http)();
    await service.startSchoolScheduler(server.http)();
    assert.equal(server.calls.length, 1);
    assert.equal((await service.schoolStatus(user)).sources.find((s) => s.source === "moodle").paused, true);
  });

  await t.test("a disconnect during a check wins", async () => {
    let release;
    const slow = school({ wait: new Promise((resolve) => { release = resolve; }) });
    const running = service.syncSchool(user, "moodle", slow.http);
    while (!slow.calls.length) await new Promise((resolve) => setTimeout(resolve, 5));
    await service.disconnectSchool(user, "moodle");
    release();
    await running;
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM school.items WHERE source='moodle'")).rows[0].n, 0);
  });

  await t.test("replacing or removing the feed ends old links", async () => {
    const before = (await service.schoolStatus(user)).feedUrl;
    const after = (await service.replaceFeed(user)).feedUrl;
    assert.equal((await feed(before)).statusCode, 404);
    assert.equal((await feed(after)).statusCode, 200);
    await service.disconnectSchool(user, "webuntis");
    assert.equal((await feed(after)).statusCode, 404);
  });

  await t.test("nothing outside the schema depends on it", async () => {
    await pool.query("DROP SCHEMA school CASCADE");
    assert.equal((await app.inject({ url: "/health", headers: { host: browser.host } })).statusCode, 200);
  });
});
