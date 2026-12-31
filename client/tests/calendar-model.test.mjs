import test from "node:test";
import assert from "node:assert/strict";
import { calendarDay, setCalendarTimezone, shiftDay, weekdayIndex, weekStart, zonedInstant } from "../src/shared/calendar.ts";
import { displayDay, formatDateTime, formatTime } from "../src/shared/format.ts";

const iso = (...args) => zonedInstant(...args)?.toISOString();

test("days and weeks count across clock changes and years", () => {
  assert.equal(shiftDay("2026-03-28", 2), "2026-03-30");
  assert.equal(shiftDay("2027-01-01", -1), "2026-12-31");
  assert.equal(weekdayIndex("2026-12-14"), 0);
  assert.equal(weekdayIndex("2026-12-20"), 6);
  assert.equal(weekStart("2026-12-20"), "2026-12-14");
  assert.equal(weekStart("2027-01-01"), "2026-12-28");
});

test("the day and the shown time follow the account calendar", () => {
  const at = Date.parse("2026-12-31T23:30:00Z");
  assert.equal(calendarDay(at), "2027-01-01");
  const vienna = formatTime(at);
  setCalendarTimezone("America/New_York");
  try {
    assert.equal(calendarDay(at), "2026-12-31");
    assert.notEqual(formatTime(at), vienna);
    assert.equal(formatTime(at, "Europe/Vienna"), vienna);
    assert.equal(formatDateTime(at), formatDateTime(at, "America/New_York"));
    assert.equal(iso("2026-07-01", "08:00"), "2026-07-01T12:00:00.000Z");
  } finally {
    setCalendarTimezone();
  }
});

test("a calendar day is shown as itself in every zone", () => {
  assert.match(displayDay("2026-05-04", { day: "numeric" }), /4/);
});

test("wall-clock times respect clock changes", () => {
  assert.equal(iso("2026-01-10", "18:30"), "2026-01-10T17:30:00.000Z");
  assert.equal(iso("2026-07-10", "18:30"), "2026-07-10T16:30:00.000Z");
  // 02:30 does not exist on 29 March and occurs twice on 25 October.
  assert.equal(iso("2026-03-29", "02:30"), undefined);
  assert.equal(iso("2026-03-29", "03:00"), "2026-03-29T01:00:00.000Z");
  assert.equal(iso("2026-10-25", "02:30"), "2026-10-25T00:30:00.000Z");
  assert.equal(iso("2026-10-25", "03:00"), "2026-10-25T02:00:00.000Z");
  assert.equal(iso("2026-01-10", "00:00", "Asia/Tokyo"), "2026-01-09T15:00:00.000Z");
  assert.equal(iso("2026-01-10", ""), undefined);
});
