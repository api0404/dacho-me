import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
const compiled = await build({ entryPoints: [new URL("../src/features/home/model.ts", import.meta.url).pathname], bundle: true, write: false, format: "esm", platform: "node" });
const { trainingOverview, weightOverview, recordedDuration } = await import("data:text/javascript;base64," + Buffer.from(compiled.outputFiles[0].text).toString("base64"));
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
