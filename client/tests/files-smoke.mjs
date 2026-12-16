import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.FRONTEND_TEST_URL || "http://127.0.0.1:8097";
const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  permissions: ["clipboard-read", "clipboard-write"],
});
const page = await context.newPage();
const errors = [];
page.on("pageerror", error => errors.push(error.message));
const requests = [];
const keys = [];
const chunks = [];
const notion = {
  enabled: true, connected: true, commandsAvailable: true,
  commands: { enabled: false, ready: false, pending: false, error: null },
  permissions: {
    sourceId: "fixture-source",
    revision: "fixture-revision",
    legacy: false,
    selected: ["nutrition:read"],
    groups: [{ name: "Nutrition", permissions: [
      { scope: "nutrition:read", label: "Read", available: true },
      { scope: "nutrition:write", label: "Write", available: true },
    ] }],
  },
};
const notionDiagnostics = {
  connection: { lastPoll: "2026-12-11T09:00:00Z", lastWebhook: null, nextPoll: null, retryNotBefore: null, rateLimits: 0, readDays: null, writeDays: null, errorDays: null },
  summary: { attempts: 2, success: 2, partial: 0, errors: 0, replays: 0, webhooks: 2, p50: 12, p95: 16, p99: 16, ackP50: 787 },
  tools: [], daily: [], hourly: [], errors: [], native: [],
};
let uploadCreates=0;
let resumeReads=0;
const user = { id: "1", name: "Niki", email: "niki@example.test", role: "admin" };
function file(id, name, size, mime) {
  const url = "https://f.example.test/" + id;
  return { id, name, size, mime, visibility: "private", url, viewUrl: url, downloadUrl: url + "/download" };
}
const files = [
  file("1", "Report.pdf", 2560, "application/pdf"),
  file("2", "Photo.jpg", 768, "image/jpeg"),
];
await page.route("**/*", async (route) => {
  const request = route.request();
  const url = new URL(request.url());
  switch (url.pathname) {
    case "/auth/get-session": return route.fulfill({ json: { user } });
    case "/api/account/profile": return route.fulfill({ json: { ...user, modules: { files: true } } });
    case "/api/notion-adapter": return route.fulfill({ json: notion });
    case "/api/notion-adapter/diagnostics": return route.fulfill({ json: notionDiagnostics });
    case "/api/notion-adapter/commands": {
      const body=request.postDataJSON();
      assert.equal(body.enabled,true);
      assert.equal(body.consent,true);
      notion.commands={enabled:true,ready:true,pending:false,error:null};
      return route.fulfill({json:notion});
    }
    case "/api/notion-adapter/connect":
      assert.equal(request.method(),"DELETE");
      notion.connected = false;
      return route.fulfill({json:notion});
    case "/api/boostcamp/settings": return route.fulfill({ json: {} });
    case "/api/files": {
      requests.push(url.searchParams);
      const offset = Number(url.searchParams.get("offset"));
      let matches = [...files];
      if (url.searchParams.get("type") === "image") matches = matches.filter((item) => item.mime.startsWith("image/"));
      if (url.searchParams.get("sort") === "name") matches.sort((a, b) => a.name.localeCompare(b.name));
      return route.fulfill({ json: {
        files: matches.slice(offset, offset + 1), total: matches.length, hasMore: offset + 1 < matches.length,
        storage: { used: 95, quota: 100, free: 100, minimumFree: 10 },
      } });
    }
    case "/api/bundles": return route.fulfill({ json: { bundles: [{
      id: "1", name: "Fixture collection", files: [], visibility: "private",
      url: "https://f.example.test/collection", downloadUrl: "https://f.example.test/collection/download",
    }] } });
    case "/api/uploads/resume-fixture":
      resumeReads++;
      return route.fulfill({status:503,json:{error:"Resume temporarily unavailable."}});
    case "/api/uploads":
      uploadCreates++;
      assert.equal(request.method(), "POST");
      assert.equal(request.postDataJSON().visibility, "private");
      return route.fulfill({ status: 201, json: { uploadId: "fixture", offset: 0, chunkSize: 2 } });
    case "/api/uploads/fixture": {
      if (request.method() === "GET") return route.fulfill({ json: { offset: 2, processing: false } });
      assert.equal(request.method(), "PUT");
      const offset = Number(request.headers()["upload-offset"]);
      chunks.push([offset, request.postDataBuffer().toString()]);
      if (offset === 0) return route.fulfill({ status: 409, json: { offset: 2, error: "Upload offset mismatch." } });
      return route.fulfill({ json: { offset: 4, complete: true, file: file("fixture", "test.txt", 4, "text/plain") } });
    }
    case "/api/links": return route.fulfill({ json: { links: [] } });
    case "/api/api-keys": {
      if (request.method() !== "POST") return route.fulfill({ json: { apiKeys: keys } });
      const key = { id: "test-" + keys.length, name: request.postDataJSON().name, createdAt: Date.now() };
      keys.push(key);
      return route.fulfill({ json: { ...key, token: "fixture-key" } });
    }
    case "/api/api-keys/test-0":
      keys[0].revokedAt = Date.now();
      return route.fulfill({ json: { ok: true } });
    default: return route.continue();
  }
});

try {
  await page.goto(base + "/files");
  const tabs = page.getByRole("navigation", { name: "Files sections" });
  await page.getByRole("link", { name: /Report.pdf/ }).waitFor();
  assert.equal(await tabs.getByText("Library").getAttribute("aria-current"), "location");
  assert.equal(await page.locator("#storage-warning").isVisible(), true);
  assert.equal(await page.getByRole("checkbox").count(), 0);
  assert.equal(await page.locator("#library-search").evaluate((el) => el.getBoundingClientRect().top), await page.getByText("Filters", { exact: true }).evaluate((el) => el.getBoundingClientRect().top));
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page.getByRole("checkbox", { name: "Select Report.pdf" }).check();
  assert.equal(await page.getByText("1 selected", { exact: true }).isVisible(), true);
  await page.getByRole("button", { name: "Clear selection" }).click();
  assert.equal(await page.locator("#bulk-bar").isVisible(), false);
  const actions = page.getByLabel("Actions for Report.pdf");
  await actions.click();
  await page.getByRole("button", { name: "Copy link" }).click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), files[0].url);
  assert.equal(await page.getByRole("button", { name: "Copy link" }).isVisible(), false);
  await page.getByRole("button", { name: "Show more" }).click();
  await page.getByRole("link", { name: /Photo.jpg/ }).waitFor();
  assert.equal(requests.at(-1).get("offset"), "1");
  await page.getByText("Filters", { exact: true }).click();
  await page.getByLabel("Sort by").selectOption("name");
  await page.waitForFunction(() => document.querySelector(".file-name")?.textContent === "Photo.jpg");
  assert.equal(requests.at(-1).get("sort"), "name");
  assert.equal(requests.at(-1).get("offset"), "0");
  await page.locator("#library-type").selectOption("image");
  await page.getByRole("button", { name: "Clear Type: Images" }).waitFor();
  await page.waitForFunction(() => document.querySelector("#library-count")?.textContent === "1 of 1");
  assert.equal(requests.at(-1).get("type"), "image");
  await page.getByLabel("Sort by").press("Escape");
  await page.getByRole("button", { name: "Clear Type: Images" }).click();
  await page.waitForFunction(() => document.querySelector("#library-count")?.textContent === "1 of 2");
  await tabs.getByText("Collections").click();
  await page.getByRole("link", { name: "Fixture collection" }).waitFor();
  const nested = await page.locator(".bundle").evaluate(el => ({
    card: getComputedStyle(el).backgroundColor,
    parent: getComputedStyle(el.closest("#collections")).backgroundColor,
    radius: getComputedStyle(el).borderTopLeftRadius,
  }));
  assert.notEqual(nested.card, nested.parent);
  assert.equal(nested.radius, "9px");
  assert.equal(await page.locator("#library").isVisible(), false);
  await tabs.getByText("Short links").click();
  await page.locator("#short-form").waitFor();
  assert.equal(await page.locator("#collections").isVisible(), false);
  await page.getByRole("link", { name: "Upload", exact: true }).click();
  await page.getByText("Choose or drop files").waitFor();
  assert.equal(await page.locator("#links").isVisible(), false);
  await page.locator("#file").setInputFiles({ name: "test.txt", mimeType: "text/plain", buffer: Buffer.from("abcd") });
  await page.getByRole("button", { name: "Upload selected" }).click();
  const result = page.locator("#result");
  await result.getByRole("link", { name: /test.txt/ }).waitFor();
  assert.deepEqual(chunks, [[0, "ab"], [2, "cd"]]);
  const qr = result.getByRole("button", { name: "QR", exact: true });
  await qr.click();
  const dialog = page.getByRole("dialog", { name: "QR code" });
  await dialog.waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  assert.equal(await qr.evaluate(el => document.activeElement === el), true);
  // Native dialog close restores its history entry asynchronously on mobile.
  await page.waitForFunction(() => !history.state?.dachoDialog);
  // A failed resume read must preserve the reservation instead of starting another upload.
  await page.locator("#file").setInputFiles({name:"resume.txt",mimeType:"text/plain",buffer:Buffer.from("abcd")});
  const resumeKey=await page.evaluate(owner=>{
    const file=document.querySelector('#file').files[0];
    const key='dacho-upload:'+JSON.stringify([owner,file.name,file.size,file.lastModified,
      document.querySelector('#visibility').value,document.querySelector('#expiry').value,
      document.querySelector('#transcode').checked,document.querySelector('#keep-location').checked,false]);
    localStorage.setItem(key,JSON.stringify({uploadId:'resume-fixture'}));
    return key;
  },user.id);
  const createsBeforeResume=uploadCreates;
  await page.getByRole('button',{name:'Upload selected'}).click();
  await page.locator('#upload-status').getByText('Resume temporarily unavailable.',{exact:true}).waitFor();
  assert.equal(uploadCreates,createsBeforeResume);
  assert.equal(resumeReads,1);
  assert.ok(await page.evaluate(key=>localStorage.getItem(key),resumeKey));
  await page.goto(base + "/files#api-keys");
  await page.waitForURL("**/more?settings=api-access");
  const integrations = page.locator("#integrations");
  await integrations.getByRole("heading", { name: "File upload integrations", exact: true }).waitFor();
  assert.equal(await integrations.getByRole("heading", { name: "AI assistants", exact: true }).count(), 0);
  assert.equal(await integrations.getByRole("link", { name: /Manage access/ }).count(), 0);
  const setup = integrations.getByRole("button", { name: "Set up", exact: true });
  const modal = integrations.getByRole("dialog");
  assert.equal(await integrations.getByLabel("Key name").isVisible(), false);
  await setup.click();
  await modal.getByLabel("Key name").fill("Test iPhone");
  await modal.getByRole("button", { name: "Create iPhone key" }).click();
  const token = modal.getByLabel("Upload key", { exact: true });
  await token.waitFor();
  assert.equal(await token.inputValue(), "fixture-key");
  await modal.getByRole("button", { name: "Copy key" }).click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "fixture-key");
  await modal.getByRole("button", { name: "Done" }).click();
  await modal.waitFor({ state: "hidden" });
  await integrations.locator("input[readonly]").waitFor({ state: "detached" });
  page.once("dialog", (dialog) => dialog.accept());
  await integrations.getByRole("button", { name: "Revoke", exact: true }).click();
  const revoked = integrations.getByText("Revoked keys (1)", { exact: true });
  await revoked.waitFor();
  await revoked.click();
  await integrations.getByText("Test iPhone", { exact: true }).waitFor();
  assert.equal(await integrations.getByRole("button", { name: "Revoke", exact: true }).count(), 0);
  await integrations.getByRole("button", { name: "Create config", exact: true }).click();
  await modal.getByLabel("Key name").fill("Test Desktop");
  const downloaded = page.waitForEvent("download");
  await modal.getByRole("button", { name: "Create ShareX config" }).click();
  assert.match((await downloaded).suggestedFilename(), /^dacho-test-desktop-.*\.sxcu$/);
  await modal.waitFor({ state: "hidden" });
  await integrations.getByText("Test Desktop", { exact: true }).waitFor();
  await page.goto(base + "/more?settings=notion");
  const enable=page.getByRole("button",{name:"Enable commands",exact:true});
  await enable.waitFor();
  assert.equal(await enable.isEnabled(),false);
  assert.equal(await page.getByRole("button",{name:"Set up projections",exact:true}).count(),0);
  await page.getByRole("checkbox",{name:"I authorize permitted reads and writes from this private inbox."}).check();
  await enable.click();
  await page.getByRole("button",{name:"Disable commands",exact:true}).waitFor();
  const notionSettings = page.locator(".notion-settings");
  const notionNav = notionSettings.getByRole("navigation", { name: "Notion integration settings" });
  await notionSettings.getByText("0 failed · 0 partial", { exact: true }).waitFor();
  assert.equal(await notionSettings.getByRole("heading", { name: "Tool permissions" }).isVisible(), false);
  assert.equal(await notionSettings.getByRole("heading", { name: "Command diagnostics" }).isVisible(), false);
  assert.equal(await notionSettings.getByRole("button", { name: "Disconnect", exact: true }).isVisible(), false);
  await notionNav.getByRole("button", { name: "Permissions", exact: true }).click();
  const writePermission = notionSettings.getByRole("checkbox", { name: "Write", exact: true });
  await writePermission.check();
  assert.equal(await notionSettings.getByRole("heading", { name: "Tool permissions" }).isVisible(), true);
  await notionNav.getByRole("button", { name: "Diagnostics", exact: true }).click();
  await notionSettings.getByRole("heading", { name: "Command diagnostics" }).waitFor();
  assert.equal(await notionSettings.getByRole("heading", { name: "Tool permissions" }).isVisible(), false);
  assert.equal(await notionSettings.getByRole("heading", { name: "Command retention" }).isVisible(), false);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),true);
  await notionNav.getByRole("button", { name: "Permissions", exact: true }).click();
  assert.equal(await writePermission.isChecked(), true);
  await notionSettings.getByRole("button", { name: "Reset changes" }).click();
  assert.equal(await writePermission.isChecked(), false);
  await notionNav.getByRole("button", { name: "Advanced", exact: true }).click();
  await notionSettings.getByRole("heading", { name: "Command retention" }).waitFor();
  assert.equal(await notionSettings.getByRole("button", { name: "Update inbox properties" }).isVisible(), true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),true);
  page.once("dialog", dialog => dialog.accept());
  const disconnect = page.getByRole("button",{name:"Disconnect",exact:true});
  await disconnect.click();
  await disconnect.waitFor({state:"detached"});
  console.log("Files and Account integrations smoke passed");
} catch (cause) {
  console.error(JSON.stringify({ url: page.url(), errors, body: (await page.locator("body").innerText()).slice(0, 1800) }));
  throw cause;
} finally {
  await browser.close();
}
