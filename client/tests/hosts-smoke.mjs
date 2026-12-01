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
    if (url.pathname === "/api/profile") return json({ name: "Public owner", path: "/", root: true, bio: "Public profile", links: [] });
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
  assert.equal(await page.getByRole("navigation", { name: "Application tabs" }).isVisible(), true);
  assert.equal(await page.locator(".app-home").getAttribute("href"), null, "Home navigation belongs to its primary tab");
  await context.close();
  console.log("Public/app host separation and root launch passed.");
} finally { await browser.close(); }
