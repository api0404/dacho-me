import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
const compiled = await build({ entryPoints: [new URL("../src/features/home/model.ts", import.meta.url).pathname], bundle: true, write: false, format: "esm", platform: "node" });
const { trainingOverview, weightOverview, recordedDuration, latestWorkoutPrompt } = await import("data:text/javascript;base64," + Buffer.from(compiled.outputFiles[0].text).toString("base64"));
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
  assert.doesNotMatch(result.prompt, /notion.so\/boostcamp-set/);
  assert.equal(latestWorkoutPrompt({ ...data, logError: "Unavailable" }), null);
});
