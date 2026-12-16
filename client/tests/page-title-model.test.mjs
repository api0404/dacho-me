import test from "node:test";
import assert from "node:assert/strict";
import { pageTitle } from "../src/shared/pageTitle.ts";
import { routes } from "../src/shared/page.ts";
import { settingsEntries } from "../src/shared/settings.ts";
const title = path => pageTitle(new URL(path, "https://app.dacho.me"));
test("all workspace routes use consistent branded browser titles", () => {
  for (const route of routes.filter(item => item.workspace)) {
    for (const path of route.paths) {
      assert.match(title(path), / · dacho\.me$/);
      assert.equal(title(path + "/"), title(path));
    }
  }
  for (const [path, name] of [
    ["/home", "Home"], ["/weight", "Body"], ["/weight#body", "Measurements"],
    ["/weight#photos", "Photos"], ["/training", "Activity"], ["/training#occupancy", "Gym occupancy"],
    ["/training?session=123#sessions", "Workout details"], ["/training?exercise=123", "Exercise"],
    ["/more?view=timeline", "Timeline"], ["/more?view=analytics", "Analytics"], ["/more?view=journal", "Journal"],
    ["/more?view=digital-activity", "Digital Activity"], ["/more?settings=all", "Settings"],
    ["/changelog", "Changelog"], ["/files", "Files"], ["/pages", "Pages"],
    ["/sign-in", "Sign in"], ["/privacy", "Privacy"], ["/support", "Support"],
    ["/not/a/route", "Page not found"],
  ]) assert.equal(title(path), name + " · dacho.me");
  for (const entry of settingsEntries) assert.equal(title("/more?settings=" + entry.key + "&view=journal"), entry.title + " · dacho.me");
  assert.equal(title("/"), undefined);
  assert.equal(title("/public-profile"), undefined);
});
