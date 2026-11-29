import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const web = fileURLToPath(new URL("../dist", import.meta.url));
const data = {
  "/api/weight/settings": { connected: false, source: null, target: 85 },
  "/api/nutrition/settings": { connected: false, sources: null },
  "/auth/get-session": { user: { id: "tester", name: "Tester", role: "admin" } },
  "/api/account/profile": { name: "Tester", email: "test@example.test", modules: { files: true } },
  "/api/admin/users": { users: [] },
  "/api/admin/invites": { invites: [] },
  "/api/training/analytics": { connected: true, logSource: "log", planSource: "plan", program: { days: [], sets: null, versions: [], omitted: 0 }, sessions: [], omitted: 0 },
  "/api/boostcamp/status": {
    notionConnected: true, boostcampConnected: true, dataSource: "41ec198e-f614-81ac-b748-000b55d149bb", intervalMinutes: 20,
    latestWorkoutFinishedAt: "2026-11-20T17:40:55.000Z", lastSuccess: "2026-11-20T17:42:07.000Z",
  },
  "/api/files": { files: [], total: 0, hasMore: false, storage: { used: 0, quota: 1024, free: 1024, minimumFree: 0 } },
  "/api/bundles": { bundles: [] },
  "/api/links": { links: [] },
  "/api/api-keys": { apiKeys: [] },
};
const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  if (url.pathname in data) {
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(data[url.pathname]));
    return;
  }
  const file = url.pathname.startsWith("/assets/") ? path.join(web, url.pathname) : path.join(web, "index.html");
  const type = file.endsWith(".js") ? "text/javascript" : file.endsWith(".css") ? "text/css" : "text/html";
  try {
    const bytes = await readFile(file);
    res.writeHead(200, {
      "content-type": type,
      "content-security-policy": "default-src 'self'; script-src 'self'; style-src 'self'",
    }).end(bytes);
  } catch { res.writeHead(404).end(); }
});

await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const browser = await chromium.launch({ args: ["--no-sandbox"] });
try {
  const base = `http://127.0.0.1:${server.address().port}`;
  const page = await browser.newPage();
  for (const width of [320, 390, 768, 999, 1024, 1280, 1600]) {
    await page.setViewportSize({ width, height: 844 });
    const measures = {};
    for (const route of ["files", "nutrition", "weight", "training", "account", "admin"]) {
      await page.goto(`${base}/${route}`);
      const body = page.locator(".page-grid > .page-body");
      await body.locator("section").first().waitFor();
      measures[route] = await page.evaluate(() => {
        const box = selector => {
          const bounds = document.querySelector(selector).getBoundingClientRect();
          return [bounds.x, bounds.y, bounds.width];
        };
        return {
          header: box(".dacho-header-inner"),
          upload: document.querySelector(".files-upload-action") ? box(".files-upload-action") : null,
          title: box(".page-grid > h1"),
          body: box(".page-grid > .page-body"),
          subhead: document.querySelector(".page-grid > .page-subhead")
            ? box(".page-grid > .page-subhead") : null,
          firstSection: box(document.querySelector(".training-summary") ? ".training-summary" : ".page-body > section:first-of-type"),
          accountColumns: getComputedStyle(document.querySelector(".account-settings-stack") || document.body).gridTemplateColumns.split(" ").length,
          trainingColumns: getComputedStyle(document.querySelector(".training-summary") || document.body).display,
          dashboard: document.querySelector("main").classList.contains("dashboard-page"),
          panelRadius: document.querySelector(".dashboard-panel") ?
            getComputedStyle(document.querySelector(".dashboard-panel")).borderTopLeftRadius : null,
          profileFormColumns: getComputedStyle(document.querySelector(".account-profile-form") || document.body).gridTemplateColumns.split(" ").length,
          profilePadding: document.querySelector(".account-profile") ?
            parseFloat(getComputedStyle(document.querySelector(".account-profile")).paddingTop) : null,
          noOverflow: document.documentElement.scrollWidth <= innerWidth,
        };
      });
    }
    const { title, upload } = measures.files;
    const wide = width >= 1000;
    if (wide) assert.ok(title[2] > 880 && title[2] <= 1280);
    else assert.ok(title[2] <= 880);
    assert.equal(measures.account.accountColumns, 1);
    assert.ok(measures.account.profilePadding >= 16);
    assert.equal(measures.account.profileFormColumns, width >= 760 ? 2 : 1);
    assert.equal(measures.training.trainingColumns, "grid");
    assert.ok(Math.abs(title[1] - upload[1]) < 12, `Upload and Files title align at ${width}px`);
    assert.ok(Math.abs(title[0] + title[2] - upload[0] - upload[2]) < 1, `Upload stays inside the shared grid at ${width}px`);
    for (const [route, layout] of Object.entries(measures)) {
      const reference = measures.files;
      assert.deepEqual(layout.header, reference.header, `${route} header at ${width}`);
      assert.deepEqual(layout.title, reference.title, `${route} title at ${width}`);
      assert.deepEqual(layout.body, reference.body, `${route} content container at ${width}`);
      assert.deepEqual(layout.firstSection.slice(0, 2), reference.firstSection.slice(0, 2), `${route} content start at ${width}`);
      assert.equal(layout.header[0], layout.title[0]);
      assert.equal(layout.header[2], layout.title[2]);
      assert.equal(layout.noOverflow, true);
      assert.equal(layout.dashboard, true, route + " uses the shared dashboard styling");
      if (route !== "nutrition" && route !== "training") assert.equal(layout.panelRadius, "14px");

      if (layout.subhead) assert.deepEqual(layout.subhead, reference.subhead, `${route} subheader at ${width}`);
    }
    const authenticated = data["/auth/get-session"];
    data["/auth/get-session"] = { user: null };
    for (const route of ["/", "/sign-in"]) {
      await page.goto(base + route);
      const header = page.locator(".dacho-header-inner");
      await header.waitFor();
      const dimensions = await header.evaluate(el => {
        const bounds = el.getBoundingClientRect();
        return [bounds.x, bounds.y, bounds.width];
      });
      assert.deepEqual(dimensions, measures.files.header, route + " shares the app header width");
    }
    data["/auth/get-session"] = authenticated;
    console.log(`Shared grid aligned at ${width}px (${Math.round(title[2])}px content)`);
  }
} finally {
  await browser.close();
  server.close();
}
