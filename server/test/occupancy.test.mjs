import { strict as assert } from "node:assert";
import { test } from "node:test";
import { currentHour, localHour, MySports, ProviderError, retryAt, todayHours, weeklyForecast }
  from "../dist/src/domains/occupancy/mysports.js";

import { recommendTraining } from "../dist/src/domains/occupancy/recommendations.js";

const current = {
  startTime: "2026-12-04T18:00:00.000+01:00[Europe/Vienna]",
  endTime: "2026-12-04T19:00:00.000+01:00[Europe/Vienna]",
  current: true, percentage: 64,
};
const now = Date.parse("2026-12-04T17:15:00Z");
const scope = { tenant: "gympod", external_id: "1215948360", time_zone: "Europe/Vienna" };

test("today requires current=true and verifies the slot against the receipt timestamp", () => {
  const parsed = todayHours([current, {
    ...current, current: false, percentage: 5,
    startTime: "2026-12-04T19:00:00.000+01:00[Europe/Vienna]",
    endTime: "2026-12-04T20:00:00.000+01:00[Europe/Vienna]",
  }]);
  assert.equal(currentHour(parsed, now).percentage, 64);
  assert.equal(currentHour(parsed, Date.parse("2026-12-04T18:00:00Z")), null);
  assert.throws(() => todayHours([{ ...current, startTime: "18:00" }]), ProviderError);
});

test("weekly snapshots target future local hours and handle the repeated DST hour", () => {
  const rows = weeklyForecast({ days: { FRIDAY: [
    { startTime: "18:00:00", percentage: 80 }, { startTime: "19:00:00", percentage: 20 },
  ] } }, now, Date.parse("2026-12-04T17:00:00Z"), scope.time_zone);
  assert.deepEqual(rows, [{ start: Date.parse("2026-12-04T18:00:00Z"), percentage: 20 }]);
  const dst = Date.parse("2026-10-24T23:15:00Z");
  const twice = weeklyForecast({ days: { SUNDAY: [{ startTime: "02:00:00", percentage: 16 }] } },
    dst, Date.parse("2026-10-24T23:00:00Z"), scope.time_zone);
  assert.deepEqual(twice.map(row => localHour(row.start, scope.time_zone).hour), [2, 2]);
  assert.notEqual(twice[0].start, twice[1].start);
});

test("gym advice favors going now or the first worthwhile quieter hour, within three hours", () => {
  const local = time => Date.parse("2026-12-07T" + time + ":00+01:00");
  const slots = [
    { start: local("18:00"), baseline: 62, provider: 10 },
    { start: local("19:00"), baseline: null, provider: 47 },
    { start: local("20:00"), baseline: 32, provider: null },
    { start: local("23:00"), baseline: 10, provider: null },
  ];
  const advise = (percentage, bedtime, forecasts = slots) =>
    recommendTraining(forecasts, percentage, local("17:00"), bedtime, scope.time_zone);
  assert.deepEqual(advise(32, "23:00"), { kind: "now" });
  assert.deepEqual(advise(70, "23:00"), { kind: "wait", start: local("19:00"), percentage: 47 });
  assert.deepEqual(advise(70, "20:00"), { kind: "busy" });
  assert.equal(advise(70, null, slots.slice(-1)), null);
  assert.deepEqual(advise(null, "23:00"), { kind: "forecast", start: local("20:00"), percentage: 32 });
  assert.deepEqual(recommendTraining([], 30, local("21:30"), "23:00", scope.time_zone), { kind: "now" });
  assert.deepEqual(recommendTraining([], 30, local("21:31"), "23:00", scope.time_zone), { kind: "bedtime" });
});

test("bedtime uses the gym clock and keeps after-midnight slots with the previous evening", () => {
  const now = Date.parse("2026-12-07T21:40:00Z");
  const start = Date.parse("2026-12-07T23:00:00Z");
  const slots = [{ start, baseline: 24, provider: null }];
  assert.deepEqual(recommendTraining(slots, 68, now, "01:30", scope.time_zone),
    { kind: "wait", start, percentage: 24 });
  assert.deepEqual(recommendTraining([], 68, start, "23:00", scope.time_zone), { kind: "bedtime" });
});

test("server login keeps the session cookie server-side and never follows a redirect", async () => {
  const calls = [];
  const provider = new MySports({}, async (url, init) => {
    calls.push({ url, init });
    if (url.endsWith("/login")) return new Response(null, { status: 204,
      headers: { "Set-Cookie": "SESSION=fixture; Path=/; Max-Age=600; HttpOnly; Secure" } });
    return Response.json([current]);
  });
  await provider.login("gympod", "fixture", "example");
  assert.equal(provider.hasSession, true);
  assert.deepEqual(await provider.utilization(scope, "v2/today"), [current]);
  assert.equal(calls[0].init.headers.has("Cookie"), false);
  assert.equal(calls[0].init.headers.get("X-Public-Facility-Group"),
    process.env.GYMPOD_PUBLIC_FACILITY_GROUP?.trim() || "BRANDEDAPP-A7719B0E9AF04A0EBDA5B35FB1E3AEE0");
  assert.equal(calls[0].init.headers.get("X-MS-Web-Context"), "");
  assert.equal(calls[0].init.headers.get("X-Nox-Web-Context"), "");
  assert.equal(calls[1].init.headers.get("Cookie"), "SESSION=fixture");
  assert.equal(calls[1].init.headers.has("Authorization"), false);
  assert.equal(calls[1].init.headers.get("X-Public-Facility-Group"), calls[0].init.headers.get("X-Public-Facility-Group"));
  const identity = encodeURIComponent(Buffer.from(`${scope.tenant}:${scope.external_id}`).toString("base64"));
  assert.equal(calls[1].init.headers.get("X-MS-Web-Context"), `/studio/${identity}`);
  assert.equal(calls[1].init.headers.get("X-Nox-Web-Context"), "v=1");
  assert.ok(calls.every(call => call.init.redirect === "manual"));
  assert.equal(retryAt("300", now), now + 300_000);
  assert.equal(retryAt("unrecognized", now), null);
});
