// Synthetic school responses. No real names, links or keys.
const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
export const soon = day(5), later = day(9);
const compact = (value) => Number(value.replaceAll("-", ""));
const slot = (type, current, removed) => [{
  current: current && { type, shortName: current }, removed: removed && { type, shortName: removed },
}];
const entry = (id, start, end, extra) => ({
  ids: [id], duration: { start: soon + "T" + start, end: soon + "T" + end },
  type: "NORMAL_TEACHING_PERIOD", status: "REGULAR",
  position1: slot("SUBJECT", "MATH"), position2: slot("TEACHER", "AB"), position3: slot("ROOM", "R1"), ...extra,
});
export const qr = "untis://setschool?url=sample.webuntis.com&school=sample&user=student&key=GEZDGNBVGY3TQOJQ&schoolNumber=1";
export const moodle = "https://moodle.example.com/calendar/export_execute.php?userid=7&authtoken=abc&preset_what=all&preset_time=weeknow";
export const exams = { data: { exams: [{ id: 1, examType: "Test", name: "Chapter 3", subject: "MATH", text: "", examDate: compact(soon), startTime: 800, endTime: 950, rooms: ["R1"], assignedStudents: [] }] } };
export const homework = { data: { homeworks: [
  { id: 4, lessonId: 9, dueDate: compact(later), text: "Page 12; tasks 1, 2", completed: false },
  { id: 5, lessonId: 9, dueDate: compact(later), text: "Done", completed: true },
], lessons: [{ id: 9, subject: "ENG" }] } };
export const timetable = { days: [{ date: soon, gridEntries: [
  entry(10, "08:00", "09:50", { type: "EXAM" }),
  entry(11, "10:00", "10:50", {}),
  entry(14, "10:55", "11:45", {}),
  entry(12, "11:00", "11:50", { status: "CANCELLED" }),
  entry(13, "12:00", "12:50", { status: "CHANGED", position3: slot("ROOM", "R2", "R1") }),
] }] };
export const ics = (...events) => ["BEGIN:VCALENDAR", "VERSION:2.0", ...events.flatMap(([uid, title, start]) => [
  "BEGIN:VEVENT", "UID:" + uid, "SUMMARY:" + title, "CATEGORIES:Databases", "DTSTART:" + start, "DTEND:" + start, "END:VEVENT",
]), "END:VCALENDAR", ""].join("\r\n");

// A fake school server. Replace state fields to simulate later answers.
export function school(state = {}) {
  const calls = [];
  const reply = (value, status = 200, cookies = []) => ({ status, cookies, body: typeof value === "string" ? value : JSON.stringify(value) });
  const http = async (url, options = {}) => {
    calls.push({ url: url.href, options });
    await state.wait;
    if (url.hostname === "moodle.example.com") return reply(state.ics ?? ics(["m1@x", "Project due", later.replaceAll("-", "") + "T215900Z"]), state.moodleStatus);
    if (url.pathname.endsWith("jsonrpc_intern.do")) return state.rejected
      ? reply({ error: { code: -8504, message: "bad credentials" } })
      : reply({ result: { userData: { elemId: 77, elemType: "STUDENT" } } }, 200, ["JSESSIONID=session1; Path=/; HttpOnly"]);
    if (url.pathname.endsWith("/api/token/new")) return reply("x." + Buffer.from('{"tenant_id":"55"}').toString("base64url") + ".y");
    if (url.pathname.endsWith("/api/exams")) return reply(state.exams ?? exams, state.examStatus);
    if (url.pathname.endsWith("/api/homeworks/lessons")) return reply(homework);
    const from = url.searchParams.get("start");
    if (state.failFrom && from >= state.failFrom) return reply("", 500);
    return reply(from <= soon && soon <= url.searchParams.get("end") ? state.timetable ?? timetable : { days: [] });
  };
  return { http, calls, state };
}
