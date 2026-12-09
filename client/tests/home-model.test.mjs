import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { defaultHomeLayout, restoreHomeLayout, homeReadNeeds } from "../src/features/home/layout.ts";
const compiled = await build({ entryPoints: [new URL("../src/features/home/model.ts", import.meta.url).pathname], bundle: true, write: false, format: "esm", platform: "node" });
const { trainingOverview, weightOverview, recordedDuration, latestWorkoutPrompt, progressPrompt, chatGPTPromptUrl, weeklyOverview, movementForDay } = await import("data:text/javascript;base64," + Buffer.from(compiled.outputFiles[0].text).toString("base64"));
test("Home keeps saved card order and appends cards missing from an older layout", () => {
  const layout = restoreHomeLayout([
    { id: "activity", width: "full", visible: false },
    { id: "retired" },
    { id: "activity", width: "half" },
    { id: "nutrition", width: "invalid" },
  ]);
  assert.deepEqual(layout.slice(0, 2), [
    { id: "activity", label: "Movement", width: "full", visible: false },
    { id: "nutrition", label: "Nutrition", width: "full", visible: true },
  ]);
  assert.deepEqual(layout.slice(2), defaultHomeLayout.filter(({ id }) => id !== "activity" && id !== "nutrition"));
});

test("Home only labels rest days when a real weekly schedule is available", () => {
  const data = { sessions: [], program: { days: [{ name: "Limbs A", weekday: "Mittwoch" }] }, planError: null, logError: null };
  const view = trainingOverview(data, "2026-11-30");
  assert.equal(view.rest, true);
  assert.deepEqual(view.next, { name: "Limbs A", day: "2026-12-02" });
  assert.equal(trainingOverview({ ...data, program: { days: [] } }, "2026-11-30").rest, false);
  assert.equal(trainingOverview({ ...data, logError: "Unavailable" }, "2026-11-30").rest, false);
  assert.equal(recordedDuration([{ durationSeconds: 5633 }, { durationSeconds: null }]), null);
  assert.equal(recordedDuration([{ durationSeconds: 5633 }]), 5633);
});
test("Home weight summaries exclude future measurements and do not invent projections", () => {
  const measurement = (day, kg) => ({ day, kg, time: "", recordedAt: day });
  const view = weightOverview([measurement("2026-11-29", 76.8), measurement("2026-12-01", 80)], "2026-11-30", 82);
  assert.equal(view.latest.kg, 76.8);
  assert.equal(view.projectedDay, null);
});

test("workout prompt selects the latest saved session and uses Notion page IDs, not Boostcamp set IDs", () => {
  const pageId = "12345678-1234-1234-1234-123456789abc";
  const session = (day, title) => ({ id: "workout:" + title, day, title, exercises: [{ sets: [{ id: "boostcamp-set", pageId }] }] });
  const data = { connected: true, logSource: "log-source", planSource: "plan-source", sessions: [session("2026-11-28", "Old"), session("2026-11-30", "Latest")] };
  const result = latestWorkoutPrompt(data);
  assert.equal(result.session.title, "Latest");
  assert.match(result.prompt, /https:\/\/www.notion.so\/12345678123412341234123456789abc/);
  assert.match(result.prompt, /log-source/);
  assert.doesNotMatch(result.prompt, /notion.so\/boostcamp-set|workout:Latest|Aufgezeichnete Dauer/);
  assert.equal(latestWorkoutPrompt({ ...data, logError: "Unavailable" }), null);
});

test("progress prompts include only source references and analysis instructions", () => {
  const prompt = progressPrompt("2026-12-01", { nutritionDaily: "daily-id", weight: "weight-id", activity: "steps-id", trainingLog: "training-id" });
  assert.match(prompt, /2026-11-03 bis 2026-11-30/);
  for (const id of ["daily-id", "weight-id", "steps-id", "training-id"]) assert.ok(prompt.includes(id));
  assert.equal(progressPrompt("2026-12-01", {}), null);
  const url = new URL(chatGPTPromptUrl(prompt));
  assert.equal(url.origin, "https://chatgpt.com");
  assert.equal(url.searchParams.get("q"), prompt);
  assert.equal(chatGPTPromptUrl("x".repeat(8000)), "https://chatgpt.com/");
});

test("weekly summary uses closed ISO weeks, completed days and daily weight medians", () => {
  const food = (day, kcal, completeness = "Vollständig") => ({ day, count: 1, completeness, totals: { kcal } });
  const activity = (day, steps, complete = true) => ({ day, steps, buckets: [{ complete, steps }] });
  const weights = [76, 80, 78].map((kg, i) => ({ day: i < 2 ? "2026-11-23" : "2026-11-24", kg }));
  const rows = weeklyOverview("2026-12-01", [food("2026-11-23", 3000), food("2026-11-24", 3200), food("2026-11-25", 200, "Unvollständig"), food("2026-12-01", 9999)], [activity("2026-11-23", 8000), activity("2026-11-24", 9000), activity("2026-11-25", 1000, false)], weights, [{ day: "2026-11-24", durationSeconds: 15120 }]);
  assert.deepEqual([rows[0].year, rows[0].week, rows[0].start, rows[0].end], [2026, 48, "2026-11-23", "2026-11-29"]);
  assert.deepEqual([rows[0].kcal, rows[0].steps, rows[0].kg, rows[0].seconds], [3100, 8500, 78, 15120]);
  assert.deepEqual([rows[0].foodDays, rows[0].stepDays, rows[0].weightDays], [2, 2, 2]);
  assert.equal(rows[1].kcal, null);
  assert.equal(rows[1].seconds, 0);
  assert.equal(weeklyOverview("2026-12-01", [], [], [], undefined)[0].seconds, null);
  assert.equal(weeklyOverview("2026-12-01", [], [], [], [{ day: "2026-11-24", durationSeconds: null }])[0].seconds, null);
  const boundary = weeklyOverview("2021-01-04", [], [], [], []);
  assert.deepEqual([boundary[0].year, boundary[0].week], [2020, 53]);
});

test("workout markers use recorded timestamps and preserve point events", async () => {
  const built = await build({ entryPoints: [new URL("../src/features/activity/model.ts", import.meta.url).pathname], bundle: true, write: false, format: "esm", platform: "node" });
  const { workoutMarkers } = await import("data:text/javascript;base64," + Buffer.from(built.outputFiles[0].text).toString("base64"));
  const bucket = { start: "2026-11-30T10:00:00Z", end: "2026-11-30T11:00:00Z" };
  const session = { id: "known", startedAt: "2026-11-30T10:15:00Z", completedAt: "2026-11-30T10:45:00Z" };
  assert.deepEqual(workoutMarkers([session], bucket).map(({from,to,point}) => [from,to,point]), [[.25,.75,false]]);
  assert.deepEqual(workoutMarkers([{ ...session, completedAt: null, durationSeconds: 3600 }], bucket).map(({from,to,point}) => [from,to,point]), [[.25,.25,true]]);
  assert.deepEqual(workoutMarkers([{ id: "day-only", day: "2026-11-30", durationSeconds: 3600 }], bucket), []);
  assert.deepEqual(workoutMarkers([{ ...session, startedAt: bucket.end, completedAt: "2026-11-30T12:00:00Z" }], bucket), []);
});

test("legacy settings destinations resolve before mounting workspace modules", async () => {
  const built = await build({ entryPoints: [new URL("../src/shared/settings.ts", import.meta.url).pathname], bundle: true, write: false, format: "esm", platform: "node" });
  const { canonicalSettings } = await import("data:text/javascript;base64," + Buffer.from(built.outputFiles[0].text).toString("base64"));
  for (const [legacy, target] of [["/files#api-keys", "/more?settings=integrations"], ["/account#integrations", "/more?settings=integrations"], ["/training#activity-settings", "/more?settings=apple-health"], ["/training#training-notion", "/more?settings=activity&advanced=databases#training-notion"]]) {
    const result = canonicalSettings(new URL(legacy, "https://app.dacho.me"));
    assert.equal(result.pathname + result.search + result.hash, target);
  }
});

test('Home weight uses actual measurement dates, a guarded seven-day average, and historical movement labels',()=>{
 const rows=[['2026-11-01',75],['2026-11-02',76],['2026-11-30',77]].map(([day,kg])=>({day,kg,time:'',recordedAt:day,id:day}));
 const view=weightOverview(rows,'2026-11-30',82);
 const x=view.sparkline.split(' ').map(point=>Number(point.split(',')[0]));
 assert.ok(x[1]-x[0] < (x[2]-x[1])/20,'one day does not occupy the same space as twenty-eight days');
 assert.equal(view.average,null,'one recent measurement does not become a seven-day average');
 const dense=weightOverview(['2026-11-28','2026-11-29','2026-11-30'].map(day=>({...rows[0],day,kg:77})),'2026-11-30',82);
 assert.equal(dense.average,77);assert.equal(dense.gap,5);assert.equal(dense.averageDays,3);
});

test('Home labels historical movement and never replaces an unobserved day with zero steps',()=>{
 const recorded={day:'2026-11-30',steps:6202,buckets:[{steps:6202,complete:true}]};
 const missing={day:'2026-12-01',steps:0,buckets:[{steps:null,complete:false}]};
 const latest=movementForDay([recorded,missing],'2026-12-01');
 assert.equal(latest.day.day,'2026-11-30');assert.equal(latest.historical,true);
 assert.equal(movementForDay([recorded],'2026-11-29').day,undefined);
 const zero={...recorded,day:'2026-12-01',steps:0,buckets:[{steps:0,complete:true}]};
 assert.equal(movementForDay([recorded,zero],'2026-12-01').historical,false);
});

test("Home reads only visible-card dependencies and preserves shared sources", () => {
  const available = { nutrition: true, weight: true, training: true };
  const only = (...ids) => defaultHomeLayout.map(card => ({ ...card, visible: ids.includes(card.id) }));
  assert.ok(Object.values(homeReadNeeds(only("gym", "goals"), available)).every(value => !value));
  const actions = homeReadNeeds(only("actions"), available);
  assert.equal(actions.nutritionSettings, true);
  assert.equal(actions.nutritionDay, false);
  assert.equal(actions.nutritionHistory, false);
  assert.equal(actions.weightSettings, true);
  assert.equal(actions.weightHistory, false);
  assert.equal(actions.activityHistory, false);
  assert.equal(actions.activitySource, true);
  assert.equal(actions.training, true);
  const weeks = homeReadNeeds(only("weeks"), available);
  assert.equal(weeks.nutritionHistory, true);
  assert.equal(weeks.nutritionDay, false);
  assert.equal(weeks.weightHistory, true);
  assert.equal(weeks.training, true);
  assert.equal(weeks.activityHistory, true);
  assert.ok(Object.values(homeReadNeeds(only("weeks", "actions"), { nutrition: false, weight: false, training: false })).every(value => !value));
});

 test("Home exposes the plotted daily medians, including a single observation", () => {
  const rows = [75, 79, 81].map((kg, i) => ({ day: i === 2 ? "2026-12-03" : "2026-12-01", kg, time: "", recordedAt: "" }));
  const view = weightOverview(rows, "2026-12-03");
  assert.deepEqual(view.sparklinePoints.map(({ day, kg }) => ({ day, kg })), [{ day: "2026-12-01", kg: 77 }, { day: "2026-12-03", kg: 81 }]);
  assert.equal(view.sparkline, view.sparklinePoints.map(point => point.x + "," + point.y).join(" "));
  assert.equal(weightOverview(rows.slice(0,1), "2026-12-03").sparklinePoints[0].x, 110);
});
