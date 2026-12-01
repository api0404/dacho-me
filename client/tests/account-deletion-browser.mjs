import assert from "node:assert/strict";
import { chromium } from "playwright";
const base = process.env.FRONTEND_TEST_URL || "http://127.0.0.1:18098";
const browser = await chromium.launch();
const password = "the test password";
const modules = { files: false, atlas: false, boostcamp: false, nutrition: false, weight: false };

try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  let ownAccount = true;
  let ownAttempts = 0;
  const deletion = Promise.withResolvers();
  await page.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === "/auth/get-session")
      return route.fulfill({ json: { user: ownAccount ? { id: "tenant", name: "Tenant", role: "user" } : null } });
    if (url.pathname === "/api/account/profile")
      return route.fulfill({ json: { id: "tenant", name: "Tenant", email: "tenant@example.test", modules, canDelete: true } });
    if (url.pathname === "/api/account/delete") {
      ownAttempts++;
      assert.equal(request.method(), "DELETE");
      if (request.postDataJSON().password !== password)
        return route.fulfill({ status: 403, json: { error: "Your current password is incorrect." } });
      await deletion.promise;
      ownAccount = false;
      return route.fulfill({ json: { deleted: true } });
    }
    return route.continue();
  });
  await page.goto(base + "/account");
  await page.goto(base + "/more?settings=data");
  await page.getByRole("button", { name: "Delete my account" }).click();
  let dialog = page.getByRole("dialog", { name: "Delete your account" });
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await dialog.waitFor({ state: "hidden" });
  assert.equal(ownAttempts, 0);
  await page.getByRole("button", { name: "Delete my account" }).click();
  await dialog.waitFor();
  await page.goBack();
  await dialog.waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "Delete my account" }).click();
  await dialog.getByLabel("Your current password").fill("wrong password");
  await dialog.getByRole("button", { name: "Permanently delete account" }).click();
  await dialog.getByRole("alert").getByText("Your current password is incorrect.").waitFor();
  assert.equal(await dialog.getByLabel("Your current password").inputValue(), "");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await dialog.getByLabel("Your current password").fill(password);
  await dialog.getByRole("button", { name: "Permanently delete account" }).click();
  await page.waitForFunction(() => document.querySelector(".account-delete-dialog button[type=submit]")?.disabled);
  await page.goBack();
  assert.equal(await dialog.isVisible(), true, "Back cannot dismiss a protected in-flight deletion");
  deletion.resolve();
  await page.waitForURL("**/sign-in?deleted=1");
  await page.getByText("Your account was deleted.").waitFor();
  await page.close();

  const admin = await browser.newPage();
  let targetDeleted = false;
  await admin.route("**/*", route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/admin/users") return route.fulfill({ json: { users: [
      { id: "owner", name: "Owner", email: "owner@example.test", role: "admin", canDelete: false, modules },
      { id: "target", name: "Test Tenant", email: "target@example.test", role: "user", canDelete: true, modules },
    ] } });
    if (path === "/api/admin/invites") return route.fulfill({ json: { invites: [] } });
    if (path === "/api/admin/users/target") {
      assert.equal(request.method(), "DELETE");
      assert.deepEqual(request.postDataJSON(), { password, email: "target@example.test" });
      targetDeleted = true;
      return route.fulfill({ json: { deleted: true } });
    }
    return route.continue();
  });
  await admin.goto(base + "/admin");
  await admin.getByText("Test Tenant", { exact: true }).waitFor();
  await admin.getByRole("button", { name: "Manage Owner" }).click();
  const ownerDialog = admin.getByRole("dialog", { name: "Manage Owner" });
  assert.equal(await ownerDialog.getByRole("button", { name: "Delete account", exact: true }).count(), 0);
  await ownerDialog.getByRole("button", { name: "Close user management" }).click();
  await admin.getByRole("button", { name: "Manage Test Tenant" }).click();
  const management = admin.getByRole("dialog", { name: "Manage Test Tenant" });
  await management.getByRole("button", { name: "Delete account", exact: true }).click();
  dialog = admin.getByRole("dialog", { name: "Delete account" });
  await dialog.getByLabel("Your current password").fill(password);
  await dialog.getByLabel("Type the account’s email address").fill("owner@example.test");
  const submit = dialog.getByRole("button", { name: "Permanently delete account" });
  assert.equal(await submit.isEnabled(), false);
  await dialog.getByLabel("Type the account’s email address").fill("target@example.test");
  await submit.click();
  await admin.getByRole("status").getByText("Account deleted for target@example.test.").waitFor();
  assert.equal(targetDeleted, true);
  assert.equal(await admin.getByText("Test Tenant", { exact: true }).count(), 0);
  assert.equal(await admin.getByText("Owner", { exact: true }).count(), 1);
  console.log("Account deletion browser test passed");
} finally {
  await browser.close();
}

