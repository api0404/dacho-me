import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const css = await readFile(new URL("../../src/features/atlas/atlas.css", import.meta.url), "utf8");
const tokens = {};
for (const match of css.matchAll(/--([a-z-]+):\s*(#[0-9a-f]{6})/gi)) tokens[match[1]] = match[2];

const luminance = hex => [1, 3, 5]
  .map(index => Number.parseInt(hex.slice(index, index + 2), 16) / 255)
  .map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)
  .reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0);
const contrast = (foreground, background) => {
  const values = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (values[0] + 0.05) / (values[1] + 0.05);
};

test("normal, muted, and faint text meet AA across application surfaces", () => {
  for (const foreground of [tokens.text, tokens.muted, tokens.faint]) {
    for (const background of [tokens.bg, tokens.panel, tokens.surface, tokens["surface-raised"], tokens["surface-hover"]]) {
      assert.ok(contrast(foreground, background) >= 4.5, `${foreground} on ${background} is below 4.5:1`);
    }
  }
});

test("resting control boundaries meet non-text contrast", () => {
  for (const background of [tokens.bg, tokens.surface]) assert.ok(contrast(tokens.control, background) >= 3, `${tokens.control} on ${background} is below 3:1`);
});

test("danger treatments remain legible", () => {
  assert.ok(contrast(tokens.danger, tokens.bg) >= 4.5);
  assert.ok(contrast(tokens.bg, tokens.danger) >= 4.5);
});
