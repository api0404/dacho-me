import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { formatDuration } from "../src/shared/format.ts";
const compiled = await build({
  entryPoints: [
    new URL(
      "../src/features/digital-activity/report-format.ts",
      import.meta.url,
    ).pathname,
  ],
  bundle: true,
  write: false,
  format: "esm",
  platform: "node",
});
const { distinctColors } = await import(
  "data:text/javascript;base64," +
    Buffer.from(compiled.outputFiles[0].text).toString("base64")
);

test("durations share one compact format and keep missing values apart from zero", () => {
  assert.equal(formatDuration(null), "—");
  assert.equal(formatDuration(0), "0m");
  assert.equal(formatDuration(0.4), "<1s");
  assert.equal(formatDuration(45), "45s");
  assert.equal(formatDuration(56 * 60), "56m");
  assert.equal(formatDuration(5633), "1h 34m");
  assert.equal(formatDuration(3600), "1h 0m");
  assert.equal(formatDuration(3599), "1h 0m");
});

test("listed categories get different colours, whatever their order", () => {
  const names = [
    "Development",
    "Entertainment",
    "Communication",
    "Education",
    "Uncategorized",
    "Gaming",
    "Browser",
    "Music",
  ];
  const colors = distinctColors(names);
  assert.equal(new Set(colors.values()).size, names.length);
  assert.deepEqual(distinctColors([...names].reverse()), colors);
  assert.equal(
    distinctColors(Array.from({ length: 15 }, (_, i) => "App " + i)).size,
    15,
  );
});
