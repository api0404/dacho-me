import assert from "node:assert/strict";
import { chromium } from "playwright";
const base = process.env.FRONTEND_TEST_URL;
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  await context.route(/^https:\/\/(app\.)?dacho\.me\//, async route => {
    const url = new URL(route.request().url());
    const json = value => route.fulfill({ json: value });
    if (url.pathname === "/auth/get-session") return json({ user: { id: "owner", name: "Owner", role: "admin" } });
    if (url.pathname === "/api/account/access") return json({ modules: {} });
    if (url.pathname === "/api/profile") return json(url.searchParams.get("slug") === "changelog"
      ? { name: "Public profile named Changelog", path: "/changelog", root: false, links: [] }
      : { name: "Public owner", path: "/", root: true, bio: "Public profile", links: [] });
    if (url.pathname.startsWith("/api/")) return json({});
    const response = await route.fetch({ url: base + url.pathname + url.search });
    return route.fulfill({ response });
  });
  const page = await context.newPage();
  await page.goto("https://dacho.me/");
  await page.getByRole("heading", { name: "Public owner", exact: true }).waitFor();
  assert.equal(await page.getByRole("link", { name: "Open app", exact: true }).getAttribute("href"), "https://app.dacho.me/");
  assert.equal(await page.getByRole("button", { name: "Menu", exact: true }).count(), 0);
  assert.equal(await page.getByRole("navigation", { name: "Application tabs" }).count(), 0);
  await page.getByRole("link", { name: "Open app", exact: true }).click();
  await page.waitForURL("https://app.dacho.me/home");
  await page.getByRole("heading", { name: "Today", exact: true }).waitFor();
  assert.equal(await page.title(), "Home · dacho.me");
  assert.equal(await page.getByRole("navigation", { name: "Application tabs" }).isVisible(), true);
  assert.equal(await page.getByRole("button", { name: "Account menu", exact:true }).isVisible(), true);
  await page.getByRole("button", { name: "Account menu", exact: true }).click();
  await page.getByRole("link", { name: "Changelog", exact: true }).click();
  await page.waitForURL("https://app.dacho.me/changelog");
  const history = page.locator(".changelog-page");
  await history.getByRole("heading", { name: "Version-aware workout history" }).waitFor();
  await history.getByRole("heading", { name: "Overview-first body measurements" }).waitFor();
  assert.equal(await page.title(), "Changelog · dacho.me");
  await history.getByRole("heading", { name: "Repository and checked releases" }).waitFor();
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    assert.ok(await history.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.evaluate(theme => document.documentElement.dataset.theme = theme, width === 320 ? "dark" : "light");
    await page.screenshot({ path: `/tmp/dacho-changelog-${width}.png`, animations: "disabled" });
  }
  await history.getByLabel("Area").selectOption("Activity");
  await history.getByRole("heading", { name: "Boostcamp program import" }).waitFor();
  assert.equal(await history.getByRole("heading", { name: "Private ActivityWatch tracking" }).count(), 0);
  await history.getByRole("searchbox", { name: "Search" }).fill("ranged effort");
  assert.equal(await history.locator("li").count(), 1);
  await history.getByRole("searchbox", { name: "Search" }).fill("no matching change phrase");
  await history.getByRole("status").getByText("No matching changes.").waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goBack();
  await page.waitForFunction(() => document.title === "Home · dacho.me");
  await page.goForward();
  await page.waitForFunction(() => document.title === "Changelog · dacho.me");
  await page.goto("https://dacho.me/changelog");
  await page.getByRole("heading", { name: "Public profile named Changelog" }).waitFor();
  assert.equal(await history.count(), 0);
  await context.close();
  console.log("Host separation, workspace launch, and Changelog filtering passed.");
} finally { await browser.close(); }
