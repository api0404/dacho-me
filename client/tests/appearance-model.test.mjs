import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { accents, densities, surfaces, appearances, defaultPreferences, normalizeAppearance, normalizePreferences, parsePreferences, resolveTheme } from "../src/shared/appearance-model.ts";

test("appearance preferences validate and preserve legacy dark default", () => {
  assert.equal(normalizeAppearance(null), "dark");
  assert.equal(normalizeAppearance("invalid"), "dark");
  assert.deepEqual(parsePreferences("{broken"), defaultPreferences);
  assert.deepEqual(normalizePreferences({ accent: "green", density: "invalid", surface: "contrast" }), { accent: "green", density: "comfortable", surface: "contrast" });
  assert.deepEqual(normalizePreferences(["red"]), defaultPreferences);
});

test("pre-paint initialization agrees with reactive model for every valid combination", () => {
  const init = readFileSync(new URL("../public/assets/theme-init-v2.js", import.meta.url), "utf8");
  for (const mode of [...appearances, null, "invalid"]) for (const accent of [...accents, "invalid"]) for (const density of densities) for (const surface of surfaces) for (const systemLight of [true, false]) {
    const dataset = {};
    let themeColor;
    const saved = JSON.stringify({accent, density, surface});
    vm.runInNewContext(init, {
      document: { documentElement: {dataset}, querySelector: () => ({setAttribute: (_, value) => { themeColor = value; }}) },
      localStorage: {getItem: key => key === "dacho-theme" ? mode : saved},
      matchMedia: () => ({matches: systemLight}),
    });
    const theme = resolveTheme(normalizeAppearance(mode), systemLight);
    assert.deepEqual(dataset, {theme, ...parsePreferences(saved)});
    assert.equal(themeColor, theme === "light" ? "#ffffff" : surface === "contrast" ? "#000000" : "#0f1011");
  }
});
test("startup survives denied storage and malformed preferences", () => {
  const init = readFileSync(new URL("../public/assets/theme-init-v2.js", import.meta.url), "utf8");
  for (const getItem of [() => { throw Error("denied"); }, () => "{broken"]) {
    const dataset = {};
    vm.runInNewContext(init, {document:{documentElement:{dataset},querySelector:()=>null},localStorage:{getItem},matchMedia:()=>({matches:false})});
    assert.deepEqual(dataset,{theme:"dark",...defaultPreferences});
  }
});
