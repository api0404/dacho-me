import assert from "node:assert/strict";
import { chromium } from "playwright";

const browser = await chromium.launch();
const base = process.env.FRONTEND_TEST_URL || "http://127.0.0.1:8097";
const member = {
  id: "member", image: null, name: "Member", email: "member@example.test", role: "user", emailVerified: true, sessionCount: 0,
  modules: { files: false, atlas: true, boostcamp: false, nutrition: false, weight: false, places: false, digital_activity: false, journal: false },
};
let accountRole = "admin", savedInvite, savedModules, savedGymCredentials, savedStudio;
const openPage = () => browser.newPage({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });
try {
  const fixture = route => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    switch (pathname) {
      case "/auth/get-session":
        return route.fulfill({ json: { user: { id: accountRole, name: "Test", role: accountRole } } });
      case "/api/account/access":
        return route.fulfill({ json: { modules: accountRole === "admin"
          ? { files: true, atlas: true, boostcamp: true, nutrition: true } : member.modules } });
      case "/api/admin/occupancy/directory":
        return route.fulfill({ json: { studios: [
          { tenant: "gympod", externalId: "1215948360", name: "GYMPOD Enns", timeZone: "Europe/Vienna", city: "Enns" },
          { tenant: "gympod", externalId: "1210016500", name: "GYMPOD Oldenburg", timeZone: "Europe/Berlin", city: "Oldenburg" },
        ] } });
      case "/api/admin/occupancy/studio":
        savedStudio = request.postDataJSON();
        return route.fulfill({ json: { connection: { configured: true, status: "disconnected", lastSuccessfulSync: null, retryAt: null },
          studios: [{ ...savedStudio, id: 1, lastSuccessfulSync: null, lastResult: null }] } });
      case "/api/admin/occupancy/credentials":
        savedGymCredentials = request.postDataJSON();
        return route.fulfill({ json: { connection: { configured: true, status: "disconnected", lastSuccessfulSync: null, retryAt: null }, studios: [] } });
      case "/api/admin/occupancy":
        return route.fulfill({ json: { connection: { configured: false, status: "not-configured", lastSuccessfulSync: null, retryAt: null }, studios: [] } });
      case "/api/admin/users":
        return route.fulfill({ json: { users: [
          member,
          { ...member, id: "photo", name: "Photo User", image: "/api/admin/users/photo/avatar", modules: { files: false, boostcamp: false, nutrition: false, weight: false, places: false, digital_activity: false, journal: false } },
          { ...member, id: "broken", name: "Broken Photo", image: "/api/admin/users/broken/avatar", modules: { files: false, boostcamp: false, nutrition: false, weight: false, places: false, digital_activity: false, journal: false } },
        ] } });
      case "/api/admin/users/photo/avatar":
        return route.fulfill({ contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9YqR8AAAAASUVORK5CYII=", "base64") });
      case "/api/admin/users/broken/avatar":
        return route.fulfill({ status: 404 });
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
  };
  let page = await openPage();
  await page.route("**/*", fixture);
  await page.goto(base + "/admin");
  await page.getByText("No active invites.").waitFor();
  const gym = page.getByRole("region", { name: "Gym Occupancy" });
  await gym.getByRole("button", { name: "Set GYMPOD credentials" }).click();
  await gym.getByLabel("GYMPOD email").fill("fixture@example.test");
  await gym.getByLabel("GYMPOD password").fill("fixture-password");
  await gym.getByRole("button", { name: "Save credentials" }).click();
  await gym.getByRole("button", { name: "Replace GYMPOD credentials" }).waitFor();
  assert.deepEqual(savedGymCredentials, { username: "fixture@example.test", password: "fixture-password" });
  assert.equal(await gym.getByLabel("GYMPOD password").count(), 0);
  await gym.getByRole("button", { name: "Add studio" }).click();
  await gym.getByLabel("Choose a GYMPOD studio").selectOption({ label: "GYMPOD Enns" });
  await gym.getByRole("button", { name: "Save studio" }).click();
  await gym.getByText("Studio settings saved.").waitFor();
  assert.deepEqual(savedStudio, { tenant: "gympod", externalId: "1215948360",
    name: "GYMPOD Enns", timeZone: "Europe/Vienna", enabled: true, shared: false });
  assert.equal(await page.locator(".invite-row").count(), 0);
  const avatarFor = name => page.locator(".admin-user").filter({ has: page.getByRole("button", { name: "Manage " + name, exact: true }) }).locator(".admin-avatar");
  assert.equal(await avatarFor("Member").textContent(), "M");
  const photo = avatarFor("Photo User").locator("img");
  await photo.waitFor();
  await page.waitForFunction(() => {
    const image = document.querySelector('.admin-avatar img[src="/api/admin/users/photo/avatar"]');
    return image?.complete && image.naturalWidth > 0;
  });
  await avatarFor("Broken Photo").getByText("BP", { exact: true }).waitFor();
  assert.equal(await page.getByRole("checkbox").count(), 0, "Directory is read-only");
  await page.getByRole("button", { name: "Invite user" }).click();
  const inviteModal = page.getByRole("dialog", { name: "Invite a user" });
  const invite = inviteModal.getByRole("group", { name: "Module access", exact: true });
  await invite.getByRole("checkbox", { name: "Nutrition" }).check();
  await invite.getByRole("checkbox", { name: "Activity", exact: true }).check();
  await invite.getByRole("checkbox", { name: "Digital Activity", exact: true }).check();
  await invite.getByRole("checkbox", { name: "Journal", exact: true }).check();
  await inviteModal.getByRole("button", { name: "Create invite" }).click();
  await page.getByText("Invite created. Copy the link now").waitFor();
  assert.deepEqual(savedInvite.modules, { files: true, boostcamp: true, nutrition: true, weight: false, places: false, digital_activity: true, journal: true });

  await page.getByRole("dialog", { name: "Invite ready" }).getByRole("button", { name: "Done" }).click();
  const manage = page.getByRole("button", { name: "Manage Member" });
  await manage.click();
  const editor = page.getByRole("dialog", { name: "Manage Member" });
  await editor.getByRole("checkbox", { name: "Nutrition" }).check();
  await editor.getByRole("button", { name: "Close user management" }).click();
  assert.equal(savedModules, undefined, "Closing discards unsaved access");
  await manage.click();
  assert.equal(await editor.getByRole("checkbox", { name: "Nutrition" }).isChecked(), false);
  await editor.getByRole("checkbox", { name: "Nutrition" }).check();
  await editor.getByRole("checkbox", { name: "Activity", exact: true }).check();
  await editor.getByRole("checkbox", { name: "Places" }).check();
  await editor.getByRole("button", { name: "Save access" }).click();
  await page.getByText("Access updated for Member.").waitFor();
  assert.deepEqual(savedModules, { files: false, boostcamp: true, nutrition: true, weight: false, places: true, digital_activity: false, journal: false });
  assert.equal(member.modules.atlas, true);
  await page.locator(".admin-user").getByText("Nutrition", { exact: true }).waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await manage.click();
  await editor.waitFor();
  assert.equal(await editor.evaluate(el => el.scrollWidth <= el.clientWidth), true);
  await page.keyboard.press("Escape");
  await editor.waitFor({ state: "hidden" });

  await page.close();
  accountRole = "user";
  member.modules.boostcamp = false;
  page = await openPage();
  await page.route("**/*", fixture);
  await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname === "/api/account/access"),
    page.goto(base + "/home", { waitUntil: "domcontentloaded" }),
  ]);
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  await nav.getByRole("link", { name: "Nutrition", exact: true }).waitFor();
  assert.equal(await nav.getByRole("link", { name: "Activity", exact: true }).count(), 0);
  assert.equal(await nav.getByRole("link", { name: "Files", exact: true }).count(), 0);
  console.log("Admin invite grants, member access, and navigation visibility passed");
} finally {
  await browser.close();
}
