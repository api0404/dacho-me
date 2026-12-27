import assert from "node:assert/strict";
import test from "node:test";
import { sleepChart, sleepHistory, sleepLength, sleepStatistics, sleepWeeks } from "../src/features/activity/sleep.ts";

const night = (day, bedtime, wake, minutes, quality = null) => ({ day, estimate: null, confirmed: { bedtime, wake, minutes, quality } });
const guess = (day, bedtime, wake, minutes) => ({ day, estimate: { bedtime, wake, minutes }, confirmed: null });
const overview = nights => ({ timezone: "Europe/Vienna", day: "2026-02-10", check: false, lastSignal: null, nights });

test("averages handle bedtimes on both sides of midnight and ignore estimates", () => {
  const result = sleepStatistics([
    night("2026-02-10", "23:30", "07:00", 450, 4), night("2026-02-09", "00:30", "08:00", 450, 3),
    night("2026-02-08", "00:00", "06:00", 360), guess("2026-02-07", "20:00", "12:00", 960),
  ]);
  assert.deepEqual([result.confirmed, result.minutes, result.variation, result.quality, result.rated], [3, 420, 20, 3.5, 2]);
  assert.match(result.bedtime, /^(00:00|12:00 AM|24:00)$/);
  assert.match(result.wake, /^0?7:00/);
  const empty = sleepStatistics([guess("2026-02-07", "23:00", "07:00", 480)]);
  assert.deepEqual([empty.minutes, empty.bedtime, empty.quality, empty.confirmed], [null, null, null, 0]);
});

test("missing nights stay visible after the first known night, except a pending last night", () => {
  const history = sleepHistory(overview([night("2026-02-08", "23:00", "07:00", 480), guess("2026-02-05", "23:00", null, null)]), 30);
  assert.deepEqual(history.map(item => item.day), ["2026-02-09", "2026-02-08", "2026-02-07", "2026-02-06", "2026-02-05"]);
  assert.deepEqual(history[0], { day: "2026-02-09", estimate: null, confirmed: null });
  assert.deepEqual(sleepHistory(overview([]), 30), []);
});

test("bars share one clock axis that covers every night", () => {
  const chart = sleepChart([night("2026-02-10", "23:00", "07:00", 480), night("2026-02-09", "04:00", "12:30", 510), guess("2026-02-08", "23:00", null, null)]);
  assert.deepEqual(chart.ticks.map(tick => tick.label), ["21", "00", "03", "06", "09", "12", "15"]);
  assert.equal(chart.rows[2].bar, null);
  for (const { bar } of chart.rows.slice(0, 2)) assert.ok(bar.start >= 0 && bar.start + bar.width <= 100);
  assert.ok(Math.abs(chart.rows[0].bar.start - 100 * 2 / 18) < 1e-9);
});

test("weekly averages start with the first confirmed week and keep empty weeks", () => {
  const weeks = sleepWeeks(overview([night("2026-02-10", "23:00", "07:00", 480), night("2026-01-28", "23:00", "06:00", 420), night("2026-01-26", "23:00", "05:00", 360), guess("2026-01-10", "23:00", "07:00", 480)]));
  assert.deepEqual(weeks, [{ start: "2026-01-26", minutes: 390, count: 2 }, { start: "2026-02-02", minutes: null, count: 0 }, { start: "2026-02-09", minutes: 480, count: 1 }]);
  assert.equal(sleepLength("23:41", "07:15"), "7h 34m");
});
