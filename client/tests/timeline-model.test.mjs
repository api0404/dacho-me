import test from "node:test";
import assert from "node:assert/strict";
import { organizeDay, weekStart } from "../src/features/timeline/model.ts";

const day = "2026-12-16";
const at = (hours) => day + "T" + hours + ":00Z";
const interval = (id, source, kind, start, end, evidence = "observed") => ({
  id, source, kind, evidence, time: { kind: "interval", start: at(start), end: at(end) },
});
const instant = (id, time, basis) => ({
  id, source: "nutrition", evidence: "reported", time: { kind: "instant", at: at(time), basis },
});

test("week starts Monday", () => assert.equal(weekStart(day), "2026-12-14"));

test("visits group only contained records and preserve logged and date-only times", () => {
  const logged = instant("logged", "07:15", "created");
  const untimed = { id: "untimed", source: "journal", time: { kind: "date", day } };
  const result = organizeDay([
    logged,
    interval("home", "places", "known", "00:00", "08:00"),
    interval("work", "places", "known", "08:15", "12:00", "reconstructed"),
    interval("travel", "places", "movement", "08:00", "08:15", "estimated"),
    interval("workout", "activity", "workout", "07:45", "08:30"),
    interval("gap", "places", "unknown", "12:00", "13:00", "unknown"),
    instant("boundary", "08:00"),
    instant("at-arrival", "08:15"),
    untimed,
  ]);
  assert.deepEqual(result.sections.map(({ event, related }) => [event.id, related.map((item) => item.id)]), [
    ["work", ["at-arrival"]], ["travel", []], ["boundary", []], ["workout", []], ["home", ["logged"]],
  ]);
  assert.deepEqual(result.timed.map(item => item.id), ["work", "at-arrival", "travel", "boundary", "workout", "home", "logged"],
    "a visit is always listed before its records");
  assert.equal(result.sections.at(-1).related[0].time.basis, "created");
  assert.deepEqual(result.untimed, [untimed]);
});

test("records inside a visit are newest first too", () => {
  const result = organizeDay([instant("early", "09:00"), instant("late", "11:00"), interval("work", "places", "known", "08:00", "12:00")]);
  assert.deepEqual(result.sections[0].related.map(item => item.id), ["late", "early"]);
});

test("records with more than one possible visit remain in the main sequence", () => {
  const result = organizeDay([
    interval("a", "places", "known", "07:00", "09:00"),
    interval("b", "places", "known", "08:00", "09:30"),
    instant("logged", "08:10", "created"),
  ]);
  assert.deepEqual(result.sections.map(({ event, related }) => [event.id, related.length]), [
    ["logged", 0], ["b", 0], ["a", 0],
  ]);
});
