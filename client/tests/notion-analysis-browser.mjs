import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.FRONTEND_TEST_URL || "http://127.0.0.1:18100";
const browser = await chromium.launch();
const sources = {
  entries: "3abc0000-1234-1234-1234-111111111111",
  catalog: "3abc0000-1234-1234-1234-222222222222",
  daily: "3abc0000-1234-1234-1234-333333333333",
  weight: "3abc0000-1234-1234-1234-444444444444",
  body: "3abc0000-1234-1234-1234-555555555555",
  log: "3abc0000-1234-1234-1234-666666666666",
  plan: "3abc0000-1234-1234-1234-777777777777",
};
const log = "3abc0000-1234-1234-1234-888888888888";
const destination = "https://app.notion.com/p/aabbccddeeff00112233445566778899";
const fixtures = {
  "/nutrition/settings": { connected: true, sources: { entries: sources.entries, catalog: sources.catalog, daily: sources.daily, goals: null } },
  "/nutrition/history": { days: [] },
  "/nutrition/goals": { kcal: 2500, protein: 160, carbs: 280, fat: 80 },
  "/weight/settings": { source: sources.weight, connected: true, target: 80 },
  "/weight/measurements": { measurements: [], omitted: 0 },
  "/weight/body/settings": { source: sources.body, connected: true },
  "/weight/body/readings": { fields: [], notes: false, rows: [] },
  "/training/analytics": { connected: true, logSource: sources.log, planSource: sources.plan, logError: null, planError: null,
    sessions: [], program: { days: [], versions: [], sets: 0, omitted: 0 }, omitted: 0 },
};

try {
  const visitor = await browser.newContext();
  const reference = await visitor.request.get(base + "/llms.txt");
  assert.equal(reference.status(), 200);
  assert.match(reference.headers()["content-type"], /^text\/plain\b/);
  const referenceText = await reference.text();
  assert.match(referenceText, /^# dacho\.me/);
  assert.match(referenceText, /## Notion table reference/);
  assert.doesNotMatch(referenceText, /<html\b/i);
  await visitor.close();

  let initialGuide;
  let activity = null;
  let optIns = 0;
  for (const [url, clipboardBlocked] of [
    ["/nutrition#history", false], ["/weight", false], ["/weight?view=body", true], ["/training", false],
  ]) {
    const page = await browser.newPage({ viewport: { width: 390, height: 740 } });
    await page.addInitScript(({ deny }) => {
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText: async value => {
          if (deny) throw Error("Clipboard blocked");
          window.copiedAnalysisPrompt = value;
        } },
      });
    }, { deny: clipboardBlocked });
    await page.route("**/api/**", route => {
      const request = route.request();
      const target = new URL(request.url()).pathname.replace(/^\/api/, "");
      if (target === "/account/notion/ai-activity") {
        if (request.method() === "POST") {
          optIns++;
          const data = request.postDataJSON();
          assert.equal(data.tracker, "training");
          if (!data.page) return route.fulfill({ status: 422, json: { error: "Choose a Notion page shared with your integration." } });
          assert.equal(data.page, destination);
          activity = { sourceId: log, url: destination, entries: [] };
        }
        return route.fulfill({ json: { sources, activity } });
      }
      return Object.hasOwn(fixtures, target) ? route.fulfill({ json: fixtures[target] }) : route.continue();
    });
    await page.goto(base + url);
    await page.getByRole("button", { name: "Analyze entries with AI" }).click();
    const panel = page.locator(".notion-ai-panel:popover-open");
    await panel.getByRole("heading", { name: "Want AI to help analyze your entries?" }).waitFor();
    const rect = await panel.boundingBox();
    assert.ok(rect && rect.x >= 0 && rect.y >= 0 && rect.x + rect.width < 390 && rect.y + rect.height < 740);
    assert.match(await panel.getByRole("link", { name: "ChatGPT", exact: true }).getAttribute("href"), /help\.openai\.com/);
    assert.match(await panel.getByRole("link", { name: "Claude", exact: true }).getAttribute("href"), /claude\.com/);
    assert.equal(await panel.getByRole("link", { name: "public dacho.me Notion reference" }).getAttribute("href"), "https://dacho.me/llms.txt");
    const copy = panel.getByRole("button", { name: "Copy analysis guide" });
    await copy.click();
    let guide;
    if (clipboardBlocked) {
      guide = await panel.getByRole("textbox", { name: "Analysis prompt" }).inputValue();
    } else {
      await panel.getByText("Prompt copied.", { exact: true }).waitFor();
      guide = await page.evaluate(() => window.copiedAnalysisPrompt);
    }
    for (const id of Object.values(sources)) assert.ok(guide.includes(id), id);
    assert.match(guide, /I copied this guide from dacho.me/);
    assert.match(guide, /Read https:\/\/dacho\.me\/llms\.txt/);
    assert.match(guide, /Wait for my choice before reading records/);
    assert.match(guide, /compare nutrition and training/);
    assert.match(guide, /Keep this read-only/);
    assert.equal(guide.includes(log), false);
    initialGuide ??= guide;
    assert.equal(guide, initialGuide);
    assert.equal(optIns, 0);

    if (url === "/training") {
      await panel.getByRole("button", { name: "Enable activity log" }).click();
      await panel.getByLabel("Shared Notion page link").fill(destination);
      await panel.getByRole("button", { name: "Create activity table" }).click();
      await panel.getByText("No access reported yet.").waitFor();
      await copy.click();
      await panel.getByText("Prompt copied.", { exact: true }).waitFor();
      const withReceipt = await page.evaluate(() => window.copiedAnalysisPrompt);
      assert.ok(withReceipt.includes(log));
      assert.match(withReceipt, /only permitted write is an optional first-access receipt/);
      assert.match(withReceipt, /Check for an existing row for your app name/);
      assert.equal(optIns, 2);
      activity.entries = [{ assistant: "ChatGPT", tracker: "Training", firstReported: "2026-11-26T15:00:00Z" }];
      await panel.getByRole("button", { name: "Refresh activity" }).click();
      await panel.locator("time").waitFor();
      assert.equal(await panel.getByText("ChatGPT", { exact: true }).count(), 2);
      assert.equal(await panel.locator("time").getAttribute("datetime"), "2026-11-26T15:00:00Z");
    }
    await page.keyboard.press("Escape");
    await panel.waitFor({ state: "hidden" });
    await page.close();
  }
  const settings = await browser.newPage();
  await settings.route("**/auth/get-session", route => route.fulfill({ json: { user: { id: "owner", name: "Owner", role: "admin" } } }));
  await settings.route("**/api/**", route => {
    const body = fixtures[new URL(route.request().url()).pathname.replace(/^\/api/, "")];
    return body ? route.fulfill({ json: body }) : route.continue();
  });
  await settings.goto(base + "/weight?view=settings");
  await settings.getByRole("heading", { name: "Body", exact: true }).first().waitFor();
  assert.equal(await settings.getByRole("button", { name: "Analyze entries with AI" }).count(), 0);
  console.log("Shared Notion guide and AI activity browser test passed");
} finally {
  await browser.close();
}

