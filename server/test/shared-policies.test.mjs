import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { normalizeTimezone } from "../dist/src/shared/calendar.js";
import { normalizeProfileSlug } from "../dist/src/domains/identity/profile-slugs.js";
import { scopeEnabled, scopes } from "../dist/src/domains/integrations/scopes.js";
import { captureTrackerTools } from "../dist/src/domains/integrations/tool-registry.js";

test("time zone names keep the spelling PostgreSQL knows", () => {
  assert.equal(normalizeTimezone("Asia/Kolkata"), "Asia/Kolkata");
  assert.equal(normalizeTimezone("europe/vienna"), "Europe/Vienna");
  assert.throws(() => normalizeTimezone("not/a-zone"));
});

test("profile names cannot shadow application routes", () => {
  const source = readFileSync(new URL("../../client/src/shared/page.ts", import.meta.url), "utf8");
  const nginx = readFileSync(new URL("../../infra/nginx/dacho.me.conf", import.meta.url), "utf8");
  const routes = [...source.matchAll(/"\/([a-z0-9-]+)(?:\/[^"]*)?"/g)].map((match) => match[1]);
  const proxied = [...nginx.matchAll(/\(\?[:!](?:\(\?:)?([a-z|-]+)\)/g)].flatMap((match) => match[1].split("|"));
  assert.ok(routes.includes("places") && proxied.includes("bundle"));
  for (const name of new Set([...routes, ...proxied]))
    if (name) assert.equal(normalizeProfileSlug(name), null, name + " must be reserved");
  assert.equal(normalizeProfileSlug("someone"), "someone");
});

test("scope rules follow the enabled modules", () => {
  const none = { files: false, atlas: false, boostcamp: false, nutrition: false, weight: false, places: false, digital_activity: false, journal: false };
  const enabled = (grants, ...flags) => scopes.filter((scope) => scopeEnabled({ ...none, ...grants }, scope, ...flags)).sort();
  const always = ["account:settings", "integrations:read", "pages:publish", "pages:read", "pages:write", "workspace:settings"];
  assert.deepEqual(enabled({}), always);
  assert.deepEqual(enabled({}, true), [...always, "deployment:read", "deployment:write"].sort());
  assert.deepEqual(enabled({}, false, true), [...always, "widgets:publish", "widgets:studio"].sort());
  assert.deepEqual(enabled({ weight: true }), [...always, "body:read", "body:write", "goals:read", "goals:write"].sort());
  assert.ok(!enabled({ places: true }).includes("physical-activity:settings"));
  assert.ok(enabled({ places: true, boostcamp: true }).includes("physical-activity:settings"));
  assert.equal(enabled(Object.fromEntries(Object.keys(none).map((name) => [name, true])), true, true).length, scopes.length);
  assert.equal(scopeEnabled({ ...none, files: true }, "toString"), false);
});

test("inbox handling is declared with the tools and hidden from clients", () => {
  const tools = captureTrackerTools("user", () => true);
  const having = (key) => [...tools].filter(([, tool]) => tool.inbox[key]).map(([name]) => name).sort();
  const pages = ["create_public_page", "edit_page_blocks", "publish_public_page", "unpublish_public_page", "update_public_page"];
  assert.deepEqual(having("commandRequestId"), [...pages, "create_place_zone", "start_boostcamp_sync"].sort());
  assert.deepEqual(having("accountLock"), [...pages, "delete_digital_activity_rules", "rename_digital_activity_category", "update_account_preferences", "upsert_digital_activity_rules"].sort());
  assert.deepEqual(having("ownTransaction"), ["deploy_release", "start_boostcamp_sync"]);
  assert.deepEqual(having("returnsOwnNotes"), ["log_nutrition"]);
});

test("credentials can move to a separate key", () => {
  const run = (script, extra) => execFileSync(process.execPath, ["--input-type=module", "-e",
    `import { seal, unseal } from ${JSON.stringify(new URL("../dist/src/shared/credential-seal.js", import.meta.url).href)};` + script],
  { env: { ...process.env, ...extra }, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  const key = { DACHO_CREDENTIAL_KEY: "k".repeat(40) };
  const old = run(`console.log(seal("user","token","secret"))`);
  assert.ok(!old.includes("."));
  assert.equal(run(`console.log(unseal("user","token","${old}"))`, key), "secret");
  const next = run(`console.log(seal("user","token","secret"))`, key);
  assert.ok(next.startsWith("v2."));
  assert.equal(run(`console.log(unseal("user","token","${next}"))`, { ...key, BETTER_AUTH_SECRET: "n".repeat(40) }), "secret");
  assert.throws(() => run(`unseal("user","token","${next}")`));
  assert.throws(() => run(`unseal("other","token","${next}")`, key));
});
