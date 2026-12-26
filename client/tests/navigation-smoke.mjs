import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const web = fileURLToPath(new URL("../dist", import.meta.url));
let user = { id: "tester", name: "Tester", role: "admin" };
let sessionReads = 0;
let denyLogout = false;
let logoutCalls = 0;
const emptyRenpho = {
  state: "connected", connected: true, running: false, lastSuccess: "2026-12-18T16:16:16Z",
  summary: { weights: 0, composition: 0, duplicates: 0, received: 0 },
};
const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  const data = {
    "/api/journal/prompts": { prompts: [] },
    "/api/goals/overview": {connected:false,sources:null,types:["body_weight"],goals:[],milestones:[],exercises:[],errors:[]},
    "/api/profile": { name: "Nikolas Dacho", path: "/", root: true },
    "/auth/get-session": user ? { user } : null,
    "/api/account/access": { modules: { files: true, nutrition: true, weight: true, boostcamp: true } },
    "/api/files": { files: [], total: 0, hasMore: false, storage: { used: 0, quota: 1024, free: 1024, minimumFree: 0 } },
    "/api/bundles": { bundles: [] },
    "/api/links": { links: [] },
    "/api/api-keys": { apiKeys: [] },
    "/api/notion-adapter": { enabled: true, connected: true, commands: { error: null } },
    "/api/training/sports/providers": { skiline: { state: "connected" } },
    "/api/boostcamp/status": { boostcampConnected: true },
    "/api/weight/renpho": emptyRenpho,
    "/api/school": { sources: [], feedUrl: null, timetable: null, total: 0, upcoming: [] },
    "/api/weight/renpho/sync": {
      ...emptyRenpho, state: "invalid_response", lastError: "invalid_response",
      lastErrorMessage: "RENPHO returned an unreadable measurement history. Try syncing again.",
    },
    "/api/activity/settings": { keys: [{ revokedAt: null }], diagnostics: { successfulAt: "2026-12-15T12:00:00Z", result: {} } },
  };
  if (url.pathname === "/auth/sign-out" && req.method === "POST") {
    logoutCalls++;
    if (!denyLogout) user = null;
    res.writeHead(denyLogout ? 500 : 200, { "content-type": "application/json" }).end("{}");
    return;
  }
  if (url.pathname === "/auth/get-session") sessionReads++;
  if (url.pathname in data) {
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(data[url.pathname]));
    return;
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
  const base = `http://127.0.0.1:${server.address().port}`;
  const page = await browser.newPage({ viewport: { width:1280,height:800 } });
  await page.goto(base+"/home");
  const nav = page.getByRole("navigation",{name:"Main navigation"});
  await nav.getByRole("link",{name:"Activity",exact:true}).waitFor();
  assert.deepEqual(await nav.getByRole("link").allTextContents(),["Home","Nutrition","Body","Activity","Goals"]);
  const origin=await page.evaluate(()=>performance.timeOrigin);
  await nav.getByRole("link",{name:"Goals",exact:true}).click();
  await page.getByRole("heading",{name:"Goals",exact:true}).waitFor();
  await page.getByRole("button",{name:"Account menu",exact:true}).click();
  const moreMenu = page.getByRole("dialog",{name:"More",exact:true});
  await moreMenu.getByRole("link",{name:"Admin",exact:true}).waitFor();
  assert.deepEqual(await moreMenu.getByRole("link").allTextContents(), ["Timeline","Analytics","Places","Digital Activity","Journal","Files","Pages","Settings","Changelog","Admin"]);
  assert.equal(await moreMenu.getByRole("link",{name:"Timeline",exact:true}).getAttribute("href"),"/more?view=timeline");
  const moduleIcons = await moreMenu.getByRole("link").evaluateAll(links =>
    links.map(link => link.querySelector("svg")?.innerHTML));
  assert.ok(moduleIcons.every(Boolean), "Each menu item has an icon");
  assert.equal(new Set(moduleIcons).size, moduleIcons.length, "Menu modules use visually distinct icons");
  assert.equal(await moreMenu.getByRole("group").count(),4);
  assert.equal(await moreMenu.getByRole("button",{name:"Sign out",exact:true}).isVisible(),true);
  await moreMenu.getByRole("link",{name:"Settings",exact:true}).click();
  const settingsNav = page.getByRole("navigation", {name: "Settings", exact: true});
  await settingsNav.getByRole("link", {name: /^Integrations/}).waitFor();
  assert.equal(await settingsNav.getByRole("link", {name: /^Notion/}).count(), 0);
  assert.equal(await settingsNav.getByRole("link", {name: /^Skiline/}).count(), 0);
  assert.equal(await settingsNav.getByRole("link", {name: /^Places/}).getAttribute("href"), "/more?settings=places");
  assert.equal(await settingsNav.getByRole("link").count(), 9);
  assert.equal(await settingsNav.getByRole("link", {name: /^Tracking preferences/}).getAttribute("href"), "/more?settings=preferences");
  assert.equal(await settingsNav.getByRole("link", {name: /^Activity rules/}).getAttribute("href"), "/more?settings=activity-rules");
  assert.equal(await settingsNav.getByRole("link", {name: /^Journal/}).getAttribute("href"), "/more?settings=journal");
  assert.equal(await settingsNav.getByRole("link", {name: /^Nutrition|^Body|^Digital Activity/}).count(), 0);
  await settingsNav.getByRole("link", {name: /^Integrations/}).click();
  const integrationDetail = page.locator(".settings-detail");
  await integrationDetail.getByRole("link", {name: /^Notion.*Connected/}).waitFor();
  assert.equal(await integrationDetail.getByRole("link", {name: /^Skiline/}).getAttribute("href"), "/more?settings=skiline");
  assert.equal(await integrationDetail.getByRole("link", {name: /^AI assistants/}).getAttribute("href"), "/oauth/connections");
  assert.equal(await integrationDetail.getByRole("link", {name: /^ShareX/}).getAttribute("href"), "/more?settings=api-access");
  assert.equal(await integrationDetail.getByRole("link", {name: /^ActivityWatch/}).getAttribute("href"), "/more?settings=activitywatch");
  assert.equal(await integrationDetail.getByRole("link", {name: /^OwnTracks/}).getAttribute("href"), "/more?settings=owntracks");
  await integrationDetail.getByRole("link", {name: /^RENPHO/}).click();
  await page.getByText("No measurements found in RENPHO Health.", {exact:true}).waitFor();
  await page.getByRole("button", {name:"Sync now",exact:true}).click();
  await page.getByText("RENPHO returned an unreadable measurement history. Try syncing again.", {exact:true}).waitFor();
  await page.getByText("Last successful sync: No measurements found.", {exact:true}).waitFor();
  await page.getByRole("navigation",{name:"Settings",exact:true}).getByRole("link",{name:/^Appearance/}).click();
  await page.getByRole("button",{name:"Light",exact:true}).click();
  assert.equal(await page.locator("html").getAttribute("data-theme"),"light");
  assert.equal(await page.evaluate(()=>performance.timeOrigin),origin);
  await page.setViewportSize({width:390,height:844});
  const tabs=page.getByRole("navigation",{name:"Application tabs"});
  await tabs.getByRole("link",{name:"Goals",exact:true}).waitFor();
  assert.deepEqual(await tabs.getByRole("link").allTextContents(),["Home","Nutrition","Body","Activity","Goals"]);
  await tabs.getByRole("link",{name:"Goals",exact:true}).click();
  await page.getByRole("button",{name:"Account menu",exact:true}).click();
  await page.getByRole("dialog",{name:"More",exact:true}).getByRole("link",{name:"Files",exact:true}).click();
  await page.locator("#library-app").waitFor();
  assert.equal(await tabs.locator('[aria-current="page"]').count(),0);
  await page.getByRole("button",{name:"Back",exact:true}).click();
  await page.getByRole("heading",{name:"Goals",exact:true}).waitFor();
  await page.getByRole("button",{name:"Account menu",exact:true}).click();
  assert.equal(await page.getByRole("dialog",{name:"More",exact:true}).getByRole("link",{name:"Admin",exact:true}).isVisible(),true);
  user={id:"member",name:"Member",role:"user"};
  await page.goto(base+"/more");
  await page.getByRole("button",{name:"Sign out",exact:true}).waitFor();
  assert.equal(await page.getByRole("link",{name:"Admin",exact:true}).count(),0);
  assert.equal(await page.getByRole("link",{name:"Journal",exact:true}).count(),0);
  assert.equal(await page.getByRole("link",{name:"Timeline",exact:true}).count(),1);
  denyLogout=true;
  await page.getByRole("button",{name:"Sign out",exact:true}).click();
  await page.getByRole("alert").getByText("Could not sign out. Please try again.").waitFor();
  denyLogout=false;
  await page.getByRole("button",{name:"Sign out",exact:true}).click();
  await page.waitForURL("**/sign-in");
  assert.equal(logoutCalls,2);
  await page.setViewportSize({width:1280,height:800});
  await nav.getByRole("link",{name:"Sign in",exact:true}).waitFor();
  assert.equal(await nav.getByRole("link",{name:"More",exact:true}).count(),0);
  console.log("Shared desktop/mobile navigation, settings appearance, contextual back, role checks and sign-out recovery passed.");
} finally { await browser.close(); server.close(); }
