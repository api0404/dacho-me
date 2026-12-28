import assert from "node:assert/strict";
import { test } from "node:test";
import { guideParts } from "../src/shared/assistant-guide.ts";

const values = [{ name: "weight.week", label: "Weight", text: "70 kg {{today}}" }, { name: "today", label: "Today", text: "Monday" }];

test("the preview fills in live values once and flags unknown ones", () => {
  assert.deepEqual(guideParts("Now {{ Weight.Week }}, {{wieght}} {plain}", values), [
    { text: "Now ", kind: "text" },
    { text: "70 kg {{today}}", kind: "value" },
    { text: ", ", kind: "text" },
    { text: "{{wieght}}", kind: "unknown" },
    { text: " {plain}", kind: "text" },
  ]);
  assert.deepEqual(guideParts("{{toString}}", values), [{ text: "{{toString}}", kind: "unknown" }]);
  assert.deepEqual(guideParts("", values), []);
});
