import assert from "node:assert/strict";
import test from "node:test";
import {
  categoryFor, filterTimeline, groupByHour, mergeSpans, noTimelineFilters, rulesByCategory, withRule, withoutRule,
} from "../src/features/digital-activity/activity-model.ts";

const at = (time) => Date.parse("2026-10-25T" + time + "Z");
const span = (start, end, more = {}) => ({ device: "a", start: at(start), end: at(end), state: "active", app: "code", domain: null, ...more });

test("exact rules win over suffix rules and replace the same name", () => {
  const rules = [
    { kind: "domain_suffix", pattern: "example.com", category: "Web" },
    { kind: "domain", pattern: "docs.example.com", category: "Education" },
    { kind: "app", pattern: "Code.exe", category: "Work" },
  ];
  assert.equal(categoryFor(rules, "brave", "docs.example.com"), "Education");
  assert.equal(categoryFor(rules, "brave", "a.example.com"), "Web");
  assert.equal(categoryFor(rules, "brave", "notexample.com"), "Browser");
  assert.equal(categoryFor(rules, "code", null), "Work");
  assert.equal(categoryFor([], "code", null), "Development");
  const updated = withRule(rules, { kind: "app", pattern: "CODE.exe", category: "Play" });
  assert.deepEqual(updated, [{ kind: "app", pattern: "code", category: "Play" }, rules[0], rules[1]]);
});

test("adjacent equal intervals merge without changing the report", () => {
  const lanes = [span("10:05:00", "10:10:00"), span("10:00:00", "10:05:00"), span("10:10:00", "10:11:00", { app: "brave" })];
  const merged = mergeSpans(lanes);
  assert.deepEqual(merged.map((item) => [item.app, item.end - item.start]), [["brave", 60000], ["code", 600000]]);
  assert.equal(lanes[1].end, at("10:05:00"));
});

test("short uncertain intervals are hidden and filters need an identity", () => {
  const short = span("10:00:00", "10:00:05", { state: "unknown", app: null, reason: "window_missing" });
  const inferred = span("10:01:00", "10:01:05", { state: "unknown", inferred: true });
  const spans = [short, inferred, span("11:00:00", "11:05:00", { state: "afk" })];
  const filters = noTimelineFilters();
  assert.deepEqual(filterTimeline(spans, [], filters), [inferred, spans[2]]);
  assert.equal(filterTimeline(spans, [], { ...filters, shortUncertain: true }).length, 3);
  assert.deepEqual(filterTimeline(spans, [], { ...filters, app: "code" }), [inferred]);
});

test("the repeated hour of a clock change stays separate and totals ignore the limit", () => {
  const spans = [span("01:30:00", "01:40:00"), span("01:10:00", "01:20:00"), span("00:30:00", "00:40:00")];
  const groups = groupByHour(spans, "Europe/Vienna", 1);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].active, 1200000);
  assert.equal(groups[0].spans.length, 1);
  assert.deepEqual(groupByHour(spans, "Europe/Vienna", 9).map((group) => group.label), ["02:00 · GMT+1", "02:00 · GMT+2"]);
});

test("a subdomain rule stays ahead of a rule for its whole domain", () => {
  const docs = { kind: "domain_suffix", pattern: "docs.example.com", category: "Reading" };
  const all = { kind: "domain_suffix", pattern: "example.com", category: "Browsing" };
  const app = { kind: "app", pattern: "code", category: "Reading" };
  for (const rules of [withRule(withRule([app], docs), all), withRule(withRule([app], all), docs)]) {
    assert.equal(categoryFor(rules, "chrome", "docs.example.com"), "Reading");
    assert.equal(categoryFor(rules, "chrome", "www.example.com"), "Browsing");
  }
  assert.deepEqual(withoutRule([docs, all], { ...docs, category: "Other" }), [all]);
  assert.deepEqual(rulesByCategory([docs, all, app]).map(group => [group.category, group.rules.map(rule => rule.pattern)]),
    [["Browsing", ["example.com"]], ["Reading", ["code", "docs.example.com"]]]);
});
