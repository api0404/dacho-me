import assert from "node:assert/strict";
import test from "node:test";
import { carryText, daySummary, dayTitle, entryFor, evidenceText, hasContent, legLabel, likelyEvidence } from "../src/features/places/day-history.ts";

const minute = 60_000, start = Date.parse("2026-04-13T22:00:00Z"), hour = 60 * minute;
const day = { day: "2026-04-14", start, end: start + 24 * hour, items: [], bar: [], carry: null, totals: {} };
const names = { home: ["Garden Flat", "Home"], work: ["Example Office", "Work"] };
const wording = { timezone: "Europe/Vienna", locale: "en-GB", zone: (id) => ({ name: names[id][0], category: names[id][1] }) };
const range = (from, length) => ({ start: start + from * hour, end: start + (from + length) * hour });
const visit = (from, length, extra) => ({ kind: "visit", zoneId: "home", method: "confirmed", reconstructed: 0, ...range(from, length), ...extra });
const travel = (length, extra) => ({ kind: "travel", areas: [], legs: [], ...range(8, length), ...extra });
const text = (item) => { const entry = entryFor(item, day, wording); return [entry.title, entry.text].filter(Boolean).join(" | "); };

test("stays say how long, until when and how sure that is", () => {
  assert.equal(text(visit(8, 2)), "Garden Flat | Home · 2h 0m");
  assert.equal(text(visit(20, 12)), "Garden Flat | Home · 12h 0m, until Wed 08:00");
  assert.equal(text(visit(8, 2, { open: true })), "Garden Flat | Home · 2h 0m, last seen 10:00");
  assert.equal(text(visit(8, 0, { open: true })), "Garden Flat | Home · Just arrived, waiting for another location");
  assert.equal(text(visit(8, 2, { reconstructed: hour })), "Garden Flat | Home · about 2h 0m");
  assert.equal(text(visit(8, 2, { reconstructed: 5 * minute })), "Garden Flat | Home · 2h 0m");
  assert.equal(text(visit(8, 30, { continues: true })), "Garden Flat | Home · more than 30h 0m");
});

test("short trips are connections, long ones name both ends", () => {
  const short = entryFor(travel(0.2, { from: "home", to: "work", areas: ["A", "B"] }), day, wording);
  assert.deepEqual(short, { layout: "connection", text: "12m travel" });
  assert.equal(text(travel(0.2, { from: "home", to: "home", areas: ["A", "B"] })), "12m out in B");
  assert.equal(text(travel(0.2, { from: "home", to: "home" })), "12m out");
  assert.equal(text(travel(2, { from: "home", to: "work", areas: ["A", "B", "C"] })), "Garden Flat → Example Office | 2h 0m · via B");
  assert.equal(text(travel(2, { from: "home", to: "work", areas: ["A", "B", "C", "D", "E", "F"], approximate: true })),
    "Garden Flat → Example Office | 2h 0m · approximate · via B, C, D and more");
  assert.equal(text(travel(2, { from: "home", to: "home", areas: ["A", "B"] })), "Out from Garden Flat and back | 2h 0m · via B");
  assert.equal(text(travel(2, { from: "home", areas: ["A", "B"] })), "From Garden Flat | 2h 0m · via B");
  assert.equal(text(travel(2, { areas: ["A", "B", "C"] })), "A → C | 2h 0m · via B");
  assert.equal(text(travel(2)), "Travel | 2h 0m");
});

test("gaps say what surrounds them, not what happened", () => {
  const gap = (length, extra) => ({ kind: "unclear", samples: 0, ...range(8, length), ...extra });
  assert.deepEqual(entryFor(gap(0.4), day, wording), { layout: "connection", text: "24m unclear" });
  assert.equal(text(gap(2, { before: "home", after: "home" })), "Unclear · 2h 0m | At Garden Flat before and after");
  assert.equal(text(gap(2, { before: "home", after: "work", whole: true })),
    "Unclear · 2h 0m | On the way from Garden Flat to Example Office, maybe with a stop");
  assert.equal(text(gap(2, { before: "home", after: "work" })), "Unclear · 2h 0m | Between Garden Flat and Example Office");
  assert.equal(text(gap(30, { before: "home", continues: true })), "Unclear · more than 30h 0m | After Garden Flat");
  assert.equal(text(gap(2, { before: "home", latest: true })), "Unclear · 2h 0m | No newer location since Garden Flat");
});

test("weak locations name a place without claiming a visit", () => {
  const likely = (from, length, extra) => ({ kind: "likely", zoneId: "home", samples: 3, ...range(from, length), ...extra });
  assert.equal(text(likely(8, 2)), "Probably at Garden Flat | 2h 0m");
  assert.equal(text(likely(20, 12)), "Probably at Garden Flat | 12h 0m, until Wed 08:00");
  assert.equal(text(likely(8, 2, { open: true })), "Probably at Garden Flat | 2h 0m, last location 10:00");
  assert.deepEqual(entryFor(likely(8, 0.4), day, wording), { layout: "connection", text: "24m probably here" });
  assert.equal(entryFor(likely(8, 0.4, { open: true }), day, wording).layout, "row");
  const carry = (item) => carryText({ ...day, carry: item }, wording);
  assert.equal(carry(likely(-3, 11, { open: true })), "Probably still at Garden Flat, last location 08:00");
  assert.equal(carry(likely(-3, 11)), "Probably at Garden Flat until 08:00");
  assert.equal(carry(likely(-3, 40)), "Probably at Garden Flat all day");
  assert.match(likelyEvidence(likely(8, 2, { samples: 1 })), /^1 location fits this place/);
  assert.match(likelyEvidence(likely(8, 2)), /^3 locations fit this place/);
  assert.equal(daySummary({ ...day, totals: { places: hour, likely: 8 * hour, stops: 0, travel: 0, unclear: 0 } }), "At places 1h 0m · Probably 8h 0m");
});

test("a day without a known place keeps the last one and never denies received locations", () => {
  const gap = (extra) => ({ kind: "unclear", samples: 0, whole: true, latest: true, ...range(-5.5, 20), ...extra });
  const carry = (item) => carryText({ ...day, carry: item }, wording);
  assert.equal(carry(gap({ before: "home", samples: 11 })),
    "Last at Garden Flat until Mon 18:30. Since then: 11 locations received, not enough to tell where you were");
  assert.equal(carry(gap({ before: "home" })), "Last at Garden Flat until Mon 18:30. Since then: no location data");
  assert.equal(carry(gap({ samples: 1 })), "1 location received, not enough to tell where you were");
  assert.equal(evidenceText(gap()), "No location data");
  const shown = (carry) => hasContent({ ...day, carry });
  assert.deepEqual([gap({ before: "home" }), gap({ samples: 1 }), gap(), null].map(shown), [true, true, false, false]);
});

test("the start of a day continues the evening before", () => {
  const carry = (item) => carryText({ ...day, carry: item }, wording);
  assert.equal(carry(null), "");
  assert.equal(carry(visit(-3, 11)), "Overnight at Garden Flat, until 08:00");
  assert.equal(carry(visit(-3, 18)), "At Garden Flat until 15:00");
  assert.equal(carry(visit(-3, 40)), "At Garden Flat all day");
  assert.equal(carry(visit(-3, 11, { open: true })), "Still at Garden Flat, last seen 08:00");
  assert.equal(carry({ kind: "stop", area: "Riverside", ...range(-3, 5) }), "Overnight at an unnamed place in Riverside, until 02:00");
  assert.equal(carry({ kind: "unclear", samples: 0, ...range(-3, 5) }), "Unclear until 02:00");
  assert.equal(carry({ kind: "unclear", samples: 0, ...range(-3, 50) }), "No location data");
  assert.equal(carry(travel(0, range(-1, 2))), "On the way until 01:00");
});

test("headings and legs use plain words", () => {
  assert.equal(dayTitle("2026-04-14", "2026-04-14", "en-GB"), "Today, 14 April");
  assert.equal(dayTitle("2026-04-13", "2026-04-14", "en-GB"), "Monday 13 April");
  assert.equal(legLabel({ type: "movement", area: "A", destination: "B" }), "A → B");
  assert.equal(legLabel({ type: "movement", area: "A" }), "Within A");
  assert.equal(legLabel({ type: "movement" }), "On the way");
  assert.equal(legLabel({ type: "uncertain" }), "Locations too inaccurate");
});
