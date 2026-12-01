import assert from "node:assert/strict";
import { chromium } from "playwright";

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 320, height: 860 } });
const base = process.env.FRONTEND_TEST_URL || "http://127.0.0.1:8097";
const timestamp = new Date().toISOString();
let status = {
  notionConnected: true, boostcampConnected: true, dataSource: "41ec198e-f614-81ac-b748-000b55d149bb", lastSuccess: timestamp, running: false,
  nextRun: new Date(Date.now() + 20 * 60_000).toISOString(), intervalMinutes: 20,
  result: { create: 0, update: 1, unchanged: 38, attention: false },
  recentWorkouts: [{ id: "torso-b", title: "Torso B", startedAt: timestamp, sets: 18 }],
  syncHistory: [
    { finishedAt: timestamp, trigger: "manual", outcome: "success" },
    { finishedAt: "2026-11-21T09:00:00Z", trigger: "scheduled", outcome: "review" },
  ],
};
await page.route("**/auth/get-session", route => route.fulfill({ json: { user: { id: "test", role: "user", name: "Tester" } } }));
await page.route("**/api/account/access", route => route.fulfill({ json: { modules: { boostcamp: true } } }));
await page.route("**/api/boostcamp/status", route => route.fulfill({ json: status }));
await page.route("**/api/boostcamp/sync", route => {
  assert.equal(route.request().method(), "POST");
  status = { ...status, running: true };
  return route.fulfill({ status: 202, json: status });
});
await page.route("**/api/account/profile", route => route.fulfill({
  json: { name: "Tester", email: "test@example.test", modules: { boostcamp: true } },
}));
await page.route("**/api/account/notion", route => route.fulfill({ json: { connected: true } }));
await page.route("**/api/account/notion/setup", route => route.fulfill({
  json: { areas: [{ key: "training", label: "Training", href: "/training", ready: true }] },
}));
let savedSource;
await page.route("**/api/boostcamp/notion", route => {
  assert.equal(route.request().method(), "PUT");
  savedSource = route.request().postDataJSON().dataSource;
  status = { ...status, dataSource: savedSource };
  return route.fulfill({ json: status });
});
try {
  await page.goto(base + "/more?settings=boostcamp");
  await page.getByText("Advanced sync diagnostics", { exact: true }).click();
  await page.getByText("Healthy", { exact: true }).waitFor();
  assert.equal(await page.getByText("Recent synced workouts").count(), 0);
  const activity = page.locator(".sync-history");
  assert.equal(await activity.locator("summary").textContent().then(text => text.trim()), "Sync history (2 runs)");
  await activity.locator("summary").click();
  assert.equal(await page.getByText(/Every 20 minutes/).isVisible(), true);
  assert.equal(await page.getByText(/38 unchanged/).isVisible(), true);
  assert.equal(await page.getByText("Success", { exact: true }).isVisible(), true);
  assert.equal(await page.getByRole("link", { name: "Sync settings" }).getAttribute("href"), "/more?settings=boostcamp#training-sync");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

  await page.getByRole("button", { name: "Sync now" }).first().click();
  await page.getByRole("button", { name: "Syncing…" }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Syncing…" }).isDisabled(), true);
  status = { ...status, running: false, error: "Reconnect Boostcamp in Account settings." };
  await page.getByText("Sync failed", { exact: true }).waitFor({ timeout: 8000 });
  await page.getByText("Reconnect Boostcamp in Account settings.", { exact: true }).waitFor();
  assert.equal(await page.getByText("Torso B", { exact: true }).count(), 0);

  status = { ...status, boostcampConnected: false };
  await page.reload();
  await page.getByText("Advanced sync diagnostics", { exact: true }).click();
  await page.getByText("Setup needed", { exact: true }).waitFor();
  assert.equal(await page.locator(".sync-history").count(), 1);
  assert.equal(await page.getByRole("link", { name: "Connect Boostcamp" }).getAttribute("href"), "/more?settings=boostcamp");
  status = { ...status, boostcampConnected: true, dataSource: null };
  await page.route("**/api/training/settings", route => route.fulfill({
    json: { connected: true, planSource: null, logSource: null },
  }));
  await page.reload();
  await page.getByText("Advanced sync diagnostics", { exact: true }).click();
  assert.equal(await page.getByRole("link", { name: "Set up Notion" }).getAttribute("href"), "/more?settings=activity&advanced=databases");
  await page.getByRole("link", { name: "Set up Notion" }).click();
  assert.equal(new URL(page.url()).searchParams.get("advanced"), "databases");
  const notion = page.locator("#training-notion");
  const boostcamp = page.locator("#boostcamp");
  const schedule = page.locator("#training-sync");
  const source = "41ec198e-f614-81ac-b748-000b55d149bb";
  await notion.getByLabel("Training log data source ID").fill(source);
  await notion.getByRole("button", { name: "Save training log" }).click();
  await notion.getByText("Training log saved.").waitFor();
  assert.equal(savedSource, source);
  await page.goto(base + "/more?settings=boostcamp");
  await page.getByRole("button", { name: "Manage connection", exact: true }).click();
  await page.getByLabel("Boostcamp email").waitFor();
  assert.equal(await boostcamp.getByLabel("Training log data source ID").count(), 0);
  assert.equal(await schedule.getByLabel("Automatic sync interval (minutes)").getAttribute("min"), "20");
  await page.goto(base + "/more?settings=notion");
  await page.getByText("Manage connection · advanced", { exact: true }).click();
  await page.getByLabel("New integration token").waitFor();
  assert.equal(await page.getByLabel("Training log data source ID").count(), 0);
  console.log("Training settings and central Account credentials smoke passed");
} finally {
  await browser.close();
}
