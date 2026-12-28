import assert from "node:assert/strict";
import { chromium } from "playwright";
// The guide is edited as text; live values are inserted from a list and previewed.
const base = process.env.FRONTEND_TEST_URL || "http://127.0.0.1:8097";
const shots = process.env.GUIDE_SCREENSHOTS;
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, serviceWorkers: "block" });
  let guide = { content: "", revision: 0 }, conflict = false;
  const values = [
    { name: "weight.week", label: "Weight, 7-day average", text: "70.4 kg (6 of 7 days)" },
    { name: "sleep.week", label: "Sleep, 7-day average", text: "[Sleep, 7-day average: nothing recorded]" },
  ];
  await page.route("**/*", route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (path === "/auth/get-session") return route.fulfill({ json: { user: { id: "owner", role: "user", name: "Owner" } } });
    if (path === "/api/account/access") return route.fulfill({ json: { modules: { weight: true } } });
    if (path === "/api/account/assistant-guide") {
      if (request.method() === "PUT") {
        if (conflict) return route.fulfill({ status: 409, json: { error: "The guide was changed elsewhere. Reload it before saving." } });
        const body = request.postDataJSON();
        assert.equal(body.revision, guide.revision);
        guide = { content: body.content.trim(), revision: guide.revision + 1 };
        return route.fulfill({ json: guide });
      }
      return route.fulfill({ json: { ...guide, limit: 8000, values } });
    }
    if (path.startsWith("/api/")) return route.fulfill({ json: {} });
    return route.continue();
  });
  await page.goto(base + "/more?settings=integrations");
  await page.getByRole("link", { name: /^Assistant guide/ }).click();
  const editor = page.getByLabel("Your guide"), save = page.getByRole("button", { name: "Save guide", exact: true });
  await editor.waitFor();
  assert.equal(await save.isDisabled(), true);
  assert.equal(await page.getByRole("heading", { name: "What assistants read" }).count(), 0, "nothing to preview yet");
  await editor.fill("Answer briefly.\nWeight:  today");
  await editor.evaluate(field => field.setSelectionRange(24, 24));
  await page.getByLabel("Insert a live value").selectOption("weight.week");
  assert.equal(await editor.inputValue(), "Answer briefly.\nWeight: {{weight.week}} today");
  assert.equal(await page.getByLabel("Insert a live value").inputValue(), "", "the list is ready for the next value");
  const preview = page.locator(".guide-preview");
  assert.equal(await preview.innerText(), "Answer briefly.\nWeight: 70.4 kg (6 of 7 days) today");
  await save.click();
  await page.getByText("Guide saved.", { exact: true }).waitFor();
  assert.equal(guide.content, "Answer briefly.\nWeight: {{weight.week}} today");
  if (shots) await page.screenshot({ path: shots + "/guide-phone.png", fullPage: true });
  await editor.fill("{{wieght}}");
  await page.getByText("Unknown live value: {{wieght}}").waitFor();
  assert.equal(await save.isDisabled(), true);
  await editor.fill("A newer draft");
  conflict = true;
  await save.click();
  await page.getByText("The guide was changed elsewhere. Reload it before saving.").waitFor();
  assert.equal(await editor.inputValue(), "A newer draft", "a conflict keeps the draft");
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "no overflow at " + width);
  }
  if (shots) { await editor.fill("Answer briefly.\nWeight: {{weight.week}}\nSleep: {{sleep.week}}"); await page.screenshot({ path: shots + "/guide-desktop.png" }); }
  conflict = false;
  await editor.fill("");
  await save.click();
  await page.getByText("Guide removed.", { exact: true }).waitFor();
  assert.equal(guide.content, "");
  console.log("The assistant guide is edited, previewed and saved with live values.");
} finally { await browser.close(); }
