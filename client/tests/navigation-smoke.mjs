import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const web = fileURLToPath(new URL("../dist", import.meta.url));
let user = { id: "tester", name: "Tester", role: "admin" };
let sessionReads = 0;
let denyLogout = false;
let logoutCalls = 0;
const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  const data = {
    "/api/profile": { name: "Nikolas Dacho", path: "/", root: true },
    "/auth/get-session": user ? { user } : null,
    "/api/account/access": { modules: { files: true, nutrition: true, weight: true, boostcamp: true } },
    "/api/files": { files: [], total: 0, hasMore: false, storage: { used: 0, quota: 1024, free: 1024, minimumFree: 0 } },
    "/api/bundles": { bundles: [] },
    "/api/links": { links: [] },
    "/api/api-keys": { apiKeys: [] },
  };
  if (url.pathname === "/auth/sign-out" && req.method === "POST") {
    logoutCalls++;
    if (!denyLogout) user = null;
    res.writeHead(denyLogout ? 500 : 200, { "content-type": "application/json" }).end("{}");
    return;
  }
  if (url.pathname === "/auth/get-session") sessionReads++;
  if (url.pathname in data) {
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(data[url.pathname]));
    return;
  }
  const file = url.pathname.startsWith("/assets/") ? path.join(web, url.pathname) : path.join(web, "index.html");
  const type = file.endsWith(".js") ? "text/javascript" : file.endsWith(".css") ? "text/css" : "text/html";
  try {
    const bytes = await readFile(file);
    res.writeHead(200, { "content-type": type }).end(bytes);
  } catch { res.writeHead(404).end(); }
});

await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const browser = await chromium.launch({ args: ["--no-sandbox"] });
try {
  const base = `http://127.0.0.1:${server.address().port}`;
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  const toggle = page.getByRole("button", { name: "Menu", exact: true });
  const theme = page.locator(".dacho-theme-toggle");
  await page.goto(base + "/");
  const account = nav.getByRole("button", { name: "Account menu" });
  const admin = nav.getByRole("link", { name: "Admin", exact: true });
  const signOut = nav.getByRole("button", { name: "Sign out", exact: true });
  await account.waitFor();
  assert.equal(await theme.getAttribute("aria-pressed"), "false");
  await theme.press("Enter");
  assert.equal(await theme.getAttribute("aria-pressed"), "true");
  assert.equal(await page.locator("body").evaluate(element => getComputedStyle(element).backgroundColor), "rgb(255, 255, 255)");
  assert.equal(await page.locator('meta[name="theme-color"]').getAttribute("content"), "#fff");
  assert.equal(await toggle.isVisible(), false);
  assert.deepEqual(await nav.getByRole("link").allTextContents(), ["Home", "Files", "Nutrition", "Weight", "Training"]);
  assert.equal(await signOut.isVisible(), false);
  await account.focus();
  await page.keyboard.press("Enter");
  assert.equal(await account.getAttribute("aria-expanded"), "true");
  assert.deepEqual(await nav.getByRole("link").allTextContents(), ["Home", "Files", "Nutrition", "Weight", "Training", "Account", "Pages", "Admin"]);
  assert.equal(await admin.getAttribute("href"), "/admin");
  assert.equal(await signOut.isVisible(), true);
  await page.keyboard.press("Tab");
  assert.equal(await nav.getByRole("link", { name: "Account", exact: true }).evaluate(node => document.activeElement === node), true);
  await page.keyboard.press("Escape");
  assert.equal(await account.getAttribute("aria-expanded"), "false");
  assert.equal(await account.evaluate(node => document.activeElement === node), true);
  await account.click();
  await page.locator("h1").click();
  assert.equal(await account.getAttribute("aria-expanded"), "false");
  await account.click();
  assert.equal(await nav.locator(".dacho-nav-account").evaluate(node => getComputedStyle(node).borderInlineStartWidth), "1px");

  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await toggle.isVisible(), true);
  assert.equal(await nav.isVisible(), false);
  assert.equal(await account.isVisible(), false);
  const brand = await page.getByRole("link", { name: "Nikolas Dacho", exact: true }).boundingBox();
  const burger = await toggle.boundingBox();
  assert.ok(brand.x < burger.x && burger.x > 300);
  await toggle.click();
  assert.equal(await toggle.getAttribute("aria-expanded"), "true");
  await nav.getByRole("link", { name: "Training" }).focus();
  await page.keyboard.press("Escape");
  assert.equal(await nav.isVisible(), false);
  assert.equal(await toggle.evaluate(node => document.activeElement === node), true);

  await toggle.click();
  const previousReads = sessionReads;
  await nav.getByRole("link", { name: "Files", exact: true }).click();
  await page.locator("#library-app").waitFor();
  assert.equal(await theme.getAttribute("aria-pressed"), "true");
  assert.equal(await page.locator("body").evaluate(element => getComputedStyle(element).colorScheme), "light");
  assert.equal(sessionReads - previousReads, 0);
  assert.equal(await page.getByRole("navigation", { name: "Files sections" }).getByRole("link", { name: "Short links" }).isVisible(), true);
  assert.equal(await page.getByRole("navigation", { name: "Application tabs" }).getByRole("link", { name: "More" }).getAttribute("aria-current"), "page");

  user = { id: "member", name: "Member", role: "user" };
  await page.goto(base + "/nutrition");
  const appTabs = page.getByRole("navigation", { name: "Application tabs" });
  assert.equal(await appTabs.getByRole("link", { name: "Training" }).isVisible(), true);
  assert.equal(await page.locator(".dacho-menu-toggle").isVisible(), false);

  await page.setViewportSize({ width: 1280, height: 800 });
  assert.equal(await account.getAttribute("aria-expanded"), "false");
  await account.click();
  assert.equal(await admin.count(), 0);
  assert.equal(await nav.getByRole("link", { name: "Account", exact: true }).isVisible(), true);
  denyLogout = true;
  await signOut.click();
  await nav.getByRole("alert").getByText("Could not sign out. Please try again.").waitFor();
  assert.equal(await account.getAttribute("aria-expanded"), "true");
  denyLogout = false;
  await signOut.click();
  await page.waitForURL("**/sign-in");
  assert.equal(logoutCalls, 2);
  await nav.getByRole("link", { name: "Sign in" }).waitFor();
  assert.equal(await account.count(), 0);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(base + "/");
  assert.equal(await theme.getAttribute("aria-pressed"), "true");
  await theme.click();
  assert.equal(await theme.getAttribute("aria-pressed"), "false");
  await page.reload();
  assert.equal(await theme.getAttribute("aria-pressed"), "false");
  assert.equal(await page.locator("body").evaluate(element => getComputedStyle(element).colorScheme), "dark");
  await toggle.click();
  await nav.getByRole("link", { name: "Sign in" }).waitFor();
  assert.deepEqual(await nav.getByRole("link").allTextContents(), ["Files", "Nutrition", "Sign in"]);
  console.log("Navigation smoke passed: desktop account disclosure, keyboard focus, outside dismissal, role-aware links, sign-out recovery, public navigation, mobile application tabs and Files shortcuts.");
} finally {
  await browser.close();
  server.close();
}
