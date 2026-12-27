import assert from "node:assert/strict";
import test from "node:test";
import { sessionTitle, sessionWeeks } from "../src/features/physical-activity/sessions.ts";

const session = (day, durationSeconds, title = "") => ({ sport: "climbing", title, day, durationSeconds });
test("sessions group by calendar week with totals that admit missing durations", () => {
  const items = [
    session("2026-12-27", 3600), session("2026-12-21", null),
    session("2026-12-20", 5400), session("2026-12-01", null),
  ];
  const weeks = sessionWeeks(items, "2026-12-27");
  assert.deepEqual(weeks.map(week => [week.start, week.summary]), [
    ["2026-12-21", "2 sessions · 1h 0m · 1 without duration"],
    ["2026-12-14", "1 session · 1h 30m"],
    ["2026-11-30", "1 session"],
  ]);
  assert.deepEqual(weeks.slice(0, 2).map(week => week.label), ["This week", "Last week"]);
  assert.equal(sessionWeeks(items, "2026-12-27", true).at(-1).summary, "", "a week that may continue has no total");
  assert.equal(sessionWeeks(items, "2026-12-27", true)[0].summary, weeks[0].summary);
});
test("a session keeps its own title and falls back to the sport", () => {
  assert.equal(sessionTitle(session("2026-12-27", 1, "Outdoor project")), "Outdoor project");
  assert.equal(sessionTitle(session("2026-12-27", 1)), "climbing");
});
