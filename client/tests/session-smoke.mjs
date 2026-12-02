import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { fileURLToPath } from "node:url";

const web = fileURLToPath(new URL("../dist", import.meta.url));
const user = { id: "test", name: "Test", role: "admin" };
const profile = { name: "Test", email: "test@example.test", modules: { files: true } };
const ready = { notionConnected: true, boostcampConnected: true, dataSource: "41ec198e-f614-81ac-b748-000b55d149bb", intervalMinutes: 20, running: false, latestWorkoutFinishedAt: null };
let signedIn, listRequests, signOutRequests, denySignOut, expiredBoostcamp, expiredGoals;

const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  const json = (body, code = 200) => res.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify(body));
  switch (url.pathname) {
    case "/auth/get-session": return json(signedIn ? { user } : null);
    case "/auth/sign-in/email": return json({ message: "Invalid email or password." }, 401);
    case "/auth/list-sessions":
      listRequests++;
      return json({ code: "SESSION_NOT_FRESH", message: "Session is not fresh" }, 403);
    case "/auth/sign-out":
      signOutRequests++;
      if (denySignOut) return json({ message: "Temporarily unavailable." }, 503);
      signedIn = false;
      return json({ success: true });
    case "/api/goals/overview": return expiredGoals ? json({error:"Sign in to continue."},401) : json({connected:true,sources:null,types:[],goals:[],milestones:[],exercises:[],errors:[]});
    case "/api/account/profile": return json(profile);
    case "/api/boostcamp/status":
      return expiredBoostcamp ? json({ error: "Sign in to continue." }, 401) : json(ready);
    case "/api/admin/users":
    case "/api/admin/invites": return json({ error: "Administrator access is required." }, 403);
  }
  const file = url.pathname.startsWith("/assets/") ? path.join(web, url.pathname) : path.join(web, "index.html");
  const type = file.endsWith(".js") ? "text/javascript" : file.endsWith(".css") ? "text/css" : "text/html";
  try {
    const bytes = await readFile(file);
    res.writeHead(200, { "content-type": type }).end(bytes);
  } catch { res.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const browser = await chromium.launch({ args: ["--no-sandbox"] });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const base = `http://127.0.0.1:${server.address().port}`;
  const reset = () => { signedIn = true; listRequests = 0; signOutRequests = 0; denySignOut = false; expiredBoostcamp = false; expiredGoals = false; };
  const signOut = async () => {
    const account = page.getByRole("dialog", { name: "Account", exact: true });
    if (!await account.isVisible()) await page.getByRole("button", { name: "Account menu", exact: true }).click();
    return account.getByRole("button",{name:"Sign out",exact:true});
  };
  const heading = (name) => page.getByRole("heading", { name, level: 1 });
  reset();
  await page.goto(base + "/account?example=1#boostcamp");
  await page.goto(base + "/more?settings=security");
  await page.getByRole("heading", { name: "Active sessions" }).waitFor();
  assert.equal(listRequests, 0);
  assert.equal(signOutRequests, 0);
  await page.getByRole("button", { name: "Show active sessions" }).click();
  await heading("Sign in").waitFor();
  assert.equal(signOutRequests, 1);
  assert.equal(new URL(page.url()).searchParams.get("next"), "/more?settings=security");
  await page.getByText("Sign in again to continue.").waitFor();
  await page.getByLabel("Email", { exact: true }).fill("test@example.test");
  await page.getByLabel("Password", { exact: true }).fill("wrong-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByText("Invalid email or password.").waitFor();
  assert.equal(signOutRequests, 1);

  reset();
  expiredBoostcamp = true;
  await page.goto(base + "/more?settings=boostcamp");
  await heading("Sign in").waitFor();
  assert.equal(signOutRequests, 1);
  assert.equal(new URL(page.url()).searchParams.get("next"), "/more?settings=boostcamp");

  reset();
  expiredGoals = true;
  await page.goto(base + "/goals/?goal=example");
  await heading("Sign in").waitFor();
  assert.equal(signOutRequests, 1);
  assert.equal(new URL(page.url()).searchParams.get("next"), "/goals/?goal=example");

  reset();
  denySignOut = true;
  await page.goto(base + "/admin");
  await page.getByText("Administrator access is required.").waitFor();
  assert.equal(signOutRequests, 0);
  await (await signOut()).click();
  await page.getByRole("alert").getByText("Could not sign out. Please try again.").waitFor();
  assert.equal(new URL(page.url()).pathname, "/admin");
  denySignOut = false;
  await (await signOut()).click();
  await heading("Sign in").waitFor();
  assert.equal(new URL(page.url()).search, "");

  reset();
  await page.goto(base + "/more?settings=boostcamp");
  await heading("Boostcamp").waitFor();
  await page.getByRole("heading", { name: "Boostcamp", exact: true }).first().waitFor();
  assert.equal(await page.getByText("Recent synced workouts").count(), 0);
  await (await signOut()).click();
  await heading("Sign in").waitFor();
  assert.equal(signOutRequests, 1);
  console.log("Mobile browser passed: lazy session listing, fresh sign-in with return path, 401 recovery, safe 403 handling, invalid login, and accessible sign-out.");
} finally {
  await browser.close();
  server.close();
}
