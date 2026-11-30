import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";

const browser = await chromium.launch();
const base = process.env.FRONTEND_TEST_URL || "http://127.0.0.1:18101";
const account = { id: "tenant", name: "Tenant", email: "tenant@example.test", role: "user" };
const profile = { ...account, canDelete: true, canChangeEmail: true, modules: { files: true } };

try {
  const page = await browser.newPage({ viewport: { width: 390, height: 780 }, acceptDownloads: true });
  let signedIn = false;
  const submissions = [];
  await page.route("**/*", route => {
    const req = route.request();
    const pathname = new URL(req.url()).pathname;
    const body = req.method() === "POST" ? req.postDataJSON() : undefined;
    if (pathname === "/auth/get-session") return route.fulfill({ json: { user: signedIn ? account : null } });
    if (pathname === "/api/account/profile") return route.fulfill({ json: profile });
    if (pathname === "/api/account/access") return route.fulfill({ json: { modules: profile.modules } });
    const forms = ["/auth/sign-up/email", "/auth/send-verification-email", "/auth/change-password", "/auth/change-email", "/api/support/request"];
    if (forms.includes(pathname)) {
      submissions.push([pathname, body]);
      return route.fulfill({ json: { success: true } });
    }
    if (pathname === "/api/account/export/account")
      return route.fulfill({ json: { schemaVersion: 1, scope: "account", exportedAt: "2026-11-26T10:00:00Z", data: { profile: { name: "Tenant" } } } });
    if (pathname === "/api/files") return route.fulfill({ json: { files: [], total: 0, hasMore: false, storage: { used: 0, quota: 1024, free: 1024, minimumFree: 0 } } });
    if (pathname === "/api/bundles") return route.fulfill({ json: { bundles: [] } });
    if (pathname === "/api/links") return route.fulfill({ json: { links: [] } });
    if (pathname === "/api/api-keys") return route.fulfill({ json: { apiKeys: [] } });
    return route.continue();
  });

  await page.goto(base + "/privacy");
  await page.getByRole("heading", { name: "Privacy", exact: true }).waitFor();
  await page.locator("footer").getByRole("link", { name: "Support", exact: true }).click();
  await page.getByRole("heading", { name: "Contact support" }).waitFor();
  await page.goto(base + "/support?topic=invite");
  assert.equal(await page.getByLabel("Topic").inputValue(), "invite");
  await page.getByLabel("Reply email").fill(account.email);
  await page.getByLabel("Message", { exact: true }).fill("Please replace my expired invitation.");
  await page.getByRole("button", { name: "Send message" }).click();
  await page.getByText("Message sent.", { exact: false }).waitFor();
  assert.equal(submissions.at(-1)[1].topic, "invite");

  await page.goto(base + "/sign-up?invite=test");
  assert.equal(await page.getByRole("link", { name: "Request a replacement" }).getAttribute("href"), "/support?topic=invite");
  await page.getByLabel("Name", { exact: true }).fill("Tenant");
  await page.getByLabel("Email", { exact: true }).fill(account.email);
  await page.getByLabel("Password (12+ characters)", { exact: true }).fill("testing long password");
  await page.getByRole("button", { name: "Create account", exact: true }).click();
  await page.waitForURL("**/verify-email");
  assert.equal(await page.getByLabel("Email", { exact: true }).inputValue(), account.email);
  await page.getByRole("button", { name: "Resend verification email" }).click();
  await page.getByText("If that address is waiting for verification, we sent a new link.").waitFor();
  assert.equal(submissions.at(-1)[0], "/auth/send-verification-email");

  signedIn = true;
  await page.goto(base + "/account");
  await page.getByRole("navigation", { name: "Account sections" }).getByRole("link", { name: "Security", exact: true }).click();
  await page.getByText("Change password", { exact: true }).click();
  await page.getByLabel("Current password", { exact: true }).fill("testing long password");
  await page.getByLabel("New password (12+ characters)", { exact: true }).fill("new test long password");
  await page.getByRole("button", { name: "Update password", exact: true }).click();
  await page.getByText("Password updated. Your other sessions were signed out.").waitFor();
  assert.equal(submissions.at(-1)[1].revokeOtherSessions, true);
  await page.getByText("Change email address", { exact: true }).click();
  await page.getByLabel("New email address").fill("updated@example.test");
  await page.getByRole("button", { name: "Request email change" }).click();
  await page.getByText("Check your current inbox to approve the change, then verify the new address.").waitFor();
  assert.equal(submissions.at(-1)[1].newEmail, "updated@example.test");
  await page.getByRole("navigation", { name: "Account sections" }).getByRole("link", { name: "Data", exact: true }).click();
  if (page.viewportSize().width < 740) await page.getByRole("button", { name: "Account actions", exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download account JSON" }).click(),
  ]);
  if (page.viewportSize().width < 740) { await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click(); await page.getByRole("dialog").waitFor({ state: "hidden" }); }
  assert.equal(download.suggestedFilename(), "dacho-account-2026-11-26.json");
  assert.equal(JSON.parse(await readFile(await download.path(), "utf8")).data.profile.name, "Tenant");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

  await page.goto(base + "/files#upload");
  await page.locator("#upload").waitFor();
  assert.equal(await page.locator("#upload #visibility").inputValue(), "private");
  assert.equal(await page.locator("#upload #visibility option[value=public]").textContent(), "Public, unlisted");
  console.log("Site basics browser test passed");
} finally {
  await browser.close();
}

