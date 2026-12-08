import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const src = fileURLToPath(new URL("../src/", import.meta.url));
function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(path);
    else if (/\.(vue|tsx?|jsx?|html)$/.test(entry.name)) yield path;
  }
}
test("native date and time inputs belong to shared date controls", () => {
  const violations = [];
  const allowed = new Map([
    ["shared/DatePicker.vue", "date"],
    ["shared/TimePicker.vue", "time"],
  ]);
  const seen = new Set();
  for (const file of walk(src)) {
    const path = relative(src, file).replaceAll("\\", "/");
    const code = readFileSync(file, "utf8");
    for (const match of code.matchAll(/<input\b[^>]*\btype\s*=\s*["'](date|time|datetime-local|month|week)["']/gi)) {
      if (allowed.get(path) !== match[1] || seen.has(path)) violations.push(path + ": " + match[1]);
      seen.add(path);
    }
    if (/\bDateFilter\b/.test(code)) violations.push(path + ": legacy DateFilter");
  }
  assert.deepEqual(violations, []);
  assert.deepEqual([...seen].sort(), [...allowed.keys()].sort());
});
