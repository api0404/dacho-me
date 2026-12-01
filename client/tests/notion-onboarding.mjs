import assert from "node:assert/strict";
import { chromium } from "playwright";

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const base = process.env.FRONTEND_TEST_URL || "http://127.0.0.1:8097";
  const areas = [
    { key: "nutrition", label: "Nutrition", href: "/nutrition", ready: false },
    { key: "weight", label: "Weight", href: "/weight", ready: true },
    { key: "body", label: "Body Measurements", href: "/weight?view=body", ready: false },
  ];
  const writes = [];
  let connected = false;
  let failBody = true;
  const pageLink = "https://app.notion.com/p/aabbccddeeff00112233445566778899";
  await page.route("**/*", async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/auth/get-session")
      return route.fulfill({ json: { user: { id: "tenant", role: "user", name: "Tenant" } } });
    if (path === "/api/account/access") return route.fulfill({ json: { modules: { nutrition: true, weight: true } } });
    if (path === "/api/account/profile")
      return route.fulfill({ json: { name: "Tenant", image: null, modules: { nutrition: true, weight: true } } });
    if (path === "/api/account/notion") {
      if (request.method() === "PUT") {
        assert.equal(request.postDataJSON().token, "fake-test-integration-token");
        writes.push("token");
        connected = true;
      }
      return route.fulfill({ json: { connected } });
    }
    if (path === "/api/account/notion/setup") {
      if (request.method() === "POST") {
        const input = request.postDataJSON();
        assert.equal(input.page, pageLink);
        writes.push(input.area);
        if (input.area === "body" && failBody) {
          failBody = false;
          return route.fulfill({ status: 409, json: { error: "Share the page with your integration and retry." } });
        }
        areas.find(area => area.key === input.area).ready = true;
      }
      return route.fulfill({ json: { areas } });
    }
    return route.continue();
  });
  await page.goto(base + "/account#notion-connection");
  const setup = page.locator("#notion-connection");
  await setup.getByLabel("Integration token", { exact: true }).filter({ visible: true }).fill("fake-test-integration-token");
  await setup.getByLabel("Notion page link").fill(pageLink);
  await setup.getByRole("button", { name: "Create and connect tables" }).click();
  await setup.getByRole("alert").getByText("Share the page with your integration and retry.").waitFor();
  assert.equal(await setup.getByLabel("Notion page link").inputValue(), pageLink);
  assert.equal(await setup.getByRole("link", { name: "Nutrition", exact: true }).isVisible(), true);
  await setup.getByRole("button", { name: "Create and connect tables" }).click();
  await setup.getByText("Notion setup complete. Your tables are ready.").waitFor();
  assert.deepEqual(writes, ["token", "nutrition", "body", "body"]);
  assert.equal(await setup.getByRole("link", { name: "Body Measurements", exact: true }).getAttribute("href"), "/more?settings=body&advanced=databases");
  assert.equal(await setup.getByRole("button", { name: "Create and connect tables" }).count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  console.log("Notion onboarding browser test passed");
} finally {
  await browser.close();
}

