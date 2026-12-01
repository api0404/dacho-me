import assert from "node:assert/strict";
import { chromium } from "playwright";

const browser = await chromium.launch();
const base = process.env.FRONTEND_TEST_URL || "http://127.0.0.1:8097";
const member = {
  id: "member", name: "Member", email: "member@example.test", role: "user", emailVerified: true, sessionCount: 0,
  modules: { files: false, atlas: true, boostcamp: false, nutrition: false, weight: false },
};
let accountRole = "admin", savedInvite, savedModules;
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
try {
  await page.route("**/*", route => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    switch (pathname) {
      case "/auth/get-session":
        return route.fulfill({ json: { user: { id: accountRole, name: "Test", role: accountRole } } });
      case "/api/account/access":
        return route.fulfill({ json: { modules: accountRole === "admin"
          ? { files: true, atlas: true, boostcamp: true, nutrition: true } : member.modules } });
      case "/api/admin/users":
        return route.fulfill({ json: { users: [member] } });
      case "/api/admin/invites":
        if (request.method() === "POST") {
          savedInvite = request.postDataJSON();
          return route.fulfill({ json: { invite: { url: "https://dacho.me/sign-up?invite=fixture" } } });
        }
        return route.fulfill({ json: { invites: [
          { id: "expired", expires_at: Date.now() - 1000, revoked_at: null, max_uses: 1, use_count: 0 },
          { id: "revoked", expires_at: Date.now() + 60000, revoked_at: Date.now(), max_uses: 1, use_count: 0 },
          { id: "used", expires_at: Date.now() + 60000, revoked_at: null, max_uses: 1, use_count: 1 },
        ] } });
      case "/api/admin/users/member/modules":
        savedModules = request.postDataJSON();
        member.modules = { ...member.modules, ...savedModules };
        return route.fulfill({ json: { modules: member.modules } });
      case "/api/profile":
        return route.fulfill({ json: { root: true, path: "/", name: "Nikolas Dacho" } });
      default:
        return route.continue();
    }
  });

  await page.goto(base + "/admin");
  await page.getByText("No active invites.").waitFor();
  assert.equal(await page.locator(".invite-row").count(), 0);
  const invite = page.getByRole("group", { name: "Module access", exact: true });
  await invite.getByRole("checkbox", { name: "Nutrition" }).check();
  await invite.getByRole("checkbox", { name: "Activity" }).check();
  await page.getByRole("button", { name: "Create invite" }).click();
  await page.getByText("Invite created. Copy the link now").waitFor();
  assert.deepEqual(savedInvite.modules, { files: true, boostcamp: true, nutrition: true, weight: false });

  const row = page.locator(".admin-user");
  await row.getByRole("checkbox", { name: "Nutrition" }).check();
  await row.getByRole("checkbox", { name: "Activity" }).check();
  await row.getByRole("button", { name: "Save access" }).click();
  await page.getByText("Access updated for Member.").waitFor();
  assert.deepEqual(savedModules, { files: false, boostcamp: true, nutrition: true, weight: false });
  assert.equal(member.modules.atlas, true);

  accountRole = "user";
  member.modules.boostcamp = false;
  await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname === "/api/account/access"),
    page.goto(base + "/"),
  ]);
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  await nav.getByRole("link", { name: "Nutrition", exact: true }).waitFor();
  assert.equal(await nav.getByRole("link", { name: "Activity", exact: true }).count(), 0);
  assert.equal(await nav.getByRole("link", { name: "Files", exact: true }).count(), 0);
  console.log("Admin invite grants, member access, and navigation visibility passed");
} finally {
  await browser.close();
}
