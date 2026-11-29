import assert from "node:assert/strict";
import test from "node:test";
import { dailyValues, dayNumber, rollingTrend, fitWeightTrend, projectTarget, projectWeight, startOfRange, summary } from "../src/features/weight/model.ts";

test("multiple measurements on a day have one median contribution to rolling averages", () => {
  const data = [
    { day: "2026-11-19", kg: 80 }, { day: "2026-11-19", kg: 82 },
    { day: "2026-11-20", kg: 80 }, { day: "2026-11-23", kg: 79 },
  ];
  const daily = dailyValues(data);
  assert.deepEqual(daily.map(day => day.kg), [81, 80, 79]);
  assert.deepEqual(rollingTrend(daily), [{ x: dayNumber("2026-11-23") + 0.5, kg: 80 }]);
  const stats = summary(daily, dayNumber("2026-11-23"));
  assert.deepEqual(stats, { average: 80, weekly: null });
});

test("weekly estimates require enough recent days and resist a single extreme measurement", () => {
  const end = dayNumber("2026-11-23");
  const points = Array.from({ length: 8 }, (_, index) => ({ x: end - 21 + 3 * index, kg: 85 - 0.3 * index }));
  points[4].kg = 110;
  const stats = summary(points, end);
  assert.ok(Math.abs(stats.weekly + 0.7) < 0.05);
  assert.equal(summary(points.slice(0, 2), end).weekly, null);
  assert.equal(summary(points, end + 7).weekly, null);
  assert.equal(startOfRange("7D", "2026-11-23"), end - 6);
  assert.equal(startOfRange("30D", "2026-11-23"), end - 29);
  assert.equal(startOfRange("All", "2026-11-23", "2026-08-04"), dayNumber("2026-08-04"));
});

test("projection needs a recent, consistent trend and projects only from adequate observations", () => {
  const end = dayNumber("2026-11-23");
  const regular = [0, 3, 6, 9, 12, 15, 18, 21, 24].reverse().map(offset => ({
    x: end - offset, kg: 85 + offset / 10,
  }));
  const trend = fitWeightTrend(regular, end);
  assert.ok(trend);
  const forecast = projectWeight(trend, end, 30);
  assert.ok(forecast);
  assert.ok(Math.abs(forecast[1].kg - 82) < 1e-9);
  assert.equal(forecast[1].x, end + 30.5);
  assert.ok(Math.abs(trend.weeklyRate - (-0.7)) < 1e-9);
  assert.equal(projectTarget(trend, end, 83), end + 20);
  assert.equal(projectTarget(trend, end, 66), end + 190);
  assert.equal(projectTarget(trend, end, 45), "beyond");
  assert.equal(projectTarget(trend, end, 90), "away");
  const gaining = regular.map(point => ({ ...point, kg: 170 - point.kg }));
  assert.equal(projectTarget(fitWeightTrend(gaining, end), end, 97), end + 120);
  assert.equal(fitWeightTrend(regular.slice(-2), end), null);
  assert.equal(fitWeightTrend(regular, end + 5), null);
  assert.equal(fitWeightTrend(regular.filter((_, index) => ![3, 4].includes(index)), end), null);
  const noisy = regular.map((point, index) => ({ ...point, kg: point.kg + (index % 2 ? 1.8 : -1.8) }));
  assert.equal(fitWeightTrend(noisy, end), null);
  const flat = regular.map(point => ({ ...point, kg: 85 }));
  assert.equal(fitWeightTrend(flat, end), null);
  const oneOff = regular.map((point, index) => ({ ...point, kg: point.kg + (index === 3 ? 5 : 0) }));
  assert.ok(Math.abs(fitWeightTrend(oneOff, end).weightAt(end + 30) - 82) < 1e-9);
});
