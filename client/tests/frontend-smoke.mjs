import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.FRONTEND_TEST_URL || "http://127.0.0.1:8097";
const browser = await chromium.launch({ headless: true });

async function open(path, routes = {}) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    const handler = routes[url.pathname];
    if (handler) return route.fulfill({ json: typeof handler === "function" ? handler(route.request()) : handler });
    return route.continue();
  });
  await page.goto(`${base}${path}`, { waitUntil: "networkidle" });
  return page;
}

try {
  let page = await open("/", {
    "/api/profile": { name: "Nikolas Dacho", path: "/", root: true, website: "https://dacho.me/" },
  });
  assert.equal(await page.locator("h1").textContent(), "Nikolas Dacho");
  assert.equal(await page.title(), "Home");
  assert.equal(await page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "Files", exact: true }).getAttribute("href"), "/files");
  assert.equal(await page.getByRole("link", { name: "Nutrition", exact: true }).getAttribute("href"), "/nutrition");
  assert.equal(await page.locator('a[href="/landmarking"]').count(), 0);
  assert.equal(await page.getByRole("link", { name: "Website", exact: true }).count(), 0);
  await page.close();

  page = await open("/nutrition", { "/api/nutrition/settings": { connected: false, sources: null } });
  assert.equal(await page.locator("h1").textContent(), "Nutrition");
  assert.equal(await page.title(), "Nutrition");
  await page.close();

  page = await open("/missing/route");
  assert.equal(await page.locator("h1").textContent(), "nothing here.");
  assert.equal(await page.title(), "Missing");
  await page.close();

  page = await open("/sign-in", {
    "/auth/get-session": { user: null },
  });
  assert.equal(await page.getByRole("heading", { name: "Sign in" }).isVisible(), true);
  assert.equal(await page.getByRole("button", { name: "Sign in" }).isEnabled(), true);
  assert.equal(await page.title(), "Login");
  await page.close();

  page = await open("/account", {
    "/auth/get-session": { user: { id: "admin-1", name: "Admin", email: "admin@example.test", role: "admin" } },
    "/auth/list-sessions": [{ token: "session-1", userAgent: "Smoke browser", createdAt: Date.now() }],
    "/api/account/profile": { name: "Admin", email: "admin@example.test", image: null, modules: { files: true, atlas: true } },
  });
  await page.getByRole("heading", { name: "Admin", exact: true }).waitFor({ timeout: 5000 });
  assert.equal(await page.getByRole("navigation", { name: "Account sections" }).getByRole("link", { name: "Profile", exact: true }).getAttribute("aria-current"), "location");
  assert.equal(await page.getByRole("link", { name: "Open Pages" }).getAttribute("href"), "/pages");
  await page.getByRole("navigation", { name: "Account sections" }).getByRole("link", { name: "Security" }).click();
  await page.getByRole("heading", { name: "Active sessions" }).waitFor();
  await page.evaluate(() => { location.hash = "notion-connection"; });
  await page.getByRole("navigation", { name: "Account sections" }).locator('a[href="#connections"][aria-current="location"]').waitFor();
  assert.equal(await page.title(), "Account");
  await page.close();

  page = await open("/files", {
    "/auth/get-session": { user: { id: "user-1", name: "Library user", email: "library@example.test", role: "user" } },
    "/api/files": { files: [], total: 0, hasMore: false, storage: { used: 0, quota: 1024, free: 1024, minimumFree: 0 } },
    "/api/bundles": { bundles: [] },
    "/api/links": { links: [] },
    "/api/api-keys": { apiKeys: [] },
  });
  await page.locator("#library-app").waitFor({ state: "visible" });
  assert.equal(await page.getByRole("heading", { name: "Files", exact: true }).isVisible(), true);
  assert.equal(await page.title(), "Files");
  assert.equal(await page.locator("#library-app > section").first().getAttribute("id"), "library");
  assert.equal(await page.getByRole("link", { name: "Upload", exact: true }).getAttribute("href"), "#upload");
  assert.equal(await page.getByRole("link", { name: "Library", exact: true }).getAttribute("aria-current"), "location");
  assert.equal(await page.locator("#file-list").getByText("No uploads yet.").isVisible(), true);
  await page.close();

  page = await open("/landmarking/old-project");
  assert.equal(await page.title(), "Missing");
  await page.close();

  for (const [path, title] of [
    ["/sign-up", "Signup"], ["/forgot-password", "Recovery"], ["/reset-password", "Reset"],
    ["/verify-email", "Verify"], ["/admin", "Admin"], ["/weight", "Weight"],
    ["/training", "Training"], ["/training/settings", "Training"],
  ]) {
    page = await open(path, { "/auth/get-session": { user: null } });
    await page.waitForFunction(expected => document.title === expected, title);
    await page.close();
  }

  page = await open("/tester", {
    "/api/profile": { name: "A Named Tester", path: "/tester", root: false },
  });
  assert.equal(await page.title(), "A Named Tester · dacho.me");
  const copyLink = page.getByRole("button", { name: "Copy link" });
  const profileLinks = page.getByRole("navigation", { name: "Profile links" });
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 800 });
    const button = await copyLink.boundingBox();
    const links = await profileLinks.boundingBox();
    assert.ok(button.height >= 44);
    assert.equal(button.y - (links.y + links.height), 24);
  }
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await copyLink.press("Enter");
  await copyLink.getByText("Copied", { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "https://dacho.me/tester");
  await page.getByRole("button", { name: "Light mode" }).click();
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: () => Promise.reject(new Error("Clipboard unavailable")) },
    });
  });
  await copyLink.click();
  const profileUrl = page.getByRole("textbox", { name: "Profile URL" });
  await profileUrl.waitFor();
  assert.equal(await profileUrl.evaluate(input => input.value.slice(input.selectionStart, input.selectionEnd)), "https://dacho.me/tester");
  await page.close();
  let pages = [];
  page = await open("/pages", {
    "/auth/get-session": { user: { id: "tenant", name: "Tenant", role: "user" } },
    "/api/account/public-pages/my-page": request => {
      assert.equal(request.method(), "DELETE");
      pages = [];
      return {};
    },
    "/api/account/public-pages": request => {
      if (request.method() === "POST") pages = [{ ...request.postDataJSON(), id: "my-page" }];
      return request.method() === "POST" ? { id: "my-page", pageImage: pages[0].image } : { pages, collections: [], canCreateMultiple: false };
    },
  });
  await page.getByRole("heading", { name: "Pages", exact: true }).waitFor();
  assert.equal(await page.getByLabel("Web address").count(), 0);
  await page.getByRole("button", { name: "Create a page" }).click();
  assert.equal(await page.getByLabel("Instagram").count(), 0);
  await page.getByRole("textbox", { name: "Web address" }).fill("my-first-page");
  await page.getByRole("textbox", { name: "Web address" }).fill("");
  await page.getByRole("textbox", { name: "Web address" }).fill("my-page");
  await page.locator('input[type="file"]').setInputFiles({
    name: "test.png", mimeType: "image/png",
    buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9YqR8AAAAASUVORK5CYII=", "base64"),
  });
  await page.getByRole("img", { name: "Page image preview" }).waitFor();
  await page.getByRole("button", { name: "Add link", exact: true }).click();
  await page.getByLabel("Link label").fill("Source");
  await page.getByLabel("Link URL").fill("https://example.com/source");
  await page.getByLabel("Pin link").check();
  await page.getByRole("button", { name: "Create page", exact: true }).click();
  await page.getByText("Page created and live.").waitFor();
  assert.equal(pages[0].links[0].pinned, true);
  assert.match(pages[0].image, /^data:image\/png;base64,/);
  assert.equal(await page.getByRole("link", { name: "View live page" }).getAttribute("href"), "https://dacho.me/my-page");
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("textbox", { name: "Page name" }).fill("Unsaved change");
  page.once("dialog", dialog => dialog.dismiss());
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByRole("heading", { name: "Edit Tenant" }).waitFor();
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", { name: "Delete page", exact: true }).click();
  await page.getByText("Page deleted.").waitFor();
  await page.getByRole("button", { name: "Create a page" }).waitFor();
  await page.close();
  console.log("frontend smoke passed");
} finally {
  await browser.close();
}
