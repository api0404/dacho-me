import test from "node:test";
import assert from "node:assert/strict";
const build = process.env.DACHO_TEST_BUILD_DIR || "../dist";
const { placesDateRange, historyLimit } = await import(
  build + "/src/domains/places/model.js"
);

test("relative Places ranges include today in the configured time zone", () => {
  const now = Date.parse("2026-03-31T22:30:00Z");
  const vienna = placesDateRange("Europe/Vienna", { lastDays: 28 }, now);
  assert.equal(vienna.from, "2026-03-05");
  assert.equal(vienna.to, "2026-04-01");
  assert.equal(vienna.end - vienna.start, 28 * 86400000 - 3600000);
  const utc = placesDateRange("UTC", { lastDays: 28 }, now);
  assert.equal(utc.from, "2026-03-04");
  assert.equal(utc.to, "2026-03-31");
  const tomorrow = placesDateRange("Europe/Vienna", { lastDays: 28 }, now + 86400000);
  assert.equal(tomorrow.from, "2026-03-06");
  assert.equal(tomorrow.to, "2026-04-02");
});

test("relative Places ranges reject mixed or excessive ranges and preserve fixed dates", () => {
  const now = Date.parse("2026-12-22T09:00:00Z");
  const today = placesDateRange("Europe/Vienna", { lastDays: 1 }, now);
  assert.equal(today.from, today.to);
  assert.equal(today.to, "2026-12-22");
  assert.equal(placesDateRange("Europe/Vienna", {}, now).from, today.from);
  const fixed = placesDateRange("Europe/Vienna", { from: "2026-11-25", to: "2026-12-22" }, now);
  assert.equal(fixed.from, "2026-11-25");
  assert.equal(fixed.to, "2026-12-22");
  assert.equal(placesDateRange("UTC", { lastDays: historyLimit }, now).to, today.to);
  for (const input of [
    { lastDays: 0 }, { lastDays: 1.5 }, { lastDays: historyLimit + 1 },
    { lastDays: 28, from: "2026-11-25" }, { lastDays: 28, to: "2026-12-22" },
  ]) assert.throws(() => placesDateRange("Europe/Vienna", input, now));
});
