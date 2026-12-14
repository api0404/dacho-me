import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const web = fileURLToPath(new URL("../dist", import.meta.url));
const data = {
  "/api/account/public-pages": { pages: [], collections: [], canCreateMultiple: false },
  "/auth/list-sessions": [],
  "/api/weight/body/readings": { fields: ["Waist circumference (cm)"], notes: true, rows: [] },
  "/api/training/settings": { connected: true, logSource: "log", planSource: "plan" },
  "/api/weight/settings": { connected: false, source: null, target: 85 },
  "/api/nutrition/history": { days: [] },
  "/api/nutrition/foods": { foods: [] },
  "/api/nutrition/day": { day: "2026-12-09", count: 0, totals: { kcal: null, protein: null, carbs: null, fat: null }, entries: [] },
  "/api/nutrition/goals": { kcal: 3250, protein: 180, carbs: 408, fat: 100 },
  "/auth/get-session": { user: { id: "tester", name: "Tester", role: "admin" } },
  "/api/account/profile": { name: "Tester", email: "test@example.test", modules: { files: true, boostcamp: true, nutrition: true, weight: true } },
  "/api/admin/users": { users: [] },
  "/api/admin/invites": { invites: [] },
  "/api/training/sports/summary": { sessions: 0, reviewRequired: 0, sports: [], latest: [] },
  "/api/training/analytics": { connected: true, logSource: "log", planSource: "plan", program: { days: [], sets: null, versions: [], omitted: 0 }, sessions: [], omitted: 0 },
  "/api/boostcamp/settings": {},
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
  if (url.pathname === "/api/profile") {
    const slug = url.searchParams.get("slug");
    const profile = { slug, name: slug ? "Public tester" : "Home tester", path: slug ? "/" + slug : "/", root: !slug };
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(profile));
    return;
  }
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
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const leadingToolbar = ":scope > .page-toolbar:first-child, :scope > :first-child > .page-toolbar:first-child";
  function toolbarCentered(body, selector) {
    const toolbar = body.querySelector(selector);
    if (!toolbar) return null;
    const bounds = toolbar.getBoundingClientRect();
    const content = [...toolbar.children].map(element => element.getBoundingClientRect()).filter(rect => rect.height);
    const top = Math.min(...content.map(rect => rect.top));
    const bottom = Math.max(...content.map(rect => rect.bottom));
    return Math.abs((top + bottom) / 2 - (body.getBoundingClientRect().top + bounds.bottom) / 2) <= 1;
  }
  for (const width of [320, 390, 768, 999, 1024, 1280, 1600]) {
    await page.setViewportSize({ width, height: 844 });
    const measures = {};
    for (const route of ["files", "nutrition", "weight", "training", "account", "admin"]) {
      await page.goto(`${base}/${route}`);
      const body = page.locator(".page-grid > .page-body");
      await body.locator("section:visible").first().waitFor();
      if (route === "account") await page.locator(".account-profile").waitFor();
      measures[route] = await page.evaluate(() => {
        const box = selector => {
          const bounds = document.querySelector(selector).getBoundingClientRect();
          return [bounds.x, bounds.y, bounds.width];
        };
        return {
          header: box(".dacho-header-inner"),
          upload: document.querySelector(".files-upload-action") ? box(".files-upload-action") : null,
          title: box(".page-grid > :is(h1, .page-heading)"),
          body: box(".page-grid > .page-body"),
          subhead: document.querySelector(".page-grid > .page-subhead")
            ? box(".page-grid > .page-subhead") : null,
          leadingToolbar: !!document.querySelector(".page-body > .page-toolbar:first-child, .page-body > :first-child > .page-toolbar:first-child"),
          firstContent: (() => { const el = [...document.querySelector(".page-body").children].find(el => !el.hidden && getComputedStyle(el).display !== "none"); const rect = el.getBoundingClientRect(); return [rect.x, rect.y, rect.width]; })(),
          accountColumns: getComputedStyle(document.querySelector(".account-settings-stack") || document.body).gridTemplateColumns.split(" ").length,
          trainingColumns: getComputedStyle(document.querySelector(".training-page > .page-body") || document.body).display,
          dashboard: document.querySelector("main").classList.contains("dashboard-page"),
          panelRadius: document.querySelector(".dashboard-panel") ?
            getComputedStyle(document.querySelector(".dashboard-panel")).borderTopLeftRadius : null,
          profileColumns: getComputedStyle(document.querySelector(".account-profile") || document.body).gridTemplateColumns.split(" ").length,
          profilePadding: document.querySelector(".account-profile") ?
            parseFloat(getComputedStyle(document.querySelector(".account-profile")).paddingTop) : null,
          noOverflow: document.documentElement.scrollWidth <= innerWidth,
        };
      });
      const centered = await body.evaluate(toolbarCentered, leadingToolbar);
      if (centered !== null) assert.ok(centered, `${route} toolbar is vertically centered at ${width}px`);
    }
    // Home uses the same content width as every workspace tab, even though its toolbar differs.
    await page.goto(base + "/home");
    await page.getByRole("button", { name: "Customize Home", exact: true }).waitFor();
    const home = await page.locator(".home-page > .page-body").evaluate(el => {
      const bounds = el.getBoundingClientRect();
      return { x: bounds.x, width: bounds.width, noOverflow: document.documentElement.scrollWidth <= innerWidth };
    });
    assert.equal(home.x, measures.files.body[0], `Home content inset at ${width}px`);
    assert.equal(home.width, measures.files.body[2], `Home content width at ${width}px`);
    assert.equal(home.noOverflow, true, `Home does not overflow at ${width}px`);
    assert.equal(await page.locator(".home-page > .page-body").evaluate(toolbarCentered, leadingToolbar), true,
      `Home toolbar contents are centered between its edges at ${width}px`);

    if (width < 740) {
      for (const [route, layout] of Object.entries(measures)) {
        assert.equal(layout.noOverflow, true, route + " has no mobile overflow");
        assert.equal(layout.body[0], measures.files.body[0], route + " shares the mobile content inset");
        assert.equal(layout.body[2], measures.files.body[2], route + " shares the mobile content width");
      }
      assert.equal(await page.locator(".mobile-app-header").isVisible(), true);
      assert.equal(await page.locator(".dacho-menu-toggle").isVisible(), false);
      console.log(`Mobile app shell aligned at ${width}px`);
      continue;
    }
    const { title, upload } = measures.files;
    const wide = width >= 1000;
    if (wide) assert.ok(title[2] > 880 && title[2] <= 1280);
    else assert.ok(title[2] <= 880);
    assert.equal(measures.account.accountColumns, 1);
    assert.ok(measures.account.profilePadding >= 16, JSON.stringify({width,account:measures.account}));
    assert.equal(measures.account.profileColumns, width >= 760 ? 2 : 1);
    assert.equal(measures.training.trainingColumns, "grid");
    assert.ok(Math.abs(title[1] - upload[1]) < 12, `Upload and Files title align at ${width}px`);
    assert.ok(Math.abs(title[0] + title[2] - upload[0] - upload[2]) < 1, `Upload stays inside the shared grid at ${width}px`);
    for (const [route, layout] of Object.entries(measures)) {
      const reference = measures.files;
      assert.deepEqual(layout.header, reference.header, `${route} header at ${width}`);
      assert.deepEqual(layout.title, reference.title, `${route} title at ${width}`);
      assert.deepEqual(layout.body, reference.body, `${route} content container at ${width}`);
      assert.equal(layout.firstContent[0], reference.firstContent[0], `${route} content inset at ${width}`);
      assert.equal(layout.firstContent[1], layout.leadingToolbar ? layout.body[1] + 1 : reference.firstContent[1],
        `${route} content start at ${width}`);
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

  // Populated Activity charts must not enlarge the page or trigger mobile zoom.
  const dayStart = Date.parse("2026-11-29T00:00:00Z");
  const buckets = Array.from({ length: 24 }, (_, hour) => ({
    start: new Date(dayStart + hour * 3600000).toISOString(),
    end: new Date(dayStart + (hour + 1) * 3600000).toISOString(),
    steps: hour < 9 ? 0 : hour * 25, complete: true,
  }));
  data["/api/activity/history"] = {
    connected: true, source: "activity", timezone: "UTC",
    from: "2026-11-01", to: "2026-11-30",
    days: [{ day: "2026-11-29", steps: 6000, capturedAt: "2026-11-30T12:00:00Z", buckets }],
  };
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 860 });
    await page.goto(base + "/training");
    await page.locator(".activity-combined").waitFor();
    const overviewWidth = await page.locator(".page-body").evaluate(el => el.getBoundingClientRect().width);
    await page.getByRole("navigation",{name:"Activity"}).getByRole("link",{name:"Movement",exact:true}).click();
    await page.locator(".activity-heatmap").waitFor();
    await page.locator(".activity-hour").first().waitFor();
    const firstWithSteps = page.getByRole("button", { name: "09:00, 225 steps", exact: true });
    assert.equal(await firstWithSteps.getAttribute("aria-pressed"), "true");
    await page.waitForFunction(() => {
      const hour = document.querySelector(".activity-hour[aria-pressed=true]").getBoundingClientRect();
      const bounds = document.querySelector(".activity-hour-scroll").getBoundingClientRect();
      return hour.left >= bounds.left - 1 && hour.right <= bounds.right + 1;
    });
    if (width === 1280) {
      const firstStat = await page.locator(".activity-movement-summary > :first-child").boundingBox();
      const history = await page.getByRole("region", { name: "Daily history" }).boundingBox();
      assert.ok(Math.abs(firstStat.width - history.width) < 1);
      const chart = await page.locator(".activity-hour-scroll").boundingBox();
      assert.ok(chart.height > history.height * .65, "the plot fills the tall section beside daily history");
    }
    const rowHeight=await page.locator(".activity-calendar .activity-date").first().evaluate(button=>button.getBoundingClientRect().height);
    assert.ok(rowHeight>=44,"calendar date selection remains touch-friendly");
    if (width < 740) {
      await page.evaluate(() => scrollTo(0, 400));
      const toolbarTop = await page.locator(".page-toolbar").evaluate(el => el.getBoundingClientRect().top);
      const tabsBottom = await page.locator(".page-tabs").evaluate(el => el.getBoundingClientRect().bottom);
      assert.ok(Math.abs(toolbarTop - tabsBottom) <= 2, "date toolbar sticks directly below the section tabs");
      await page.evaluate(() => scrollTo(0, 0));
    }

    const layout = await page.evaluate(() => {
      const body = document.querySelector(".page-body");
      const bounds = body.getBoundingClientRect();
      const scrollers = [...document.querySelectorAll(".activity-hour-scroll, .activity-heatmap-scroll")];
      return {
        width: bounds.width,
        documentFits: document.documentElement.scrollWidth <= innerWidth,
        chartsFit: scrollers.every(el => {
          const box = el.getBoundingClientRect();
          return box.left >= bounds.left - 1 && box.right <= bounds.right + 1;
        }),
        chartsScroll: scrollers.every(el => el.scrollWidth > el.clientWidth),
      };
    });
    assert.equal(layout.width, overviewWidth, `Activity uses the shared content width at ${width}px`);
    assert.equal(layout.documentFits, true, `Activity document overflow at ${width}px`);
    assert.equal(layout.chartsFit, true, `Activity chart containment at ${width}px`);
    if (width < 400) assert.equal(layout.chartsScroll, true, `Activity charts scroll internally at ${width}px`);
  }

  const privateViews = [
    ["/home", "Home", ".home-cards"],
    ["/more", "More", "main .app-account-menu"],
    ["/files", "Files", "#library", "Library"],
    ["/files#upload", "Files", "#upload", "Library"],
    ["/files#collections", "Files", "#collections", "Collections"],
    ["/files#links", "Files", "#links", "Short links"],
    ["/nutrition", "Nutrition", ".page-body section", "Today"],
    ["/nutrition#history", "Nutrition", ".page-body section", "History"],
    ["/nutrition#foods", "Nutrition", ".page-body section", "Foods"],
    ["/nutrition#settings", "Nutrition", ".settings-detail form"],
    ["/weight", "Body", ".page-body section", "Weight"],
    ["/weight#body", "Body", ".page-body section", "Measurements"],
    ["/weight?view=body", "Body", ".page-body section", "Measurements"],
    ["/training", "Activity", ".activity-combined", "Overview"],
    ["/training#sessions", "Activity", '.page-toolbar input[aria-label="Filter sessions"]', "Training"],
    ["/training?view=program", "Activity", ".training-program", "Training"],
    ["/training?view=sessions", "Activity", '.page-toolbar input[aria-label="Filter sessions"]', "Training"],
    ["/training?view=exercises", "Activity", ".training-progression", "Training"],
    ["/account", "Profile", ".account-profile"],
    ["/account#security", "Security", ".account-sessions"],
    ["/account#data", "Data & privacy", ".page-body section"],
    ["/admin", "Admin", ".page-body section"],
    ["/pages", "Pages", "#pages-list-title"],
  ];
  const publicViews = [
    ["/", "Home tester", ".profile-layout"],
    ["/tester", "Public tester", ".profile-layout"],
    ["/sign-in", "Sign in", "form"],
    ["/sign-up", "Create account", "form"],
    ["/forgot-password", "Reset password", "form"],
    ["/reset-password", "Choose a new password", "form"],
    ["/verify-email", "Verify email", "form"],
    ["/privacy", "Privacy", ".site-information"],
    ["/support", "Support", "form"],
    ["/missing/route", "nothing here.", ".missing-page"],
    ["/landmarking/old-project", "nothing here.", ".missing-page"],
  ];
  const admin = data["/auth/get-session"];
  for (const width of [320, 375, 390, 430, 1280]) {
    await page.setViewportSize({ width, height: 860 });
    for (const [session, views] of [[admin, privateViews], [{ user: null }, publicViews]]) {
      data["/auth/get-session"] = session;
      for (const [url, title, ready, active] of views) {
        await page.goto(base + url);
        await page.getByRole("heading", { level: 1, name: title, exact: true }).waitFor();
        await page.locator(ready).filter({ visible: true }).first().waitFor().catch(error => { throw new Error(url + " did not render " + ready, { cause: error }); });
        assert.equal(await page.locator("main h1").count(), 1, url);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${url} at ${width}px`);
        if (["/account", "/account#security"].includes(url)) {
          const sidebar = page.locator(".settings-navigation .settings-group").first();
          const detail = page.locator(".settings-detail .dashboard-panel").first();
          await detail.waitFor();
          if (width >= 1000) {
            await sidebar.waitFor();
            const [sidebarBox, detailBox] = await Promise.all([sidebar.boundingBox(), detail.boundingBox()]);
            assert.ok(sidebarBox && detailBox && Math.abs(sidebarBox.y - detailBox.y) <= 1, `${url}: settings cards align at ${width}px`);
          } else {
            assert.equal(await sidebar.isVisible(), false, "Sidebar stays hidden on mobile");
            assert.equal(await page.locator(".settings-detail").evaluate(el => getComputedStyle(el).paddingBlockStart), "0px", "No extra top spacing on mobile");
          }
        }
        // Empty fixture lists still need enough room to exercise actual sticky positioning.
        const toolbar=page.locator('main .page-body .page-toolbar').filter({visible:true}).first();
        if(views===privateViews&&await toolbar.count()){
          // Hash navigation restores scroll on the next animation frame. Scroll
          // the fixture after that frame instead of racing the restoration.
          await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
          await toolbar.evaluate(el=>{const space=document.createElement('div');space.dataset.stickySpacer='';space.style.height='1400px';el.parentElement.append(space);});
          await page.evaluate(()=>scrollTo({top:0,behavior:"instant"}));
          const start=await toolbar.evaluate(el=>el.getBoundingClientRect().top);
          await page.evaluate(top=>scrollTo({top:top+350,behavior:"instant"}),start);
          const stickyTarget = await toolbar.elementHandle();
          await page.waitForFunction(el =>
            Math.abs(el.getBoundingClientRect().top - parseFloat(getComputedStyle(el).top)) <= 2,
          stickyTarget, { timeout: 5000 }).catch(() => undefined);
          await stickyTarget.dispose();
          const sticky=await toolbar.evaluate(el=>({top:el.getBoundingClientRect().top,expected:parseFloat(getComputedStyle(el).top)}));
          assert.ok(Math.abs(sticky.top-sticky.expected)<=2,`${url}: toolbar stays visible at ${width}px: ${JSON.stringify(sticky)}`);
          await page.evaluate(()=>{document.querySelectorAll('[data-sticky-spacer]').forEach(el=>el.remove());scrollTo(0,0);});
        }
        if (active) {
          const current = page.locator(".page-tabs [aria-current]");
          assert.equal(await current.count(), 1, url);
          assert.equal(await current.textContent(), active, url);
        }
      }
    }
    data["/auth/get-session"] = admin;
    await page.goto(base + "/files");
    const shortLinks = page.locator(".page-tabs").getByRole("link", { name: "Short links" });
    await shortLinks.waitFor();
    await shortLinks.focus();
    assert.equal(await shortLinks.evaluate(el => getComputedStyle(el).outlineStyle), "solid");
    await page.keyboard.press("Enter");
    await page.locator("#links").waitFor();
    await page.waitForFunction(() => document.querySelector("#links h2") === document.activeElement);
    console.log(`Checked ${privateViews.length + publicViews.length} routes and views at ${width}px`);
  }

  const startup = Promise.withResolvers();
  const profileRequest = Promise.withResolvers();
  const appScript = "**/assets/index-*.js";
  const profileRead = "**/api/profile?slug=tester";
  await page.route(appScript, async route => { await startup.promise; await route.continue(); });
  await page.route(profileRead, async route => { await profileRequest.promise; await route.continue(); });
  try {
    await page.goto(base + "/tester", { waitUntil: "commit" });
    await page.locator("#app > main .skeleton-heading").waitFor();
    startup.resolve();
    await page.locator(".profile-loading .skeleton-portrait").waitFor();
  } finally {
    startup.resolve();
    profileRequest.resolve();
  }
  await page.getByRole("heading", { name: "Public tester", exact: true }).waitFor();
  await page.unroute(appScript);
  await page.unroute(profileRead);

  const portraitResponse = Promise.withResolvers();
  const portraitEndpoint = "**/assets/test-profile-photo.svg";
  const profileEndpoint = "**/api/profile?slug=with-photo";
  await page.route(profileEndpoint, route => route.fulfill({
    json: { name: "Photo tester", path: "/with-photo", root: false, image: "/assets/test-profile-photo.svg" },
  }));
  await page.route(portraitEndpoint, async route => {
    await portraitResponse.promise;
    await route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="300"/>' });
  });
  try {
    await page.goto(base + "/with-photo", { waitUntil: "domcontentloaded" });
    await page.locator(".portrait-skeleton").waitFor();
  } finally {
    portraitResponse.resolve();
  }
  await page.locator(".portrait-uncropped img").waitFor();
  await page.locator(".portrait-skeleton").waitFor({ state: "hidden" });
  await page.unroute(portraitEndpoint);
  await page.unroute(profileEndpoint);

  await page.emulateMedia({ reducedMotion: "reduce" });
  data["/api/nutrition/history"] = { days: [] };
  data["/api/nutrition/goals"] = { kcal: 2500, protein: 160, fat: 80, carbs: 280 };
  for (const [url, endpoint, label, layout] of [
    ["/tester", "**/api/profile?slug=tester", "Loading profile…", "profile"],
    ["/nutrition#history", "**/api/nutrition/history?*", "Loading history…", "list"],
    ["/weight#body", "**/api/weight/body/readings", "Loading body measurements…", "form"],
    ["/more?settings=body", "**/api/weight/settings", "Loading preferences…", "list"],
    ["/pages", "**/api/account/public-pages", "Loading your pages…", "list"],
    ["/files#collections", "**/api/bundles", "Loading collections…", "list"],
    ["/files#links", "**/api/links", "Loading short links…", "list"],
    ["/admin", "**/api/admin/users", "Loading users…", "list"],
  ]) {
    const request = Promise.withResolvers();
    await page.route(endpoint, async route => { await request.promise; await route.continue(); });
    const skeleton = page.locator(`.loading-skeleton[data-layout="${layout}"]`).filter({ hasText: label });
    try {
      await page.goto(base + url);
      const block = skeleton.locator(".skeleton-block").first();
      await block.waitFor();
      assert.equal(await block.evaluate(element => getComputedStyle(element).animationName), "none", url);
    } finally {
      request.resolve();
    }
    await skeleton.waitFor({ state: "hidden" });
    await page.unroute(endpoint);
  }

  // Guided and quick entry use the same draft and submit one ordinary session.
  await page.setViewportSize({ width: 390, height: 844 });
  let measurementWrite;
  let measurementWrites = 0;
  const measurementEndpoint = "**/api/weight/body/readings";
  await page.route(measurementEndpoint, async route => {
    if (route.request().method() === "POST") {
      measurementWrites++;
      measurementWrite = route.request().postDataJSON();
      await route.fulfill({ json: {
        id: "wizard-session", day: measurementWrite.day, revision: "1",
        values: Object.entries(measurementWrite.values).map(([field, value]) => ({ field, value })),
        notes: measurementWrite.notes,
      } });
      return;
    }
    await route.fulfill({ json: {
      fields: ["Height (cm)", "Waist circumference (cm)", "Custom (cm)"],
      notes: true,
      rows: [{ id: "previous", day: "2026-12-01", revision: "1", notes: "", values: [{ field: "Waist circumference (cm)", value: 80 }] }],
    } });
  });
  await page.goto(base + "/weight#body");
  await page.getByRole("button", { name: "Guided session", exact: true }).click();
  await page.getByRole("heading", { name: "Prepare your session" }).waitFor();
  await page.getByRole("button", { name: "Start measurements" }).click();
  const wizard = page.locator(".measurement-wizard");
  await wizard.getByRole("heading", { name: "Height (cm)", exact: true }).waitFor();
  await wizard.getByRole("img", { name: "Illustration: Height" }).waitFor();
  await wizard.getByRole("spinbutton").fill("187");
  await wizard.getByRole("button", { name: "Continue" }).click();
  await wizard.getByRole("heading", { name: "Waist circumference (cm)", exact: true }).waitFor();
  await wizard.getByText("Previous reading: 80").waitFor();
  await wizard.getByRole("spinbutton").fill("82");
  await wizard.getByRole("button", { name: "Continue" }).click();
  await wizard.getByRole("heading", { name: "Custom (cm)", exact: true }).waitFor();
  assert.equal(await wizard.getByRole("img").count(), 0);
  await wizard.getByRole("button", { name: "Skip", exact: true }).click();
  await wizard.getByRole("heading", { name: "Review measurements" }).waitFor();
  await wizard.locator(".measurement-review").filter({ hasText: "Waist circumference" }).getByRole("button", { name: "Edit" }).click();
  assert.equal(await wizard.getByRole("spinbutton").inputValue(), "82");
  await wizard.getByRole("spinbutton").fill("81.5");
  await wizard.getByRole("button", { name: "Continue" }).click();
  await wizard.getByRole("button", { name: "Skip", exact: true }).click();
  await wizard.getByRole("button", { name: "Switch to quick entry" }).click();
  await page.getByRole("button", { name: "Guided session", exact: true }).click();
  await wizard.getByRole("heading", { name: "Review measurements" }).waitFor();
  assert.equal(measurementWrites, 0);
  await wizard.getByRole("button", { name: "Save session", exact: true }).click();
  await page.getByText("Session saved.", { exact: true }).waitFor();
  assert.equal(measurementWrites, 1);
  assert.deepEqual(measurementWrite.values, { "Height (cm)": 187, "Waist circumference (cm)": 81.5 });
  assert.ok(measurementWrite.booking);
  await page.unroute(measurementEndpoint);

  let finishLoading;
  const loadingBarrier = new Promise(resolve => { finishLoading = resolve; });
  await page.route("**/api/training/analytics", async route => {
    await loadingBarrier;
    await route.fulfill({ status: 503, json: { error: "Training service unavailable." } });
  });
  await page.goto(base + "/training");
  await page.locator(".activity-combined .activity-combined-summary").waitFor();
  finishLoading();
  await page.getByRole("alert").getByText("Training service unavailable.").waitFor();
  assert.equal(await page.locator(".loading-skeleton").filter({ hasText: "Loading training data…" }).count(), 0);
  await page.unroute("**/api/training/analytics");
  await page.getByRole("button", { name: "Retry" }).click();
  await page.locator(".activity-combined").waitFor();
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  server.close();
}
