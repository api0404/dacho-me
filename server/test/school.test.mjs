import test from "node:test";
import assert from "node:assert/strict";
import { joinPeriods, parseQrLink, pullWebuntis, readTimetable, totp } from "../dist/src/integrations/school/webuntis.js";
import { moodleLink, pullMoodle, readMoodleCalendar } from "../dist/src/integrations/school/moodle.js";
import { schoolTime } from "../dist/src/integrations/school/model.js";
import { renderCalendar } from "../dist/src/integrations/school/calendar.js";
import { knownNames, rename } from "../dist/src/integrations/school/names.js";
import { http, publicAddress } from "../dist/src/integrations/school/http.js";
import { ics, moodle, qr, school, timetable } from "./fixtures/school.mjs";

test("TOTP matches the RFC 6238 vectors", () => {
  const key = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
  assert.equal(totp(key, 59000), "287082");
  assert.equal(totp(key, 1111111109000), "081804");
});
test("school wall-clock times follow daylight saving", () => {
  assert.equal(schoolTime("2027-01-15", "08:00").toISOString(), "2027-01-15T07:00:00.000Z");
  assert.equal(schoolTime("2027-06-15", "08:00").toISOString(), "2027-06-15T06:00:00.000Z");
  assert.equal(schoolTime("2027-03-28", "08:00").toISOString(), "2027-03-28T06:00:00.000Z");
});
test("QR links only accept WebUntis servers", () => {
  assert.equal(parseQrLink(qr).server, "sample.webuntis.com");
  assert.equal(parseQrLink(qr.replace("url=", "url=https://")).server, "sample.webuntis.com");
  for (const bad of ["evil.example", "webuntis.com.evil.example", "evilwebuntis.com", "127.0.0.1"])
    assert.throws(() => parseQrLink(qr.replace("sample.webuntis.com", bad)), /not a complete WebUntis/);
  assert.throws(() => parseQrLink("untis://setschool?url=sample.webuntis.com"));
});
test("WebUntis returns exams, open homework and the full timetable", async () => {
  const server = school();
  const { kinds, unavailable } = await pullWebuntis(parseQrLink(qr), server.http);
  assert.deepEqual(unavailable, []);
  assert.deepEqual(kinds.exam.map((i) => i.title), ["Exam: MATH"]);
  assert.deepEqual(kinds.homework.map((i) => i.title), ["Homework: ENG"]);
  assert.deepEqual(kinds.lesson.map((i) => [i.title, i.location, i.detail, (i.endsAt - i.startsAt) / 60000]), [["MATH", "R1", "Teacher: AB", 105]]);
  assert.deepEqual(kinds.cancelled.map((i) => i.title), ["Cancelled: MATH"]);
  assert.deepEqual(kinds.change.map((i) => i.title), ["Changed: MATH"]);
  assert.match(kinds.change[0].detail, /Room: R1 → R2/);
  assert.equal(server.calls.filter((c) => c.url.includes("timetable")).length, 3);
  const last = server.calls.at(-1);
  assert.equal(last.options.headers["Tenant-Id"], "55");
  assert.match(last.options.headers.Cookie, /^JSESSIONID=session1; schoolname="_c2FtcGxl"$/);
  assert.equal(new URL(last.url).searchParams.get("resources"), "77");
});
test("a disabled exam view keeps the other kinds", async () => {
  const { kinds, unavailable } = await pullWebuntis(parseQrLink(qr), school({ examStatus: 403 }).http);
  assert.deepEqual(unavailable, ["exams"]);
  assert.equal(kinds.exam, undefined);
  assert.equal(kinds["lesson-exam"].length, 1);
});
test("rejected WebUntis access is an auth problem", () =>
  assert.rejects(pullWebuntis(parseQrLink(qr), school({ rejected: true }).http), { code: "auth" }));
test("an unknown timetable shape is an error, not an empty timetable", () => {
  assert.throws(() => readTimetable({ unexpected: [] }));
  assert.equal(readTimetable(timetable).length, 5);
});
test("special events use their own title", () => {
  const read = (extra) => readTimetable({ days: [{ gridEntries: [{ ids: [1], duration: { start: "2027-01-15T09:50", end: "2027-01-15T11:45" }, type: "EVENT", status: "CHANGED", ...extra }] }] })[0];
  for (const field of ["name", "lessonInfo", "substitutionText"]) {
    const event = read({ [field]: "Expert talk" });
    assert.deepEqual([event.title, event.detail, event.kind], ["Expert talk", "", "change"], field);
  }
  assert.equal(read({ status: "CANCELLED", lessonInfo: "Expert talk" }).title, "Cancelled: Expert talk");
  assert.equal(read({ lessonInfo: "Trip\nMeet at 8" }).detail, "Trip\nMeet at 8");
  assert.equal(read({}).title, "School event");
});
test("chosen names replace codes only where they are codes", () => {
  const aliases = { subject: { AM: "Maths", D: "German" }, teacher: { AB: "Ms Example", D: "Wrong" } };
  const item = (title, detail = "", source = "webuntis", kind = "lesson") => ({ source, kind, title, detail });
  const show = (...args) => { const { title, detail } = rename(item(...args), aliases); return [title, detail]; };
  assert.deepEqual(show("Exam: AM", "Applied AM\nTeacher: AB, CD\nTeacher: AB → none\nSubject: AM → D"),
    ["Exam: Maths", "Applied AM\nTeacher: Ms Example, CD\nTeacher: Ms Example → none\nSubject: Maths → German"]);
  assert.deepEqual(show("AM, D"), ["Maths, German", ""]);
  assert.deepEqual(show("AMX"), ["AMX", ""]);
  assert.deepEqual(show("constructor"), ["constructor", ""]);
  assert.deepEqual(show("AM", "Teacher: AB", "moodle"), ["AM", "Teacher: AB"]);
  const known = knownNames([item("AM", "Applied Maths\nTeacher: AB"), item("Changed: E", "Teacher: CD\nTeacher: AB → CD", "webuntis", "change"),
    item("Expert talk", "", "webuntis", "change"), item("Exam: AM", "Chapter 3", "webuntis", "exam")], { subject: { OLD: "Gone" } });
  assert.deepEqual(known.subject, [{ code: "AM", fullName: "Applied Maths", alias: "" }, { code: "E", fullName: "", alias: "" }, { code: "OLD", fullName: "", alias: "Gone" }]);
  assert.deepEqual(known.teacher.map((t) => t.code), ["AB", "CD"]);
});
test("periods join across breaks but not across gaps, rooms or parallel lessons", () => {
  const lesson = (id, start, end, extra = {}) => ({ kind: "lesson", id, title: "A", location: "R1", detail: "", startsAt: new Date("2027-01-15T" + start + ":00Z"), endsAt: new Date("2027-01-15T" + end + ":00Z"), ...extra });
  const blocks = joinPeriods([
    lesson("1", "07:00", "07:50"), lesson("x", "07:55", "08:45", { title: "B" }), lesson("2", "07:55", "08:45"),
    lesson("3", "09:00", "09:50"), lesson("4", "10:15", "11:00"), lesson("5", "11:00", "11:45", { location: "R2" }),
  ]);
  assert.deepEqual(blocks.map((b) => [b.id, b.endsAt.toISOString().slice(11, 16)]), [["1", "09:50"], ["x", "08:45"], ["4", "11:00"], ["5", "11:45"]]);
});
test("Moodle links are checked and widened", () => {
  assert.equal(new URL(moodleLink(moodle)).searchParams.get("preset_time"), "recentupcoming");
  assert.equal(new URL(moodleLink(moodle.replace("weeknow", "custom"))).searchParams.get("preset_time"), "custom");
  for (const bad of ["nope", moodle.replace("https", "http"), moodle.replace("export_execute", "view"), moodle.replace("authtoken", "x")])
    assert.throws(() => moodleLink(bad));
});
test("Moodle calendars handle folding, escapes, all-day items and alarms", () => {
  const items = readMoodleCalendar("BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:1\r\nSUMMARY:Essay\\, part\r\n  two\r\nDTSTART;VALUE=DATE:20270115\r\nBEGIN:VALARM\r\nUID:x\r\nEND:VALARM\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n");
  assert.equal(items.length, 1);
  assert.equal(items[0].id, "1");
  assert.equal(items[0].title, "Moodle: Essay, part two");
  assert.equal(items[0].day, "2027-01-15");
  assert.equal(items[0].endsAt.toISOString(), "2027-01-15T23:00:00.000Z");
});
test("Moodle distinguishes expired links, truncation and valid empty calendars", async () => {
  await assert.rejects(pullMoodle(moodle, school({ ics: "Invalid authentication" }).http), { code: "auth" });
  await assert.rejects(pullMoodle(moodle, school({ ics: "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\n" }).http), { code: "unreadable" });
  await assert.rejects(pullMoodle(moodle, school({ moodleStatus: 503 }).http), { code: "unavailable" });
  assert.deepEqual((await pullMoodle(moodle, school({ ics: ics() }).http)).kinds, { deadline: [] });
});
test("the feed escapes text, folds by bytes and round-trips", () => {
  const at = new Date("2027-01-15T07:00:00Z");
  const title = "Prüfung; ü, ".repeat(12).trim();
  const base = { source: "webuntis", title, startsAt: at, endsAt: at, day: null, location: "", detail: "a\nEND:VEVENT", updatedAt: at };
  const feed = renderCalendar([{ ...base, kind: "exam", id: "1" }, { ...base, kind: "lesson-exam", id: "2" }]);
  assert.ok(feed.split("\r\n").every((line) => Buffer.byteLength(line) <= 75));
  assert.equal(feed.match(/^BEGIN:VEVENT/gm).length, 1);
  assert.equal(readMoodleCalendar(feed)[0].title, "Moodle: " + title);
  assert.match(feed, /TRANSP:OPAQUE/);
  const later = new Date(at.getTime() + 3600000);
  const during = renderCalendar([{ ...base, kind: "exam", id: "1", endsAt: later }, { ...base, kind: "lesson", id: "2", endsAt: later }, { ...base, kind: "cancelled", id: "3", endsAt: later }]);
  assert.equal(during.match(/^BEGIN:VEVENT/gm).length, 2);
  assert.match(during, /UID:webuntis-lesson-3@/);
});
test("requests cannot reach internal addresses", async () => {
  for (const [address, family] of [["127.0.0.1", 4], ["10.1.2.3", 4], ["169.254.169.254", 4], ["::1", 6], ["fd00::1", 6], ["::ffff:127.0.0.1", 6]])
    assert.equal(publicAddress(address, family), false, address);
  assert.equal(publicAddress("93.184.216.34", 4), true);
  for (const url of ["https://127.0.0.1/", "https://[::1]/", "https://localhost/", "http://example.com/"])
    await assert.rejects(http(new URL(url)), { code: "unavailable" });
});
