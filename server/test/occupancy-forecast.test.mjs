import assert from "node:assert/strict";
import test from "node:test";
const build = process.env.DACHO_TEST_BUILD_DIR || "../dist";
const { evaluateForecasts, forecastAt, hasWeekOfCoverage, historicalProfile, hour } =
  await import(build + "/src/domains/occupancy/forecast.js");

const week = 7 * 24 * hour;
const { nextLocalHour } = await import(build + "/src/domains/occupancy/mysports.js");
const zone = "Europe/Vienna";
const instant = (date, time = "16:00") => Date.parse(date + "T" + time + ":00Z");
const observation = (start, percentage, samples = 12) => ({
  start, end: start + hour, lastSampledAt: start + 55 * 60_000, percentage, samples,
});
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} != ${b}`);

test("weights completed hourly means by recency and accepts one exact weekday", () => {
  const target = instant("2026-12-14");
  const history = [observation(target - 3 * week, 85, 7), observation(target - 2 * week, 20, 12),
    observation(target - week, 40, 8), observation(target + week, 100)];
  near(historicalProfile(history, zone)(target, target - hour), (40 + 0.8 * 20) / 1.8);
  assert.equal(historicalProfile([history[2]], zone)(target, target - hour), 40);
  assert.equal(historicalProfile([observation(target - week, 0)], zone)(target, target - hour), 0);
});

test("falls back to the same hour on weekdays or weekends, with no synthetic zeros", () => {
  const target = instant("2026-12-08");
  const monday = observation(instant("2026-12-07"), 40);
  const friday = observation(instant("2026-12-04"), 60);
  const sunday = observation(instant("2026-12-06"), 5);
  const partial = observation(instant("2026-12-03"), 100, 4);
  const profile = historicalProfile([monday, friday, sunday, partial], zone);
  const weekendWeight = 0.8 ** (3 / 7);
  near(profile(target, target - hour), (40 + 60 * weekendWeight) / (1 + weekendWeight));
  assert.equal(profile(instant("2026-12-12"), target), null);
  assert.equal(profile(target + hour, target), null);
});

test("coverage warms after a week of useful daily data, including short collecting schedules", () => {
  const today = instant("2026-12-08", "08:00");
  const rows = Array.from({ length: 7 }, (_, index) =>
    Array.from({ length: 6 }, (_, localHour) =>
      observation(instant("2026-12-01", "09:00") + index * 24 * hour + localHour * hour, 40))).flat();
  assert.equal(hasWeekOfCoverage(rows.slice(0, 5 * 6), today, zone), false);
  assert.equal(hasWeekOfCoverage(rows, today, zone), true);
  assert.equal(hasWeekOfCoverage(rows.map(row => ({ ...row, samples: 7 })), today, zone), false);
});

test("handles repeated local hours as a single daily contribution", () => {
  const first = Date.parse("2026-10-25T02:00:00+02:00");
  const second = Date.parse("2026-10-25T02:00:00+01:00");
  const target = Date.parse("2026-11-01T02:00:00+01:00");
  const profile = historicalProfile([observation(first, 20), observation(second, 40)], zone);
  assert.equal(profile(target, target - hour), 30);
});

test("forecast boundaries honor repeated, skipped and fractional DST hours", () => {
  const iso = (value, timezone) => new Date(nextLocalHour(Date.parse(value), timezone)).toISOString();
  assert.equal(iso("2026-03-29T01:45:00+01:00", zone), "2026-03-29T01:00:00.000Z");
  assert.equal(iso("2026-10-25T02:45:00+02:00", zone), "2026-10-25T01:00:00.000Z");
  assert.equal(iso("2026-10-04T01:45:00+10:30", "Australia/Lord_Howe"), "2026-10-03T16:00:00.000Z");
});

test("corrects a fresh live reading with a one-hour half-life and clamps the result", () => {
  const now = instant("2026-12-08");
  const live = { percentage: 90, sampledAt: now, hourStart: now, hourEnd: now + hour };
  assert.equal(forecastAt(() => 50, now + hour, now, live), 70);
  assert.equal(forecastAt(() => 50, now + 3 * hour, now, live), 55);
  assert.equal(forecastAt(() => 50, now + hour, now + 10 * 60_000, live), 50);
  assert.equal(forecastAt(() => 50, now + hour, now - 1, live), 50);
  assert.equal(forecastAt(start => start === now ? 20 : 80, now + hour, now, live), 100);
  assert.equal(forecastAt(start => start === now ? 90 : 10, now + hour, now, { ...live, percentage: 10 }), 0);
  assert.equal(forecastAt(start => start === now ? null : 30, now + hour, now, live), 30);
});

test("evaluation uses only information available at one- and three-hour lead times", () => {
  const target = instant("2026-12-07");
  const history = [observation(target - week, 40), observation(target - week - hour, 40),
    observation(target, 70), observation(target + week, 100)];
  const profile = historicalProfile(history, zone);
  const reading = { percentage: 80, sampledAt: target - hour, hourStart: target - hour, hourEnd: target };
  const evaluated = evaluateForecasts(history, profile, target + hour, () => reading,
    (start, issuedAt) => start === target ? issuedAt === target - 55 * 60_000 ? 50 : 30 : null);
  assert.deepEqual(evaluated.map(({ leadMinutes, model, provider }) => [leadMinutes, model?.hours, model?.mae, provider?.mae]),
    [[55, 1, 10, 20], [175, 1, 30, 40]]);
  assert.equal(profile(target, target - week - 1), null);
});
