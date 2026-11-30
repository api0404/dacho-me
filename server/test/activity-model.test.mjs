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


test("Fill Missing future zero hours are discarded without counting or creating days", () => {
  const capture = start + HOUR + 30 * 60_000;
  const batch = parseActivityBatch(payload({ capturedAt: timestamp(capture), samples: [
    timestamp(start) + "|25", timestamp(start + HOUR) + "|0",
    timestamp(start + 2 * HOUR) + "|0", timestamp(start + 24 * HOUR) + "|0",
  ].join("\n") }), capture);
  assert.equal(batch.count, 2);
  assert.equal(batch.days.size, 1);
  assert.deepEqual([...batch.days.get("2026-01-01")], [[timestamp(start), 25], [timestamp(start + HOUR), 0]]);
  const boundary = parseActivityBatch(payload({ capturedAt: timestamp(start + HOUR), samples: timestamp(start + HOUR) + "|0" }), start + HOUR);
  assert.equal(boundary.count, 0);
  assert.equal(boundary.days.size, 0);
});

test("future non-zero hours still reject the whole batch, including after future zero padding", () => {
  const capture = start + HOUR;
  for (const future of [capture, capture + HOUR, capture + 24 * HOUR]) {
    assert.throws(() => parseActivityBatch(payload({ capturedAt: timestamp(capture), samples:
      timestamp(future) + "|0\n" + timestamp(future) + "|1" }), capture), /outside the capture window/);
  }
});

test("future zero padding does not bypass alignment, timestamp, count, window or conflict validation", () => {
  const capture = start + HOUR;
  const parse = samples => parseActivityBatch(payload({ capturedAt: timestamp(capture), samples }), capture);
  assert.throws(() => parse(timestamp(start + HOUR + 1) + "|0"), /hourly bucket start/);
  assert.throws(() => parse("2026-02-30T00:00:00Z|0"), /ISO 8601/);
  for (const value of ["0.0", "-0", "-1", "100001", "abc"]) {
    assert.throws(() => parse(timestamp(start + 2 * HOUR) + "|" + value), /whole step count/);
  }
  assert.throws(() => parse(timestamp(start - HOUR) + "|0"), /outside the capture window/);
  assert.throws(() => parse(timestamp(start) + "|3\n" + timestamp(start) + "|4\n" + timestamp(capture) + "|0"), /conflicts/);
  assert.throws(() => parse(Array(9151).fill(timestamp(capture) + "|0").join("\n")), /Too many hourly samples/);
});


test("off-hour Health sample labels remain invalid; explicit hour labels preserve exact steps and DST offsets", () => {
  const capture = Date.parse("2026-11-30T22:32:00+01:00");
  const samples = Array.from({ length: 6 }, (_, hour) => `2026-11-23T0${hour}:00:00+01:00|0`);
  const document = { timezone: "Europe/Vienna", windowStart: "2026-11-23T00:00:00+01:00", capturedAt: timestamp(capture) };
  assert.throws(() => parseActivityBatch(payload({ ...document, samples: [...samples, "2026-11-23T06:17:23+01:00|175"].join("\n") }), capture), /Sample line 7 is not an hourly bucket start/);
  const batch = parseActivityBatch(payload({ ...document, samples: [...samples, "2026-11-23T06:00:00+01:00|175"].join("\n") }), capture);
  assert.equal(batch.days.get("2026-11-23").get("2026-11-23T05:00:00.000Z"), 175);
  const repeated = parseActivityBatch(payload({ timezone: "Europe/Vienna", windowStart: "2026-10-25T00:00:00+02:00", capturedAt: "2026-10-25T04:30:00+01:00", samples: "2026-10-25T02:00:00+02:00|123\n2026-10-25T02:00:00+01:00|456" }), capture);
  assert.equal(repeated.count, 2);
});
