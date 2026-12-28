import test from "node:test";
import assert from "node:assert/strict";
const build = process.env.DACHO_TEST_BUILD_DIR || "../dist";
const { placesDateRange, historyLimit, overviewZones, nightsByZone } = await import(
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

test("selected overview zones preserve parameter order and zero recorded visits", () => {
  const zones = [
    { id: "a", name: "First", category: "Home", enabled: true },
    { id: "b", name: "Second", category: "Work", enabled: true },
    { id: "c", name: "Other", category: "Other", enabled: true },
  ];
  const visits = [
    { id: "c", name: "Other", category: "Other", count: 1, duration: 999, average: 999 },
    { id: "b", name: "Second", category: "Work", count: 2, duration: 40, average: 20 },
  ];
  assert.deepEqual(overviewZones(visits, { names: ["First", "Second"], zones }, new Map([["b", 3]])), [
    { name: "First", category: "Home", count: 0, duration: 0, average: null, nights: 0 },
    { name: "Second", category: "Work", count: 2, duration: 40, average: 20, nights: 3 },
  ]);
  assert.deepEqual(overviewZones(visits, { names: ["Second", "First"], zones }).map(z => z.name), ["Second", "First"]);
  assert.deepEqual(overviewZones(visits).map(z => z.name), ["Other", "Second"]);
  assert.throws(() => overviewZones(visits, { names: ["First", "Missing"], zones }));
  assert.throws(() => overviewZones(visits, { names: ["First", "First"], zones }));
  assert.throws(() => overviewZones(visits, { names: ["First"], zones: [...zones, { ...zones[0], id: "duplicate" }] }));
  assert.throws(() => overviewZones(visits, { names: ["First"], zones: [{ ...zones[0], enabled: false }] }));
});

test("nights belong to the zone holding most of 00:00 to 06:00", () => {
  const visit = (zoneId, start, end) => ({ zoneId, start: Date.parse(start), end: Date.parse(end) });
  const visits = [
    visit("a", "2026-12-20T17:00:00+01:00", "2026-12-21T07:00:00+01:00"),
    // Out late, then home: the later place wins.
    visit("b", "2026-12-21T20:00:00+01:00", "2026-12-22T01:30:00+01:00"),
    visit("a", "2026-12-22T01:45:00+01:00", "2026-12-22T09:00:00+01:00"),
    // An interrupted stay adds up.
    visit("b", "2026-12-23T00:00:00+01:00", "2026-12-23T02:00:00+01:00"),
    visit("b", "2026-12-23T03:00:00+01:00", "2026-12-23T05:00:00+01:00"),
    // Too little evidence for either place.
    visit("a", "2026-12-24T00:00:00+01:00", "2026-12-24T03:00:00+01:00"),
    visit("b", "2026-12-24T03:00:00+01:00", "2026-12-24T06:00:00+01:00"),
    visit("a", "2026-12-24T22:00:00+01:00", "2026-12-25T05:00:00+01:00"),
  ];
  const count = (now) => Object.fromEntries(
    nightsByZone(visits, "Europe/Vienna", "2026-12-20", "2026-12-25", Date.parse(now)));
  assert.deepEqual(count("2026-12-25T06:00:00+01:00"), { a: 3, b: 1 });
  assert.deepEqual(count("2026-12-25T05:59:00+01:00"), { a: 2, b: 1 }, "a running night is not counted");
});

test("nights use local clock time when the clocks change", () => {
  const now = Date.parse("2026-11-01T00:00:00Z");
  const night = (day, start, end) => nightsByZone(
    [{ zoneId: "a", start: Date.parse(start), end: Date.parse(end) }], "Europe/Vienna", day, day, now).get("a") ?? 0;
  // 00:00 to 06:00 lasts five hours in March and seven in October.
  assert.equal(night("2026-03-29", "2026-03-29T00:00:00+01:00", "2026-03-29T04:00:00+02:00"), 1);
  assert.equal(night("2026-03-29", "2026-03-29T00:00:00+01:00", "2026-03-29T03:15:00+02:00"), 0);
  assert.equal(night("2026-10-25", "2026-10-25T00:00:00+02:00", "2026-10-25T02:15:00+01:00"), 0);
  assert.equal(night("2026-10-25", "2026-10-25T00:00:00+02:00", "2026-10-25T03:00:00+01:00"), 1);
});
