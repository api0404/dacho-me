import assert from "node:assert/strict";
import { test } from "node:test";
import { activityCalendar } from "../dist/src/domains/activity/model.js";
import { likelyStays, markLikely } from "../dist/src/domains/places/likely-stays.js";
import { placeDays } from "../dist/src/domains/places/day-history.js";
import { timeline } from "../dist/src/domains/places/timeline.js";
import { tripsFrom } from "../dist/src/domains/places/visits.js";

const minute = 60_000;
const calendar = activityCalendar("Europe/Vienna");
const first = "2026-02-02", second = "2026-02-03";
const midnight = calendar.startOfDay(first);
/** "1 08:30" is half past eight on the first day; day 0 is the day before. */
const at = (value) => {
  const [day, clock] = value.split(" "), [hour, min] = clock.split(":").map(Number);
  return midnight + ((Number(day) - 1) * 1440 + hour * 60 + min) * minute;
};
const visit = (zoneId, start, end, extra = {}) => ({
  zoneId, start: at(start), end: at(end), deviceId: "phone", method: "confirmed", open: false, reconstructed: [], ...extra });
const trip = (from, to, start, end) => ({ from, to, start: at(start), end: at(end), commute: false });
const part = (type, start, end, area, destination, extra = {}) => ({ type, start: at(start), end: at(end),
  ...(area && { area: { id: area, name: area, country: "AT" } }),
  ...(destination && { destination: { id: destination, name: destination, country: "AT" } }), ...extra });
const segment = (type, ...parts) => ({ standalone: true, type, start: parts[0].start, end: parts.at(-1).end, parts,
  ...(type === "unclassified" && { area: parts[0].area }),
  reconstructedMilliseconds: parts.reduce((sum, p) => sum + (p.reconstructed ? p.end - p.start : 0), 0) });
function build({ visits = [], trips = [], segments = [], events = [], likely = [], from = first, to = first, end = "3 00:00", ...rest }) {
  const start = at("0 00:00");
  return placeDays({ from, to, calendar, start, end: at(end), visits, trips, segments, likely,
    spans: markLikely(timeline(start, at(end), visits, trips, segments, events), likely),
    current: null, evidenceEnd: null, present: true, freshSince: at(end) - 360 * minute, filtered: false, ...rest });
}
const short = (item) => [item.kind, item.zoneId ?? item.area ?? [item.from ?? item.before, item.to ?? item.after].join(">"),
  Math.round((item.end - item.start) / minute)];

test("a day lists places newest first with the travel between them", () => {
  const [day] = build({
    visits: [visit("home", "0 18:00", "1 08:00"), visit("work", "1 08:20", "1 12:00"), visit("home", "1 12:20", "2 07:00")],
    trips: [trip("home", "work", "1 08:00", "1 08:20"), trip("work", "home", "1 12:00", "1 12:20")],
  });
  assert.equal(day.day, first);
  assert.deepEqual(day.items.map(short), [
    ["visit", "home", 18 * 60 + 40], ["travel", "work>home", 20], ["visit", "work", 220], ["travel", "home>work", 20]]);
  assert.equal(day.carry.zoneId, "home");
  assert.equal(day.carry.end, at("1 08:00"));
  assert.deepEqual(day.totals, { places: (1440 - 40) * minute, likely: 0, stops: 0, travel: 40 * minute, unclear: 0 });
  assert.equal(day.bar.reduce((sum, x) => sum + x.end - x.start, 0), 1440 * minute);
});

test("a night belongs to the evening it began, also when both days are listed", () => {
  const days = build({ to: second, visits: [visit("home", "1 20:00", "2 09:00")] });
  assert.deepEqual(days.map((day) => day.day), [second, first]);
  assert.equal(days[1].items[0].end, at("2 09:00"));
  assert.ok(days[0].items.every((item) => item.kind !== "visit"));
  assert.equal(days[0].carry.zoneId, "home");
  assert.equal(days[0].totals.places, 9 * 60 * minute);
});

test("noise is folded and nothing is claimed about long gaps", () => {
  const [day] = build({ visits: [
    visit("home", "0 18:00", "1 08:00"), visit("home", "1 08:03", "1 10:00"),
    visit("home", "1 12:00", "1 13:00"), visit("cafe", "1 13:04", "1 14:00"),
    visit("home", "1 14:40", "2 08:00")] });
  assert.deepEqual(day.items.map(short), [
    ["visit", "home", 17 * 60 + 20], ["unclear", "cafe>home", 40], ["visit", "cafe", 56],
    ["visit", "home", 60], ["unclear", "home>home", 120]]);
  assert.equal(day.items[1].whole, true);
  assert.equal(day.carry.end, at("1 10:00"), "A three-minute dropout does not split a stay");
});

test("time without evidence is separated from the drive around it", () => {
  const [day] = build({
    visits: [visit("home", "0 18:00", "1 08:00"), visit("lake", "1 12:00", "2 08:00")],
    segments: [
      segment("movement", part("movement", "1 08:03", "1 08:40", "Northtown", "Middletown")),
      segment("movement", part("movement", "1 08:47", "1 09:00", "Middletown", "Riverside")),
      segment("movement", part("movement", "1 11:30", "1 12:00", "Riverside", "Lakeside"))],
  });
  assert.deepEqual(day.items.map(short), [
    ["visit", "lake", 1200], ["travel", ">lake", 30], ["unclear", "home>lake", 150], ["travel", "home>", 60]]);
  const drive = day.items.at(-1);
  assert.deepEqual(drive.areas, ["Northtown", "Middletown", "Riverside"]);
  assert.equal(drive.approximate, true);
  assert.equal(drive.legs.length, 2);
  assert.equal(day.items[2].whole, undefined);
});

test("a named journey keeps the towns it passed", () => {
  const [day] = build({
    visits: [visit("home", "0 18:00", "1 08:00"), visit("lake", "1 09:00", "2 08:00")],
    trips: [trip("home", "lake", "1 08:00", "1 09:00")],
    segments: [segment("movement", part("movement", "1 08:05", "1 08:50", "Northtown", "Riverside"))],
  });
  assert.deepEqual(day.items.map(short), [["visit", "lake", 1380], ["travel", "home>lake", 60]]);
  assert.deepEqual(day.items[1].areas, ["Northtown", "Riverside"]);
  assert.equal(day.items[1].approximate, undefined);
});

test("a stop outside the saved places is listed, a traffic light is not", () => {
  const [day] = build({
    visits: [visit("home", "0 18:00", "1 08:00"), visit("home", "1 09:00", "2 08:00")],
    segments: [
      segment("movement", part("movement", "1 08:00", "1 08:10", "Northtown")),
      segment("unclassified", part("unclassified", "1 08:10", "1 08:14", "Northtown")),
      segment("movement", part("movement", "1 08:14", "1 08:20", "Northtown")),
      segment("unclassified", part("unclassified", "1 08:20", "1 08:45", "Northtown")),
      segment("movement", part("movement", "1 08:45", "1 09:00", "Northtown"))],
  });
  assert.deepEqual(day.items.map(short), [
    ["visit", "home", 1380], ["travel", ">home", 15], ["stop", "Northtown", 25], ["travel", "home>", 20]]);
  assert.equal(day.totals.stops, 29 * minute);
});

test("brief drift does not explain a long gap", () => {
  const [day] = build({
    visits: [visit("home", "0 18:00", "1 08:00"), visit("home", "1 11:00", "2 08:00")],
    segments: [segment("movement", part("movement", "1 09:00", "1 09:03", "Northtown"))],
  });
  assert.deepEqual(day.items.map(short), [["visit", "home", 1260], ["unclear", "home>home", 180]]);
  assert.equal(day.totals.travel, 3 * minute);
});

test("the current place is last seen, not left, and later time is not unclear", () => {
  const current = visit("home", "1 08:00", "1 12:00", { open: true });
  const [day] = build({ visits: [current], current, end: "1 12:30" });
  assert.equal(day.items[0].open, true);
  assert.equal(day.items[0].kind, "visit");
  assert.equal(day.bar.at(-1).type, "pending");
  assert.equal(day.bar.at(-1).zoneId, "home");
  assert.equal(day.totals.unclear, 8 * 60 * minute);
  const [left] = build({ visits: [{ ...current, open: false }], end: "1 14:00" });
  assert.deepEqual(left.items.map(short)[0], ["unclear", "home>", 120]);
  assert.equal(left.items[0].latest, true);
  const [past] = build({ visits: [{ ...current, open: false }], present: false });
  assert.equal(past.items[0].latest, undefined);
  assert.equal(past.items[0].continues, true);
});

test("an arrival without a second fix is the latest place", () => {
  const current = visit("cafe", "1 12:10", "1 12:10", { open: true });
  const [day] = build({ visits: [visit("home", "1 08:00", "1 12:00")], current, end: "1 12:20" });
  assert.deepEqual(day.items.map(short).slice(0, 2), [["visit", "cafe", 0], ["unclear", "home>cafe", 10]]);
  assert.equal(day.items[0].open, true);
});

test("a stay that outlasts the evidence read is not given an end", () => {
  const [day] = build({ visits: [visit("home", "1 08:00", "2 23:00")], evidenceEnd: at("2 23:00") });
  assert.equal(day.items[0].continues, true);
});

test("filters show matching places without calling the rest unclear", () => {
  const days = build({ to: second, filtered: true, visits: [visit("work", "1 08:20", "1 12:00")],
    trips: [trip("home", "work", "1 08:00", "1 08:20")] });
  assert.equal(days.length, 1, "Days without a match are left out");
  assert.deepEqual(days[0].items.map(short), [["visit", "work", 220], ["travel", "home>work", 20]]);
  assert.deepEqual(days[0].bar, []);
  assert.equal(days[0].totals.unclear, 0);
});

test("days with a clock change keep their real length", () => {
  const day = "2026-03-29", start = calendar.startOfDay("2026-03-28"), end = calendar.startOfDay("2026-03-31");
  const [change] = placeDays({ from: day, to: day, calendar, start, end, visits: [], trips: [], segments: [], likely: [],
    spans: timeline(start, end, [], []), current: null, evidenceEnd: null, filtered: false });
  assert.equal(change.end - change.start, 23 * 60 * minute);
  assert.equal(change.totals.unclear, 23 * 60 * minute);
});

test("a journey far slower than walking is marked as doubtful", () => {
  const zone = (id, lat, stamp) => ({ id, name: id, category: "Other", lat, lon: 14, radius: 100, enabled: true,
    commute: false, waypoint_stamp: stamp, waypoint_name: id });
  const zones = [zone("a", 48, 1), zone("b", 48.02, 2)]; // About 2.2 km apart.
  const travel = (minutes) => {
    const cross = (transition, stamp, target) => ({ id: stamp, device_id: "phone", kind: "transition", transition,
      stamp: stamp * minute, lat: null, lon: null, accuracy: null, region: target.id, waypoint_stamp: target.waypoint_stamp });
    const visits = [{ zoneId: "a", deviceId: "phone", start: 0, end: 10 * minute },
      { zoneId: "b", deviceId: "phone", start: (10 + minutes) * minute, end: (60 + minutes) * minute }];
    return tripsFrom(visits, new Map([["phone", [cross("leave", 10, zones[0]), cross("enter", 10 + minutes, zones[1])]]]), zones)[0];
  };
  assert.equal("doubtful" in travel(6), false);
  assert.equal("doubtful" in travel(35), false, "Walking there is plausible");
  assert.equal(travel(66).doubtful, true);
});

const flat = { id: "home", lat: 48, lon: 14, radius: 100 }, cafe = { id: "cafe", lat: 48.02, lon: 14, radius: 100 };
const fix = (when, lat = 48, extra = {}) => ({ id: at(when), device_id: "phone", kind: "location", stamp: at(when), lat, lon: 14, accuracy: 120, ...extra });
const crossing = (when, transition = "leave") => ({ ...fix(when), kind: "transition", transition, lat: null, lon: null, accuracy: null });
const stays = (events, { visits = [], travel = [], deleted = [], zones = [flat, cafe], bridge = 1440 * minute } = {}) =>
  likelyStays({ streams: new Map([["phone", events]]), visits, travel, deleted, zones, bridge })
    .map((x) => [x.zoneId, x.start, x.end, x.samples, ...(x.latest ? ["latest"] : [])]);
const evening = visit("home", "1 16:00", "1 16:40", { method: "inferred" });

test("weak locations that all fit one place make a likely stay after a visit", () => {
  assert.deepEqual(stays([fix("1 16:40"), fix("1 20:00", 48.001), fix("2 02:00", 48, { accuracy: null }), fix("2 08:00", 48.0015)], { visits: [evening] }),
    [["home", at("1 16:40"), at("2 08:00"), 3, "latest"]]);
  // 48.0015 is about 170 m away: too far for a precise fix, plausible for a weak one.
  assert.deepEqual(stays([fix("1 16:40"), fix("1 20:00", 48.0015, { accuracy: 20 })], { visits: [evening] }), []);
});

test("a likely stay ends with contradicting evidence", () => {
  const events = [fix("1 16:40"), fix("1 18:00"), fix("1 19:00", 48.02), fix("1 21:00", 48.02), fix("2 07:00", 48.5), fix("2 08:00")];
  assert.deepEqual(stays(events, { visits: [evening] }), [["home", at("1 16:40"), at("1 18:00"), 1], ["cafe", at("1 19:00"), at("1 21:00"), 2]]);
  assert.deepEqual(stays([fix("1 16:40"), fix("1 18:00"), fix("1 20:00")], { visits: [evening], deleted: [{ start: at("1 17:00"), end: at("1 17:10") }] }),
    [["home", at("1 18:00"), at("1 20:00"), 2, "latest"]]);
  assert.deepEqual(stays([fix("1 18:00"), fix("1 20:00")], { travel: [{ start: at("1 19:00"), end: at("1 19:30") }] }), []);
});

test("a recorded exit is not talked away by an old position or later fixes", () => {
  assert.deepEqual(stays([crossing("1 16:40"), { ...fix("1 16:40"), stamp: at("1 16:40") + 2000 }, fix("1 20:00")], { visits: [evening] }), []);
  assert.deepEqual(stays([fix("1 17:00"), crossing("1 17:30"), fix("1 19:00")], { visits: [evening] }), [["home", at("1 16:40"), at("1 17:00"), 1]]);
});

test("coarse, ambiguous or single locations claim nothing", () => {
  assert.deepEqual(stays([fix("1 18:00", 48, { accuracy: 900 }), fix("1 20:00", 48, { accuracy: 900 })], { visits: [evening] }), []);
  assert.deepEqual(stays([fix("1 18:00"), fix("1 20:00")], { zones: [flat, { ...flat, id: "neighbour" }] }), []);
  assert.deepEqual(stays([fix("1 18:00")]), []);
  assert.deepEqual(stays([]), []);
});

test("the gap between two stays at one place is likely only with a location in between", () => {
  const visits = [evening, visit("home", "1 20:00", "1 22:00")];
  assert.deepEqual(stays([fix("1 18:00")], { visits }), [["home", at("1 16:40"), at("1 20:00"), 1]]);
  assert.deepEqual(stays([fix("1 16:30"), fix("1 21:00")], { visits }), []);
});

test("a day with only weak locations still says where the night was", () => {
  const events = [fix("1 20:00"), fix("2 02:00"), fix("2 08:00")];
  const likely = likelyStays({ streams: new Map([["phone", events]]), visits: [evening], travel: [], deleted: [], zones: [flat], bridge: 1440 * minute });
  const [day] = build({ from: second, to: second, end: "2 09:00", visits: [evening], likely, events });
  assert.deepEqual(day.items, []);
  assert.equal(day.carry.kind, "likely");
  assert.equal(day.carry.open, true);
  assert.equal(day.carry.end, at("2 08:00"));
  assert.deepEqual(day.totals, { places: 0, likely: 480 * minute, stops: 0, travel: 0, unclear: 0 });
  assert.deepEqual(day.bar.map((x) => [x.type, x.zoneId]), [["likely", "home"], ["pending", "home"]]);
  const [stale] = build({ from: second, to: second, end: "2 20:00", visits: [evening], likely, events });
  assert.equal(stale.carry.open, undefined);
  assert.deepEqual(stale.items.map(short), [["unclear", "home>", 720]]);
});

test("marking likely time keeps every span's type and the total length", () => {
  const spans = [{ start: 0, end: 10, type: "known", zoneId: "a" }, { start: 10, end: 40, type: "uncertain", sampleCount: 2 },
    { start: 40, end: 50, type: "unknown" }, { start: 50, end: 60, type: "movement" }];
  const marked = markLikely(spans, [{ start: 20, end: 45, zoneId: "a", samples: 1 }]);
  assert.deepEqual(marked.map((x) => [x.start, x.end, x.type, x.likelyZoneId]), [[0, 10, "known", undefined], [10, 20, "uncertain", undefined],
    [20, 40, "uncertain", "a"], [40, 45, "uncertain", "a"], [45, 50, "unknown", undefined], [50, 60, "movement", undefined]]);
});
