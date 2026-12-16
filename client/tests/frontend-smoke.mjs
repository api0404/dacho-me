import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.FRONTEND_TEST_URL || "http://127.0.0.1:8097";
const browser = await chromium.launch({ headless: true });

async function open(path, routes = {}) {
  // This suite mocks HTTP responses; service-worker behavior is covered by pwa-smoke.mjs.
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, serviceWorkers: "block" });
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    const handler = routes[url.pathname];
    if (handler) return route.fulfill({ json: typeof handler === "function" ? handler(route.request()) : handler });
    return route.continue();
  });
  await page.goto(`${base}${path}`, { waitUntil: "networkidle" });
  return page;
}

const testImage = (page, width, height) => page.evaluate(([width, height]) => {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas.toDataURL("image/png");
}, [width, height]);

async function assertImageProportions(image) {
  const shape = await image.evaluate(async element => {
    await element.decode();
    const { width, height } = element.getBoundingClientRect();
    return { displayed: width / height, original: element.naturalWidth / element.naturalHeight };
  });
  assert.ok(Math.abs(shape.displayed - shape.original) < 0.01, "The image retains its original aspect ratio");
}

try {
  let page = await open("/", {
    "/api/profile": { name: "Nikolas Dacho", path: "/", root: true, website: "https://dacho.me/" },
  });
  assert.equal(await page.locator("h1").textContent(), "Nikolas Dacho");
  assert.equal(await page.title(), "Nikolas Dacho · dacho.me");
  assert.equal(await page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "Sign in", exact: true }).getAttribute("href"), "/sign-in");
  assert.equal(await page.locator('a[href="/landmarking"]').count(), 0);
  assert.equal(await page.getByRole("link", { name: "Website", exact: true }).count(), 0);
  await page.close();

  page = await open("/nutrition", { "/api/nutrition/settings": { connected: false, sources: null } });
  assert.equal(await page.locator("h1").textContent(), "Nutrition");
  assert.equal(await page.title(), "Nutrition · dacho.me");
  await page.close();

  page = await open("/missing/route");
  assert.equal(await page.locator("h1").textContent(), "nothing here.");
  assert.equal(await page.title(), "Page not found · dacho.me");
  await page.close();

  page = await open("/sign-in", {
    "/auth/get-session": { user: null },
  });
  assert.equal(await page.getByRole("heading", { name: "Sign in" }).isVisible(), true);
  assert.equal(await page.getByRole("button", { name: "Sign in" }).isEnabled(), true);
  assert.equal(await page.title(), "Sign in · dacho.me");
  await page.close();

  page = await open("/account", {
    "/auth/get-session": { user: { id: "admin-1", name: "Admin", email: "admin@example.test", role: "admin" } },
    "/auth/list-sessions": [{ token: "session-1", userAgent: "Smoke browser", createdAt: Date.now() }],
    "/api/account/profile": { name: "Admin", email: "admin@example.test", image: null, modules: { files: true, atlas: true } },
  });
  await page.getByRole("heading", { name: "Admin", exact: true }).waitFor({ timeout: 5000 });
  assert.equal(new URL(page.url()).searchParams.get("settings"), "account");
  assert.equal(await page.getByRole("textbox", { name: "Account name", exact: true }).inputValue(), "Admin");
  await page.getByRole("heading", { name: "Active sessions" }).waitFor();
  await page.getByRole("heading", { name: "Time zone", exact: true }).waitFor();
  const accountNav = page.getByRole("navigation", { name: "Settings", exact: true });
  assert.equal(await accountNav.getByRole("link", { name: /^Security/ }).count(), 0);
  assert.equal(await accountNav.getByRole("link", { name: /^General/ }).count(), 0);
  assert.equal(await accountNav.getByRole("link", { name: /^Appearance/ }).count(), 1);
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
  assert.equal(await page.title(), "Files · dacho.me");
  assert.equal(await page.locator("#library-app > section").first().getAttribute("id"), "library");
  assert.equal(await page.getByRole("link", { name: "Upload", exact: true }).getAttribute("href"), "#upload");
  assert.equal(await page.getByRole("link", { name: "Library", exact: true }).getAttribute("aria-current"), "location");
  assert.equal(await page.locator("#file-list").getByText("No uploads yet.").isVisible(), true);
  await page.close();

  page = await open("/landmarking/old-project");
  assert.equal(await page.title(), "Page not found · dacho.me");
  await page.close();

  for (const [path, title] of [
    ["/sign-up", "Create account · dacho.me"], ["/forgot-password", "Reset password · dacho.me"], ["/reset-password", "Reset password · dacho.me"],
    ["/verify-email", "Verify email · dacho.me"], ["/admin", "Admin · dacho.me"], ["/weight", "Body · dacho.me"],
    ["/training", "Activity · dacho.me"], ["/training/settings", "Sign in · dacho.me"],
  ]) {
    page = await open(path, { "/auth/get-session": { user: null } });
    await page.waitForFunction(expected => document.title === expected, title);
    await page.close();
  }

  const testProfile = {
    name: "A Named Tester", path: "/tester", root: false,
    links: [{ label: "Project site", url: "https://example.com/project", pinned: true }],
    featured: [{ label: "Case study", url: "https://example.com/study", description: "A recent project" }],
  };
  page = await open("/tester", { "/api/profile": testProfile });
  testProfile.image = await testImage(page, 300, 900);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => document.title === "A Named Tester · dacho.me");
  assert.equal(await page.title(), "A Named Tester · dacho.me");
  await page.locator(".portrait-uncropped img").waitFor();
  assert.equal(await page.getByRole("button", { name: "Copy link" }).count(), 0);
  assert.equal(await page.getByRole("link", { name: "Project site" }).getAttribute("href"), "https://example.com/project");
  assert.equal(await page.getByRole("link", { name: /Case study/ }).getAttribute("href"), "https://example.com/study");
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    const portrait = page.locator("main .portrait img");
    await assertImageProportions(portrait);
    assert.equal(await portrait.evaluate(image => getComputedStyle(image).borderRadius), "0px");
    const photo = await portrait.boundingBox();
    const details = await page.locator(".profile-details").boundingBox();
    if (width === 1280) assert.ok(photo.x >= details.x + details.width, "Desktop image sits next to the text");
    else assert.ok(photo.y + photo.height <= details.y, "Mobile image sits above the text");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  }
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
  const uploadImage = await testImage(page, 240, 120);
  await page.locator('input[type="file"]').setInputFiles({
    name: "test.png", mimeType: "image/png",
    buffer: Buffer.from(uploadImage.split(",")[1], "base64"),
  });
  await assertImageProportions(page.getByRole("img", { name: "Page image preview" }));
  await page.getByRole("button", { name: "Add link", exact: true }).click();
  await page.getByLabel("Link label").fill("Source");
  await page.getByLabel("Link URL").fill("https://example.com/source");
  await page.getByLabel("Pin link").check();
  await page.getByRole("button", { name: "Publish page", exact: true }).click();
  await page.getByText("Page created and live.").waitFor();
  assert.equal(pages[0].links[0].pinned, true);
  assert.match(pages[0].image, /^data:image\/png;base64,/);
  assert.equal(await page.getByRole("link", { name: "View live page" }).getAttribute("href"), "https://dacho.me/my-page");
  const copyLink = page.getByRole("button", { name: "Copy link" });
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await copyLink.press("Enter");
  await copyLink.and(page.locator('[title="Link copied"]')).waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "https://dacho.me/my-page");
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: () => Promise.reject(new Error("Clipboard unavailable")) },
    });
  });
  await copyLink.click();
  const profileUrl = page.getByRole("textbox", { name: "Profile URL" });
  await profileUrl.waitFor();
  assert.equal(await profileUrl.evaluate(input => input.value.slice(input.selectionStart, input.selectionEnd)), "https://dacho.me/my-page");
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
