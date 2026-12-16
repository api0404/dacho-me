import assert from "node:assert/strict";
import test from "node:test";
import { dailyValues, dayNumber, rollingTrend, fitWeightTrend, projectTarget, projectWeight, startOfRange, summary, weightTargetGap, weightGoalBoundary } from "../src/features/weight/model.ts";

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

import { measurementProfiles, profileSteps, vitalFields, pressureError, pressureReadings, pressureAverage, validMeasurement } from "../src/features/weight/bodyModel.ts";
test("profiles preserve anatomical guides, custom fields and paired pressure steps", () => {
  const profiles = measurementProfiles(["Height (cm)", "Waist circumference (cm)", "Custom width (mm)", ...vitalFields]);
  assert.equal(profiles[0].steps.find(step => step.id === "Waist circumference (cm)").illustration, "Waist circumference");
  assert.ok(profiles[0].groups.some(group => group.fields.includes("Custom width (mm)")));
  const vital = profiles[1];
  assert.deepEqual(profileSteps(vital, [...vitalFields])[0].fields, [...vitalFields]);
  assert.equal(profileSteps(vital, [vitalFields[2]])[0].id, "heart-rate");
  assert.ok(pressureError({ [vitalFields[0]]: 142 }));
  assert.equal(pressureError({ [vitalFields[0]]: 142, [vitalFields[1]]: 67 }), "");
  assert.equal(validMeasurement(vitalFields[0], 220), true);
  assert.equal(validMeasurement(vitalFields[0], 0), false);
});
test("pressure readings retain paired sessions and timestamps", () => {
  const rows = [67, 70].map((value, i) => ({
    id: String(i), day: "2026-12-15", measuredAt: "2026-12-15T0" + (8+i) + ":00:00Z",
    values: [{ field: vitalFields[0], value: 142-i*10 }, { field: vitalFields[1], value }], notes: "", revision: "x"
  }));
  const paired = pressureReadings(rows);
  assert.equal(paired.length, 2);
  assert.deepEqual(pressureAverage(paired, "2026-12-09"), { systolic: 137, diastolic: 68.5, count: 2 });
});

import { canonicalField, defaultMetric, latestMeasurements, ratioReading, ratios } from "../src/features/weight/bodyModel.ts";
test("legacy anatomy fields retain guidance and same-session ratios", () => {
  const fields = ["Height (cm)", "Shoulder circumference (cm)", "Waist (cm)", "Chest (cm)", "Hips (cm)"];
  const body = measurementProfiles(fields)[0];
  assert.equal(canonicalField("Waist (cm)"), "Waist circumference (cm)");
  assert.equal(body.steps.find(step => step.id === "Waist (cm)").illustration, "Waist circumference");
  assert.ok(body.groups.find(group => group.label === "Torso").fields.includes("Hips (cm)"));
  const rows = [{ day:"2026-12-13", values:[{field:fields[0],value:187},{field:fields[1],value:120},{field:fields[2],value:80}] },
    { day:"2026-11-13", values:[{field:fields[1],value:118}] }];
  assert.equal(ratioReading(rows[0], ratios[0]).value, 1.5);
  assert.equal(ratioReading(rows[1], ratios[0]), undefined);
  assert.equal(defaultMetric(fields, rows), fields[1]);
  assert.equal(latestMeasurements(fields, rows)[1].delta, 2);
  assert.equal(latestMeasurements(fields, rows)[2].delta, null);
});

test("Goal gaps respect a stable direction, ranges and missing goals", () => {
  assert.equal(weightTargetGap(78, null), null);
  assert.equal(weightTargetGap(78,85,null,"gain"),7);
  assert.equal(weightTargetGap(86,85,null,"gain"),0);
  assert.equal(weightTargetGap(90,85,null,"loss"),-5);
  assert.equal(weightTargetGap(84,85,null,"loss"),0);
  assert.equal(weightTargetGap(85,83,87,"maintain"),0);
  assert.equal(weightTargetGap(90,83,87,"maintain"),-3);
  assert.equal(weightGoalBoundary(90,83,87),87);
});

test("RENPHO fields have a separate composition profile and never enter guided tape measurements",()=>{
 const fields=["Height (cm)","Waist (cm)","RENPHO Body fat (%)","RENPHO BMI",...vitalFields];
 const profiles=measurementProfiles(fields);
 assert.deepEqual(profiles.map(p=>p.id),["body","vitals","renpho"]);
 assert.ok(!profiles[0].groups.flatMap(g=>g.fields).some(name=>name.startsWith("RENPHO ")));
 assert.deepEqual(profiles[2].groups[0].fields,["RENPHO Body fat (%)","RENPHO BMI"]);
 assert.equal(profileSteps(profiles[2],fields).length,0);
});
