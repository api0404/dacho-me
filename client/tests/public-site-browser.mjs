import assert from "node:assert/strict";
import { readFile, mkdir } from "node:fs/promises";
import { chromium } from "playwright";
import { documentShell, profileHtml, profileStructuredData, publicMetadata, informationPages } from "../../server/dist/src/domains/identity/public-html.js";
import { renderTypedPage } from "../../server/dist/src/domains/identity/public-page-blocks.js";
const base = process.env.FRONTEND_TEST_URL;
const shell = await readFile(new URL("../dist/index.html", import.meta.url), "utf8");
const copy = JSON.parse(await readFile(new URL("../../server/templates/public-homepage.json", import.meta.url), "utf8"));
const profile = { ...copy, name: "Nikolas Dacho", bio: "technology, metabolism & enjoying life", seoTitle: copy.seoTitle.replace("{name}", "Nikolas Dacho"), indexable: true, root: true, slug: "", path: "/", image: null, instagram: "", github: "", website: "", links: [{ label: "instagram", url: "https://www.instagram.com/n.dacho/", pinned: false }, { label: "github", url: "https://github.com/api0404", pinned: false }] };
const project = {...profile, name:"Fixture project", root:false, slug:"fixture-project", path:"/fixture-project", pageType:"project",layoutWidth:"wide",image:null,blocks:[
  {id:"overview",kind:"text",title:"Overview",text:"## A typed section\n**Example content**"},
  {id:"faq",kind:"accordion",title:"FAQ",items:[{title:"How does it work?",text:"An accessible answer."}]},
  {id:"code",kind:"code",title:"Example",language:"json",code:"{\"action\":\"describe_tools\"}"}
]};
project.renderedHtml=renderTypedPage(project,id=>"/api/profile/asset?id="+id);
let saved;
let previewed;
let profileRequests = 0;
const user = { id: "owner", name: "Private account name", email: "private@example.test", role: "admin" };
const editorPage = { ...profile, id: "homepage", featured: profile.featured.map(item => ({ ...item, kind: "link" })) };
const browser = await chromium.launch();
const screenshots = "/tmp/dacho-public-review";
await mkdir(screenshots, { recursive: true });
try {
  for (const javascript of [false, true]) {
    const context = await browser.newContext({ javaScriptEnabled: javascript, serviceWorkers: "block" });
    const page = await context.newPage();
    await page.route("https://dacho.me/**", async route => {
      const url = new URL(route.request().url());
      if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: documentShell(shell, profile.seoTitle, publicMetadata(profile.seoTitle, profile.seoDescription, "/", true) + profileStructuredData(profile), profileHtml(profile), profile) });
      if (url.pathname === "/fixture-project") return route.fulfill({ contentType:"text/html", body:documentShell(shell,project.name,publicMetadata(project.name,project.bio,project.path,false)+profileStructuredData(project),profileHtml(project),project) });
      if (url.pathname === "/api/profile") { profileRequests++; return route.fulfill({ json: profile }); }
      if (["/privacy", "/support"].includes(url.pathname)) {
        const info = informationPages[url.pathname.slice(1)];
        return route.fulfill({ contentType: "text/html", body: documentShell(shell, info.title + " · dacho.me", publicMetadata(info.title, info.description, url.pathname, true), `<main class="account-page page-grid site-frame"><h1>${info.title}</h1><div class="page-body dashboard-stack site-information">${info.html}</div></main>`) });
      }
      return route.fulfill({ response: await route.fetch({ url: base + url.pathname }) });
    });
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      for (const theme of ["dark", "light"]) {
        await page.addInitScript(theme => localStorage.setItem("dacho-theme", theme), theme);
        await page.goto("https://dacho.me/");
        await page.getByRole("heading", { name: profile.name, exact: true }).waitFor();
        await page.getByText(profile.introduction, { exact: true }).waitFor();
        assert.equal(await page.title(), profile.seoTitle);
        assert.equal(await page.locator("main").count(), 1);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await page.screenshot({ path: `${screenshots}/home-${width}-${theme}-${javascript ? "js" : "html"}.png`, fullPage: true });
      }
    }
    for (const width of [320,1280]) {
      await page.setViewportSize({width,height:900});
      await page.goto("https://dacho.me/fixture-project");
      await page.getByRole("heading",{name:"Fixture project",exact:true}).waitFor();
      await page.getByRole("heading",{name:"A typed section",exact:true}).waitFor();
      await page.getByText("How does it work?",{exact:true}).click();
      await page.getByText("An accessible answer.",{exact:true}).waitFor({state:"visible"});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      assert.equal(await page.locator("main").count(),1);
    }
    for (const path of ["/privacy", "/support"]) {
      await page.setViewportSize({ width: 390, height: 900 });
      await page.goto("https://dacho.me" + path);
      await page.getByRole("heading", { name: informationPages[path.slice(1)].title, exact: true }).waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.screenshot({ path: `${screenshots}/${path.slice(1)}-${javascript ? "js" : "html"}.png`, fullPage: true });
    }
    await context.close();
  }
  assert.equal(profileRequests, 0, "initial public data avoids a duplicate fetch/loading screen");
  let authenticated = true;
  const page = await browser.newPage({ viewport: { width: 390, height: 900 }, serviceWorkers: "block" });
  await page.route("https://app.dacho.me/**", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (["/sign-in", "/sign-up"].includes(url.pathname)) {
      const info = informationPages[url.pathname.slice(1)];
      return route.fulfill({ contentType: "text/html", body: documentShell(shell, info.title + " · dacho.me", publicMetadata(info.title, info.description, url.pathname, false, "/favicon-sun.png", "website", "https://app.dacho.me"), `<main class="account-page page-grid site-frame"><h1>${info.title}</h1></main>`) });
    }
    if (url.pathname === "/auth/get-session") return route.fulfill({ json: { user: authenticated ? user : null, session: authenticated ? { token: "test" } : null } });
    if (url.pathname === "/api/account/access") return route.fulfill({ json: { modules: { files: true, nutrition: true, weight: true, boostcamp: true } } });
    if (url.pathname === "/api/account/public-pages") return route.fulfill({ json: { pages: [editorPage], collections: [], canCreateMultiple: true } });
    if (url.pathname === "/api/account/public-pages/preview") {
      previewed = request.postDataJSON();
      return route.fulfill({ json: { html: '<a href="#preview-link">Preview link</a>' } });
    }
    if (url.pathname === "/api/account/public-pages/homepage") {
      saved = request.postDataJSON();
      return route.fulfill({ json: { id: "homepage" } });
    }
    if (url.pathname.startsWith("/api/")) return route.fulfill({ json: {} });
    return route.fulfill({ response: await route.fetch({ url: base + (url.pathname === "/pages" ? "/" : url.pathname) }) });
  });
  await page.goto("https://app.dacho.me/pages");
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByLabel("Introduction", { exact: true }).fill("Edited public introduction.");
  await page.getByRole("button", { name: "Preview page", exact: true }).click();
  const previewLink = page.getByRole("link", { name: "Preview link", exact: true });
  await previewLink.waitFor();
  assert.equal(previewed.introduction, "Edited public introduction.");
  await page.getByLabel("Preview device").selectOption("mobile");
  assert.ok(await page.locator(".page-preview-mobile").isVisible());
  const editorUrl = page.url();
  await previewLink.click();
  assert.equal(page.url(), editorUrl);
  await page.getByRole("button", { name: "Close preview", exact: true }).click();
  await previewLink.waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "Preview page", exact: true }).click();
  await previewLink.waitFor();
  assert.equal(await page.getByLabel("Preview device").inputValue(), "mobile");
  await page.getByRole("button", { name: "Close preview", exact: true }).click();
  assert.equal(await page.getByLabel("Search title", { exact: true }).isVisible(), false);
  await page.getByText("Address & search settings", { exact: true }).click();
  await page.getByLabel("Search title", { exact: true }).fill("My public title");
  await page.getByLabel("Search description", { exact: true }).fill("My public description.");
  await page.getByLabel("Allow search engines").uncheck();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.screenshot({ path: `${screenshots}/editor-mobile.png`, fullPage: true });
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", { name: "Publish changes", exact: true }).click();
  await page.getByText("Changes are live.", { exact: true }).waitFor();
  assert.equal(saved.introduction, "Edited public introduction.");
  assert.equal(saved.seoTitle, "My public title");
  assert.equal(saved.indexable, false);
  assert.equal(saved.bio, profile.bio);
  assert.equal(saved.links[0].url, profile.links[0].url);
  authenticated = false;
  for (const path of ["/sign-in", "/sign-up"]) {
    await page.goto("https://app.dacho.me" + path);
    await page.getByLabel("Email", { exact: true }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.equal(await page.locator('meta[name="robots"]').getAttribute("content"), "noindex, follow");
    await page.screenshot({ path: `${screenshots}/${path.slice(1)}.png`, fullPage: true });
  }
  console.log("Public HTML/JS, light/dark, mobile/desktop, no overflow, no duplicate fetch, and editor save passed. Screenshots: " + screenshots);
} finally { await browser.close(); }
