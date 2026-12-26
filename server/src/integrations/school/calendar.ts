import { addDays, timetableKinds } from "./model.js";
export type FeedItem = {
  source: string;
  kind: string;
  id: string;
  title: string;
  startsAt: Date;
  endsAt: Date;
  day: string | null;
  location: string;
  detail: string;
  updatedAt: Date;
};
const escape = (value: string) =>
  value
    .replace(/[\\;,]/g, "\\$&")
    .replace(/\r\n?|\n/g, "\\n")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, "");
const stamp = (at: Date) =>
  at.toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
// Calendar lines are limited to 75 bytes and continue after a space.
function fold(line: string) {
  let output = "",
    size = 0;
  for (const character of line) {
    const bytes = Buffer.byteLength(character);
    if (size + bytes > 74) {
      output += "\r\n ";
      size = 1;
    }
    output += character;
    size += bytes;
  }
  return output;
}

// Exams can appear both in the exam list and in the timetable. Keep the richer
// exam-list entry and leave out the lesson it takes place in.
export function withoutRepeats<
  T extends { kind: string; startsAt: Date; endsAt: Date },
>(items: T[]): T[] {
  const exams = items.filter((item) => item.kind === "exam");
  return items.filter(
    (item) =>
      !["lesson", "change", "lesson-exam"].includes(item.kind) ||
      !exams.some((exam) =>
        item.kind === "lesson-exam"
          ? exam.startsAt.getTime() === item.startsAt.getTime() ||
            (exam.startsAt < item.endsAt && exam.endsAt > item.startsAt)
          : exam.startsAt <= item.startsAt && exam.endsAt >= item.endsAt,
      ),
  );
}

export const isExam = (item: { kind: string }) =>
  item.kind === "exam" || item.kind === "lesson-exam";

export function renderCalendar(items: FeedItem[], name = "School") {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//dacho.me//School//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:" + escape(name),
    "REFRESH-INTERVAL;VALUE=DURATION:PT2H",
    "X-PUBLISHED-TTL:PT2H",
  ];
  for (const item of withoutRepeats(items)) {
    lines.push(
      "BEGIN:VEVENT",
      "UID:" +
        escape(
          [
            item.source,
            timetableKinds.includes(item.kind) ? "lesson" : item.kind,
            item.id,
          ].join("-"),
        ) +
        "@school.dacho.me",
      "DTSTAMP:" + stamp(item.updatedAt),
      "LAST-MODIFIED:" + stamp(item.updatedAt),
      ...(item.day
        ? [
            "DTSTART;VALUE=DATE:" + item.day.replaceAll("-", ""),
            "DTEND;VALUE=DATE:" + addDays(item.day, 1).replaceAll("-", ""),
          ]
        : [
            "DTSTART:" + stamp(item.startsAt),
            "DTEND:" + stamp(item.endsAt),
          ]),
      "SUMMARY:" + escape(item.title),
    );
    if (item.location) lines.push("LOCATION:" + escape(item.location));
    if (item.detail) lines.push("DESCRIPTION:" + escape(item.detail));
    // Lessons and exams block time. Deadlines and cancelled lessons do not.
    lines.push(
      "TRANSP:" + (["exam", "lesson-exam", "lesson", "change"].includes(item.kind)
          ? "OPAQUE"
          : "TRANSPARENT"),
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}
