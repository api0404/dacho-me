import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { chromium, webkit } from "playwright";

const testUrl = process.env.DACHO_TEST_POSTGRES_URL;
if (!testUrl) {
  console.log("Set DACHO_TEST_POSTGRES_URL to enable the PostgreSQL-backed standalone browser fixture.");
  process.exit(0);
}
const build = "../../server/dist/src/";
const { closePostgres, createPostgresPool, postgresPool } = await import(build + "shared/postgres.js");
const { migratePostgres } = await import("../../server/scripts/postgres-migrations.mjs");
const database = "browser_fixture_" + randomBytes(8).toString("hex");
const setup = createPostgresPool(testUrl);
await setup.query('CREATE DATABASE "' + database + '"');
const url = new URL(testUrl);
url.pathname = "/" + database;
process.env.DATABASE_URL = url.href;
const db = postgresPool();
await migratePostgres(db);
const directory = await mkdtemp(path.join(os.tmpdir(), "dacho-share-browser-"));
process.env.UPLOAD_DIR = path.join(directory, "uploads");
process.env.BETTER_AUTH_SECRET = "standalone-test-secret-with-more-than-thirty-two-characters";
process.env.EMAIL_TRANSPORT = "test";
const { buildApp } = await import(build + "app.js");
const { hashPassword } = await import(build + "shared/security.js");
const { setModules } = await import(build + "domains/identity/modules.js");
const { issuer, resource, clientId, claudeClientId } = await import(build + "domains/integrations/oauth.js");
const app = await buildApp();
const browser = await (process.env.PWA_ENGINE === "webkit" ? webkit : chromium).launch();

try {
  const now = Date.now();
  const owner = "fixture";
  const email = "fixture@example.test";
  const password = "fixture account password";
  await db.query('INSERT INTO identity."user" (id,name,email,"emailVerified","createdAt","updatedAt") VALUES ($1,$2,$3,true,$4,$4)',
    [owner, "Fixture", email, new Date(now)]);
  await db.query(`INSERT INTO identity.account (id,"accountId","providerId","userId",password,"createdAt","updatedAt")
    VALUES ($1,$1,'credential',$1,$2,$3,$3)`, [owner, await hashPassword(password),new Date(now)]);
  await setModules(owner, { files: true, atlas: false });
  await db.query(`INSERT INTO library.files
    (id,stored_name,original_name,mime,size,created_at,visibility,final_hash,password_hash,user_id)
    VALUES ('report','report.txt','Workshop report.txt','text/plain',12,$1,'public',$2,NULL,$3),
      ('protected','locked.txt','Private notes.txt','text/plain',12,$1,'protected',NULL,$4,$3)`,
    [new Date(now), "a".repeat(64), owner, await hashPassword("fixture share password")]);
  await db.query(`INSERT INTO library.collections (id,name,created_at,visibility,user_id)
    VALUES ('collection','Workshop files',$1,'public',$2)`, [new Date(now), owner]);
  await db.query("INSERT INTO library.collection_files (collection_id,file_id,user_id) VALUES ('collection','report',$1)", [owner]);
  const auth = await app.inject({
    method: "POST", url: "/auth/sign-in/email", headers: { host: "app.dacho.me", origin: issuer },
    payload: { email, password },
  });
  assert.equal(auth.statusCode, 200, auth.body);
  const cookie = auth.cookies.map(({ name, value }) => `${name}=${value}`).join("; ");
  const query = new URLSearchParams({
    client_id: clientId, redirect_uri: "https://chatgpt.com/connector_platform_oauth_redirect",
    response_type: "code", scope: "files:read", resource, state: "fixture",
    code_challenge_method: "S256",
    code_challenge: createHash("sha256").update("fixture-verifier".repeat(4)).digest("base64url"),
  });
  const passwordError = await app.inject({
    method: "POST", url: "/view/locked.txt",
    headers: { host: "f.dacho.me", origin: "https://f.dacho.me", "content-type": "application/x-www-form-urlencoded" },
    payload: "password=incorrect-password",
  });
  assert.equal(passwordError.statusCode, 401, passwordError.body);
  const surfaces = [
    [await app.inject({ url: "/view/report.txt", headers: { host: "f.dacho.me" } }), 200, "Workshop report.txt", "Open raw"],
    [await app.inject({ url: "/bundle/collection", headers: { host: "f.dacho.me" } }), 200, "Workshop files", "Download ZIP"],
    [passwordError, 401, "Protected file", null],
    [await app.inject({ url: "/missing-slug", headers: { host: "s.dacho.me" } }), 404, "link not found", "dacho.me"],
    [await app.inject({ url: "/oauth/authorize?" + query, headers: { host: "app.dacho.me", cookie } }), 200, "Connect ChatGPT to dacho.me", null],
    [await app.inject({ url: "/oauth/connections", headers: { host: "app.dacho.me", cookie } }), 200, "Connected apps", "Back to integrations"],
  ];
  const page = await browser.newPage();
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 840 });
    for (const [response, status, heading, link] of surfaces) {
      assert.equal(response.statusCode, status, response.body);
      await page.setContent(response.body);
      await page.getByRole("heading", { level: 1, name: heading, exact: true }).waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, heading);
      if (link) await page.getByRole("link", { name: link, exact: true }).waitFor();
      if (heading === "Connected apps") {
        assert.equal(await page.getByRole("link", { name: "Back to integrations", exact: true }).getAttribute("href"), "/more?settings=integrations");
        await page.getByRole("heading", { name: "No active connections", exact: true }).waitFor();
      }
      if (heading === "Protected file") {
        await page.getByRole("alert").getByText("Incorrect password.").waitFor();
        const input = page.getByLabel("Password", { exact: true });
        await input.focus();
        assert.equal(await input.evaluate(el => getComputedStyle(el).outlineStyle), "solid");
      }
      if (heading.startsWith("Connect ChatGPT")) {
        const allow = page.getByRole("button", { name: "Allow connection" });
        await allow.focus();
        await page.keyboard.press("Tab");
        assert.equal(await page.getByRole("button", { name: "Cancel", exact: true }).evaluate(el => el === document.activeElement), true);
      }
    }
  }
  const claudeCallback = "https://claude.ai/api/mcp/auth_callback";
  const consentQuery = new URLSearchParams(query);
  consentQuery.set("client_id", claudeClientId);
  consentQuery.set("redirect_uri", claudeCallback);
  await page.route(issuer + "/oauth/**", async route => {
    const request = route.request();
    const url = new URL(request.url());
    const headers = await request.allHeaders();
    if (request.method() === "POST") assert.equal(headers.origin, issuer);
    const response = await app.inject({
      method: request.method(), url: url.pathname + url.search,
      headers: { ...headers, host: url.host, cookie }, payload: request.postData() ?? undefined,
    });
    // The production proxy adds its own CSP in addition to the server policy.
    await route.fulfill({ status: response.statusCode, body: response.body, headers: {
      "content-type": String(response.headers["content-type"]),
      "referrer-policy": String(response.headers["referrer-policy"]),
      "content-security-policy": String(response.headers["content-security-policy"]) + ", form-action 'self'",
    } });
  });
  await page.route(claudeCallback + "?*", async route => {
    assert.equal((await route.request().allHeaders()).referer, undefined);
    await route.fulfill({ body: "Claude callback received" });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(issuer + "/oauth/authorize?" + consentQuery);
  await page.getByRole("button", { name: "Allow connection" }).click();
  await page.waitForURL(claudeCallback + "?*");
  const returned = new URL(page.url());
  assert.equal(returned.searchParams.get("state"), "fixture");
  assert.ok(returned.searchParams.get("code"));
  await page.getByText("Claude callback received").waitFor();
  console.log("Verified six standalone share and connection pages at 320px and 1280px.");
} finally {
  await browser.close();
  await app.close();
  await closePostgres();
  await setup.query('DROP DATABASE "' + database + '"');
  await setup.end();
  await rm(directory, { recursive: true, force: true });
}
