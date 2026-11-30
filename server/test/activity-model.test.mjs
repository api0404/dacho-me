import assert from "node:assert/strict";
import test from "node:test";

const build = process.env.DACHO_TEST_BUILD_DIR || "../dist";
const { parseActivityBatch, maxBackfill, HOUR, activityCalendar } = await import(build + "/src/domains/activity/model.js");
const start = Date.UTC(2026, 0, 1);
const end = Date.UTC(2027, 0, 1);
const timestamp = at => new Date(at).toISOString();
const payload = (overrides = {}) => ({
  version: 1, source: "apple_health", device: "iphone", timezone: "UTC",
  windowStart: timestamp(start), capturedAt: timestamp(end), samples: "",
  ...overrides,
});

test("Activity accepts a full year of hourly data without changing the Shortcut contract", () => {
  const count = 365 * 24;
  const samples = Array.from({ length: count }, (_, hour) => timestamp(start + hour * HOUR) + "|123").join("\n");
  assert.ok(samples.length > 64 * 1024);
  const batch = parseActivityBatch(payload({ samples }), end);
  assert.equal(maxBackfill, 365);
  assert.equal(batch.count, count);
  assert.equal(batch.days.size, 365);
  assert.equal(batch.days.get("2026-01-01").get(timestamp(start)), 123);
});

test("Activity still rejects excessive historical windows and oversized text", () => {
  assert.throws(() => parseActivityBatch(payload({ windowStart: timestamp(start - 24 * HOUR) }), end), /365 calendar days/);
  assert.throws(() => parseActivityBatch(payload({ samples: "x".repeat(400001) }), end), /one line of text/);
});

test("Vienna hourly buckets preserve both daylight-saving transitions", () => {
  const { buckets } = activityCalendar("Europe/Vienna");
  assert.equal(buckets("2026-03-29").size, 23);
  assert.equal(buckets("2026-10-25").size, 25);
});
