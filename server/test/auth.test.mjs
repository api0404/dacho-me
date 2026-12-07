import assert from "node:assert/strict";
import fs, { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";

const root = await mkdtemp(path.join(os.tmpdir(), "dacho-auth-test-"));
process.env.UPLOAD_DIR = path.join(root, "uploads");
process.env.BETTER_AUTH_SECRET =
  "test-secret-with-at-least-thirty-two-characters";
process.env.EMAIL_TRANSPORT = "test";
process.env.DACHO_SPA_INDEX = path.join(root, "index.html");
await writeFile(process.env.DACHO_SPA_INDEX, `<!doctype html><html><head><title>dacho.me</title></head><body><div id="app"><p>Loading</p></div></body></html>`);
process.env.NODE_ENV = "production";

const buildRoot = process.env.DACHO_TEST_BUILD_DIR || "../dist";
const { buildApp } = await import(`${buildRoot}/src/app.js`);
const { db } = await import(`${buildRoot}/src/shared/database.js`);
const { hashPassword, id, now, tokenHash } =
  await import(`${buildRoot}/src/shared/security.js`);
const { sentEmails } = await import(`${buildRoot}/src/domains/identity/email.js`);
let server;
let origin;

before(async () => {
  const userId = id(),
    timestamp = now();
  db.prepare(
    "INSERT INTO user (id,name,email,emailVerified,createdAt,updatedAt,role) VALUES (?,?,?,?,?,?,?)",
  ).run(userId, "Admin", "admin@example.com", 1, timestamp, timestamp, "admin");
  db.prepare(
    "INSERT INTO account (id,accountId,providerId,userId,password,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?)",
  ).run(
    id(),
    userId,
    "credential",
    userId,
    await hashPassword("correct horse battery"),
    timestamp,
    timestamp,
  );
  server = await buildApp();
  origin = await server.listen({ port: 0, host: "127.0.0.1" });
});
after(async () => {
  await server?.close();
  db.close();
});

let requestNumber = 1;
const request = (route, options = {}) =>
  new Promise((resolve, reject) => {
    const body = options.body || null;
    const target = new URL(origin);
    const req = http.request(
      {
        hostname: target.hostname,
        port: target.port,
        path: route,
        method: options.method || "GET",
        headers: {
          host: "dacho.me",
          origin: "https://dacho.me",
          "x-real-ip": `192.0.2.${requestNumber++}`,
          ...(options.headers || {}),
          ...(body ? { "content-length": Buffer.byteLength(body) } : {}),
        },
      },
      (res) => {
        const chunks = [];
        res.on("aborted", () =>
          reject(new Error(`Response aborted: ${route}`)),
        );
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () =>
          resolve({
            status: res.statusCode,
            headers: res.headers,
            text: Buffer.concat(chunks).toString("utf8"),
            buffer: Buffer.concat(chunks),
          }),
        );
      },
    );
    req.on("error", reject);
    req.setTimeout(15000, () =>
      req.destroy(
        new Error(`Request timed out: ${options.method || "GET"} ${route}`),
      ),
    );
    if (body) req.write(body);
    req.end();
  });
const json = async (route, options = {}) => {
  const response = await request(route, options);
  return { response, body: response.text ? JSON.parse(response.text) : {} };
};
const post = (route, body, cookie, extra = {}) =>
  json(route, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(cookie ? { cookie } : {}),
      ...extra,
    },
    body: JSON.stringify(body),
  });
const multipartBody = (fields, file) => {
  const boundary = `dacho-test-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const chunks = [];
  for (const [name, value] of Object.entries(fields))
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
      ),
    );
  chunks.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="image"; filename="${file.name}"\r\nContent-Type: ${file.type}\r\n\r\n`,
    ),
    file.data,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  );
  return { boundary, body: Buffer.concat(chunks) };
};
const cookieOf = (response) =>
  response.headers["set-cookie"]
    ?.find((value) => value.includes("session_token="))
    ?.split(";")[0];
const signIn = async (email, password) => {
  const result = await post("/auth/sign-in/email", {
    email,
    password,
    rememberMe: true,
  });
  assert.equal(result.response.status, 200);
  return cookieOf(result.response);
};
const addInvite = (
  creator,
  token,
  { expiresAt = now() + 60000, maxUses = 1, uses = 0 } = {},
) =>
  db
    .prepare(
      "INSERT INTO invites (id,token_hash,created_by_user_id,created_at,expires_at,max_uses,use_count) VALUES (?,?,?,?,?,?,?)",
    )
    .run(id(), tokenHash(token), creator, now(), expiresAt, maxUses, uses);

test("private APIs reject unauthenticated requests", async () => {
  assert.equal((await request("/files")).status, 401);
  assert.equal((await request("/links")).status, 401);
  assert.equal((await request("/landmark-api/projects")).status, 410);
  assert.equal((await request("/landmark-api", { method: "POST" })).status, 410);
  assert.equal(db.prepare("SELECT COUNT(*) FROM sqlite_master WHERE name IN ('landmark_projects','landmark_project_images')").pluck().get(), 0);
  assert.equal(
    (await request("/media/convert-heic", { method: "POST" })).status,
    401,
  );
});

test("login issues a Secure HttpOnly session and API keys are user-owned and revocable", async () => {
  const login = await post("/auth/sign-in/email", {
    email: "admin@example.com",
    password: "correct horse battery",
    rememberMe: true,
  });
  assert.equal(login.response.status, 200);
  const cookieHeader = login.response.headers["set-cookie"].join("; ");
  assert.match(cookieHeader, /HttpOnly/i);
  assert.match(cookieHeader, /Secure/i);
  const cookie = cookieOf(login.response);
  const created = await post("/api-keys", { name: "Test uploader" }, cookie);
  const wrongHost = await request("/admin/invites", {
    headers: { cookie, host: "f.dacho.me" },
  });
  assert.equal(wrongHost.status, 404);
  assert.equal(created.response.status, 201);
  assert.ok(created.body.token);
  const key = db
    .prepare("SELECT referenceId,enabled FROM apikey WHERE id=?")
    .get(created.body.id);
  assert.equal(
    key.referenceId,
    db.prepare("SELECT id FROM user WHERE email='admin@example.com'").get().id,
  );
  assert.equal(
    (
      await json(`/api-keys/${created.body.id}`, {
        method: "DELETE",
        headers: { cookie },
      })
    ).response.status,
    200,
  );
  assert.equal(
    db.prepare("SELECT enabled FROM apikey WHERE id=?").get(created.body.id)
      .enabled,
    0,
  );
});

test("invite-only signup rejects missing, expired, and used invites, then supports login", async () => {
  const adminId = db
    .prepare("SELECT id FROM user WHERE email='admin@example.com'")
    .get().id;
  assert.equal(
    (
      await post("/auth/sign-up/email", {
        name: "No Invite",
        email: "none@example.com",
        password: "long enough password",
      })
    ).response.status,
    400,
  );
  addInvite(adminId, "expired", { expiresAt: now() - 1 });
  assert.equal(
    (
      await post(
        "/auth/sign-up/email",
        {
          name: "Expired",
          email: "expired@example.com",
          password: "long enough password",
        },
        null,
        { "x-invite-token": "expired" },
      )
    ).response.status,
    403,
  );
  addInvite(adminId, "used", { uses: 1 });
  assert.equal(
    (
      await post(
        "/auth/sign-up/email",
        {
          name: "Used",
          email: "used@example.com",
          password: "long enough password",
        },
        null,
        { "x-invite-token": "used" },
      )
    ).response.status,
    403,
  );
  addInvite(adminId, "valid");
  const signup = await post(
    "/auth/sign-up/email",
    {
      name: "Alice",
      email: "alice@example.com",
      password: "long enough password",
    },
    null,
    { "x-invite-token": "valid" },
  );
  assert.equal(signup.response.status, 200);
  assert.equal(
    db
      .prepare("SELECT use_count FROM invites WHERE token_hash=?")
      .get(tokenHash("valid")).use_count,
    1,
  );
  assert.notEqual(
    (
      await post("/auth/sign-in/email", {
        email: "alice@example.com",
        password: "long enough password",
      })
    ).response.status,
    200,
  );
  const verificationUrl = sentEmails
    .find(
      (message) =>
        message.to === "alice@example.com" &&
        message.subject.includes("Verify"),
    )
    ?.text.match(/https:\/\/[^\s]+/)?.[0];
  assert.ok(verificationUrl);
  const verification = new URL(verificationUrl);
  assert.ok(
    [200, 302].includes(
      (await request(`${verification.pathname}${verification.search}`)).status,
    ),
  );
  assert.ok(await signIn("alice@example.com", "long enough password"));
});

test("invite modules, profile editing, admin grants, and session revocation", async () => {
  const adminCookie = await signIn("admin@example.com", "correct horse battery");
  const created = await post("/admin/invites", {
    maxUses: 1, expiresIn: 3600, modules: { files: true, atlas: false, boostcamp: true, nutrition: false },
  }, adminCookie);
  assert.equal(created.response.status, 201);
  const token = new URL(created.body.invite.url).searchParams.get("invite");
  const signup = await post("/auth/sign-up/email", {
    name: "Bob", email: "bob@example.com", password: "long enough password",
  }, null, { "x-invite-token": token });
  assert.equal(signup.response.status, 200);
  const bobId = db.prepare("SELECT id FROM user WHERE email='bob@example.com'").get().id;
  assert.deepEqual(db.prepare("SELECT files,atlas FROM user_modules WHERE user_id=?").get(bobId), { files: 1, atlas: 0 });
  const verificationUrl = sentEmails.find((message) =>
    message.to === "bob@example.com" && message.subject.includes("Verify"),
  )?.text.match(/https:\/\/[^\s]+/)?.[0];
  assert.ok(verificationUrl);
  const verification = new URL(verificationUrl);
  assert.ok([200, 302].includes((await request(`${verification.pathname}${verification.search}`)).status));
  const bobCookie = await signIn("bob@example.com", "long enough password");
  db.prepare("INSERT INTO bundles (id,name,created_at,visibility,user_id) VALUES (?,?,?,?,?)")
    .run("bob-private-bundle", "Bob private", now(), "private", bobId);
  assert.equal((await request("/files", { headers: { cookie: bobCookie } })).status, 200);
  assert.equal((await request("/media/convert-heic", { method: "POST", headers: { cookie: bobCookie, "content-type": "image/heic" }, body: Buffer.from("not a heic") })).status, 400);
  assert.equal((await request("/bundle/bob-private-bundle", { headers: { cookie: bobCookie, host: "f.dacho.me" } })).status, 200);
  assert.equal((await request("/landmark-api/projects", { headers: { cookie: bobCookie } })).status, 410);
  assert.equal((await request("/page-session?module=atlas", { headers: { cookie: bobCookie } })).status, 403);
  assert.equal((await request("/page-session?module=nutrition", { headers: { cookie: bobCookie } })).status, 403);
  assert.equal((await request("/nutrition/settings", { headers: { cookie: bobCookie } })).status, 403);
  assert.equal((await request("/page-session?module=boostcamp", { headers: { cookie: bobCookie } })).status, 204);
  assert.equal((await request("/boostcamp/status", { headers: { cookie: bobCookie } })).status, 200);
  assert.equal((await request("/admin/users", { headers: { cookie: bobCookie } })).status, 403);
  const profile = await json("/account/profile", { method: "PATCH", headers: { cookie: bobCookie, "content-type": "application/json" }, body: JSON.stringify({ name: "Bobby", bio: "Hello", instagram: "bobby", github: "bobby-dev", website: "https://example.com", slug: "bobby" }) });
  assert.equal(profile.response.status, 200);
  assert.equal(profile.body.github, "bobby-dev");
  assert.equal(profile.body.slug, "bobby");
  const publicProfile = await json("/profile?slug=bobby");
  assert.equal(publicProfile.response.status, 200);
  assert.equal(publicProfile.body.path, "/bobby");
  assert.equal(publicProfile.body.name, "Bobby");
  assert.equal(publicProfile.body.email, undefined);
  assert.equal((await request("/profile?slug=not-claimed")).status, 404);
  assert.equal((await request("/profile")).status, 200);
  const reservedSlug = await json("/account/profile", { method: "PATCH", headers: { cookie: bobCookie, "content-type": "application/json" }, body: JSON.stringify({ name: "Bobby", bio: "Hello", instagram: "bobby", github: "bobby-dev", website: "https://example.com", slug: "files" }) });
  assert.equal(reservedSlug.response.status, 400);
  const secondInvite = await post("/admin/invites", { maxUses: 1, expiresIn: 3600, modules: { files: false, atlas: false } }, adminCookie);
  const secondToken = new URL(secondInvite.body.invite.url).searchParams.get("invite");
  assert.equal((await post("/auth/sign-up/email", { name: "Charlie", email: "charlie@example.com", password: "long enough password" }, null, { "x-invite-token": secondToken })).response.status, 200);
  const charlieVerificationUrl = sentEmails.find((message) =>
    message.to === "charlie@example.com" && message.subject.includes("Verify"),
  )?.text.match(/https:\/\/[^\s]+/)?.[0];
  assert.ok(charlieVerificationUrl);
  const charlieVerification = new URL(charlieVerificationUrl);
  assert.ok([200, 302].includes((await request(`${charlieVerification.pathname}${charlieVerification.search}`)).status));
  const charlieCookie = await signIn("charlie@example.com", "long enough password");
  const duplicateSlug = await json("/account/profile", { method: "PATCH", headers: { cookie: charlieCookie, "content-type": "application/json" }, body: JSON.stringify({ name: "Charlie", bio: "", instagram: "", github: "", website: "", slug: "BOBBY" }) });
  assert.equal(duplicateSlug.response.status, 409);
  const editor = "/account/public-pages";
  const pageData = (slug, name = "Public page") => ({
    slug, name, bio: "Description <test>", instagram: "", github: "", website: "", links: [], featured: [],
  });
  const updatePage = (pageId, cookie, form) => json(editor + "/" + pageId, {
    method: "PUT", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(form),
  });
  assert.equal((await request(editor)).status, 401);
  const rootPage = (await json(editor, { headers: { cookie: adminCookie } })).body.pages[0];
  assert.equal(rootPage.slug, "");
  assert.equal((await post(editor, pageData("admin-first"), adminCookie)).response.status, 201);
  assert.equal((await post(editor, pageData("admin-second"), adminCookie)).response.status, 201);
  assert.equal((await post(editor, pageData("pages"), adminCookie)).response.status, 400);
  assert.equal((await post(editor, pageData("bobby"), adminCookie)).response.status, 409);
  assert.equal((await updatePage(rootPage.id, charlieCookie, pageData("stolen"))).response.status, 404);
  assert.equal((await updatePage(rootPage.id, adminCookie, pageData("ignored", 'Admin & home'))).response.status, 200);
  assert.equal((await json("/profile")).body.name, "Admin & home");
  const adminId = db.prepare("SELECT id FROM user WHERE email='admin@example.com'").get().id;
  db.prepare("UPDATE user SET role='user' WHERE id=?").run(adminId);
  try {
    assert.equal((await json("/profile")).body.path, "/");
    assert.equal((await json("/profile")).body.name, "Admin & home");
  } finally {
    db.prepare("UPDATE user SET role='admin' WHERE id=?").run(adminId);
  }
  assert.equal((await post(editor, pageData("bob-second"), bobCookie)).response.status, 409);
  const bobPage = (await json(editor, { headers: { cookie: bobCookie } })).body.pages[0];
  const featured = { kind: "collection", label: "", description: "Images", collectionId: "bob-private-bundle" };
  assert.equal((await updatePage(bobPage.id, bobCookie, { ...pageData("bobby"), featured: [featured] })).response.status, 400);
  db.prepare("UPDATE bundles SET visibility='public' WHERE id=?").run(featured.collectionId);
  const form = {
    ...pageData("bobby", "Bobby"),
    links: [
      { label: "Regular", url: "https://example.com/regular", pinned: false },
      { label: "Pinned", url: "https://example.com/pinned", pinned: true },
    ],
    featured: [featured],
  };
  assert.equal((await updatePage(bobPage.id, bobCookie, form)).response.status, 200);
  const expanded = (await json("/profile?slug=bobby")).body;
  assert.deepEqual(expanded.links.map(link => link.label), ["Pinned", "Regular"]);
  assert.equal(expanded.featured[0].url, "https://f.dacho.me/collection/bob-private-bundle");
  db.prepare("UPDATE bundles SET visibility='private' WHERE id=?").run(featured.collectionId);
  assert.deepEqual((await json("/profile?slug=bobby")).body.featured, []);
  assert.equal((await updatePage(bobPage.id, bobCookie, { ...form, links: [
    { label: "Invalid", url: "javascript:alert(1)", pinned: false },
  ] })).response.status, 400);
  const nameOnly = await json("/account/profile", {
    method: "PATCH", headers: { cookie: bobCookie, "content-type": "application/json" },
    body: JSON.stringify({ name: "Private account name" }),
  });
  assert.equal(nameOnly.body.name, "Private account name");
  assert.equal((await json("/profile?slug=bobby")).body.name, "Bobby");
  const shell = await request("/public-profile-shell/bobby");
  assert.equal(shell.status, 200);
  assert.match(shell.text, /<meta property="og:description" content="Description &lt;test&gt;">/);
  assert.match(shell.text, /<link rel="canonical" href="https:\/\/dacho.me\/bobby">/);
  assert.match(shell.text, /<h1>Bobby<\/h1>/);
  assert.match(shell.text, /Description &lt;test&gt;/);
  assert.doesNotMatch(shell.text, /Private account name|bob@example.com/);
  assert.match(shell.text, /application\/ld\+json/);
  assert.match(shell.text, /name="twitter:title"/);
  assert.equal(shell.headers["x-robots-tag"], "index, follow");
  assert.match((await request("/sitemap.xml")).text, /<loc>https:\/\/dacho.me\/bobby<\/loc>/);
  const editorial = { ...form, introduction: 'About <script>alert("test")</script>', seoTitle: "Bobby — projects", seoDescription: "A public introduction", featuredTitle: "Projects", indexable: false };
  assert.equal((await updatePage(bobPage.id, bobCookie, editorial)).response.status, 200);
  const noindexShell = await request("/public-profile-shell/bobby");
  assert.equal(noindexShell.headers["x-robots-tag"], "noindex, follow");
  assert.match(noindexShell.text, /<title>Bobby — projects<\/title>/);
  assert.match(noindexShell.text, /<p id="about" class="profile-introduction">About &lt;script&gt;/);
  assert.doesNotMatch(noindexShell.text, /<script>alert/);
  assert.doesNotMatch((await request("/sitemap.xml")).text, /\/bobby<|sign-in|app\.dacho|private-bundle/);
  // Legacy clients must not reset new editorial/indexing settings.
  assert.equal((await updatePage(bobPage.id, bobCookie, form)).response.status, 200);
  assert.equal((await json("/profile?slug=bobby")).body.indexable, false);
  assert.equal((await json("/profile?slug=bobby")).body.introduction, editorial.introduction);
  const appShell = await request("/public-profile-shell/bobby", { headers: { host: "app.dacho.me" } });
  assert.equal(appShell.headers["x-robots-tag"], "noindex, nofollow");
  for (const name of ["privacy", "support", "sign-in", "sign-up"]) {
    const response = await request("/public-page-shell/" + name);
    assert.equal(response.status, 200);
    assert.match(response.text, /<meta name="description"/);
    assert.match(response.text, new RegExp('rel="canonical" href="https://dacho.me/' + name + '"'));
    assert.equal(response.headers["x-robots-tag"], name.startsWith("sign-") ? "noindex, follow" : "index, follow");
  }
  assert.equal((await request("/public-page-shell/unknown-page")).status, 404);
  assert.equal((await request("/profile?slug=bobby")).headers["x-robots-tag"], "noindex, nofollow");
  const missing = await request("/public-profile-shell/not-claimed");
  assert.equal(missing.status, 404);
  assert.equal(missing.headers["x-robots-tag"], "noindex");
  const avatar = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9YqR8AAAAASUVORK5CYII=", "base64");
  assert.equal((await request("/account/avatar", { method: "PUT", headers: { cookie: bobCookie, "content-type": "image/png" }, body: avatar })).status, 200);
  assert.equal((await request("/account/avatar", { headers: { cookie: bobCookie } })).status, 200);
  assert.equal((await request("/profile/avatar?slug=bobby")).status, 200);
  const adminDirectory = (await json("/admin/users", { headers: { cookie: adminCookie } })).body.users;
  const bobAvatar = adminDirectory.find(user => user.id === bobId).image;
  assert.equal(bobAvatar, `/api/admin/users/${encodeURIComponent(bobId)}/avatar`);
  assert.equal(adminDirectory.find(user => user.email === "charlie@example.com").image, null);
  const privateAvatar = await request(bobAvatar.replace("/api/", "/"), { headers: { cookie: adminCookie } });
  assert.equal(privateAvatar.status, 200);
  assert.equal(privateAvatar.headers["content-type"], "image/png");
  assert.equal(privateAvatar.headers["cache-control"], "private, no-store");
  assert.deepEqual(privateAvatar.buffer, avatar);
  assert.equal((await request(bobAvatar.replace("/api/", "/"), { headers: { cookie: bobCookie } })).status, 403);
  const charlieId = adminDirectory.find(user => user.email === "charlie@example.com").id;
  assert.equal((await request(`/admin/users/${encodeURIComponent(charlieId)}/avatar`, { headers: { cookie: adminCookie } })).status, 404);
  const image = "data:image/png;base64," + avatar.toString("base64");
  assert.equal((await updatePage(bobPage.id, bobCookie, { ...form, image: "data:image/jpeg;base64," + avatar.toString("base64") })).response.status, 400);
  const uploaded = await updatePage(bobPage.id, bobCookie, { ...form, image });
  assert.equal(uploaded.response.status, 200);
  assert.match(uploaded.body.pageImage, /image=/);
  assert.equal((await json("/profile?slug=bobby")).body.image, uploaded.body.pageImage);
  const picture = await request(uploaded.body.pageImage.replace("/api/", "/"));
  assert.equal(picture.headers["content-type"], "image/png");
  assert.deepEqual(picture.buffer, avatar);
  assert.equal((await json("/profile")).body.image, null);
  const cleared = await updatePage(bobPage.id, bobCookie, { ...form, image: null });
  assert.equal(cleared.response.status, 200, cleared.response.text);
  assert.equal(cleared.body.pageImage, null);
  assert.match((await json("/profile?slug=bobby")).body.image, /[?&]v=/);
  const draft = await post(editor, { slug: "temporary-page", name: "Temporary page", bio: "", links: [], featured: [], image }, charlieCookie);
  assert.equal(draft.response.status, 201);
  const deletePage = (pageId, cookie) => request(editor + "/" + pageId, { method: "DELETE", headers: { cookie } });
  assert.equal((await deletePage(draft.body.id, bobCookie)).status, 404);
  assert.equal((await deletePage(rootPage.id, adminCookie)).status, 409);
  assert.equal((await deletePage(draft.body.id, charlieCookie)).status, 204);
  assert.equal((await request("/profile?slug=temporary-page")).status, 404);
  assert.equal((await request(draft.body.pageImage.replace("/api/", "/"))).status, 404);
  assert.equal(db.prepare("SELECT 1 FROM public_page_images WHERE page_id=?").get(draft.body.id), undefined);
  assert.equal((await post(editor, pageData("temporary-page"), charlieCookie)).response.status, 201);
  const changed = await json(`/admin/users/${bobId}/modules`, { method: "PATCH", headers: { cookie: adminCookie, "content-type": "application/json" }, body: JSON.stringify({ files: false, atlas: true, nutrition: true, boostcamp: false }) });
  assert.equal(changed.response.status, 200);
  assert.deepEqual(changed.body.modules, { files: false, atlas: true, nutrition: true, boostcamp: false, weight: false, places: false });
  assert.deepEqual((await json("/account/access", { headers: { cookie: bobCookie } })).body.modules, changed.body.modules);
  assert.equal((await request("/nutrition/settings", { headers: { cookie: bobCookie } })).status, 200);
  assert.equal((await request("/boostcamp/status", { headers: { cookie: bobCookie } })).status, 403);
  assert.equal((await request("/files", { headers: { cookie: bobCookie } })).status, 403);
  assert.equal((await request("/bundle/bob-private-bundle", { headers: { cookie: bobCookie, host: "f.dacho.me" } })).status, 403);
  assert.equal((await request("/landmark-api/projects", { headers: { cookie: bobCookie } })).status, 410);
  assert.equal((await request("/page-session?module=files", { headers: { cookie: bobCookie } })).status, 403);
  assert.equal((await request(`/admin/users/${bobId}/sessions`, { method: "DELETE", headers: { cookie: adminCookie } })).status, 200);
  assert.equal((await request("/landmark-api/projects", { headers: { cookie: bobCookie } })).status, 410);
});

test("owned resources cannot be read or mutated cross-user", async () => {
  const alice = db
    .prepare("SELECT id FROM user WHERE email='alice@example.com'")
    .get();
  const admin = db
    .prepare("SELECT id FROM user WHERE email='admin@example.com'")
    .get();
  db.prepare(
    "INSERT INTO files (id,stored_name,original_name,mime,size,created_at,visibility,user_id) VALUES (?,?,?,?,?,?,?,?)",
  ).run(
    "alice-file",
    "alice.bin",
    "alice.bin",
    "application/octet-stream",
    1,
    now(),
    "private",
    alice.id,
  );
  db.prepare(
    "INSERT INTO files (id,stored_name,original_name,mime,size,created_at,visibility,user_id) VALUES (?,?,?,?,?,?,?,?)",
  ).run(
    "admin-file",
    "admin.bin",
    "admin.bin",
    "application/octet-stream",
    1,
    now(),
    "private",
    admin.id,
  );
  const cookie = await signIn("alice@example.com", "long enough password");
  const listing = await json("/files", { headers: { cookie } });
  assert.deepEqual(
    listing.body.files.map((file) => file.id),
    ["alice-file"],
  );
  assert.equal(
    (await json("/files/admin-file", { method: "DELETE", headers: { cookie } }))
      .response.status,
    404,
  );
});

test("file sorting is stable across pages and scoped to the owner", async () => {
  const admin = db.prepare("SELECT id FROM user WHERE email='admin@example.com'").get();
  const insert = db.prepare(
    "INSERT INTO files (id,stored_name,original_name,mime,size,created_at,visibility,user_id) VALUES (?,?,?,?,?,?,?,?)",
  );
  const rows = [
    ["sort-a", "Sort z.pdf", 550, 300],
    ["sort-b", "Sort A.pdf", 210, 100],
    ["sort-c", "sort B.pdf", 550, 300],
  ];
  for (const [fileId, name, size, createdAt] of rows) {
    insert.run(fileId, fileId, name, "application/pdf", size, createdAt, "private", admin.id);
  }
  const cookie = await signIn("admin@example.com", "correct horse battery");
  const list = async (query) => {
    const { response, body } = await json("/files?q=sort&visibility=private&" + query, { headers: { cookie } });
    assert.equal(response.status, 200);
    assert.equal(body.total, 3);
    return body.files.map((file) => file.id);
  };
  assert.deepEqual(await list("sort=largest&limit=1"), ["sort-a"]);
  assert.deepEqual(await list("sort=largest&limit=1&offset=1"), ["sort-c"]);
  assert.deepEqual(await list("sort=oldest"), ["sort-b", "sort-a", "sort-c"]);
  assert.deepEqual(await list("sort=name"), ["sort-b", "sort-c", "sort-a"]);
  assert.deepEqual(await list("sort=constructor"), ["sort-a", "sort-c", "sort-b"]);
});
test("revoking all sessions invalidates the current session", async () => {
  const cookie = await signIn("alice@example.com", "long enough password");
  assert.equal(
    (await post("/auth/revoke-sessions", {}, cookie)).response.status,
    200,
  );
  assert.equal(
    (await json("/files", { headers: { cookie } })).response.status,
    401,
  );
});

test("HEIC conversion rejects malformed and oversized authenticated uploads", async () => {
  const cookie = await signIn("admin@example.com", "correct horse battery");
  assert.equal(
    (
      await request("/media/convert-heic", {
        method: "POST",
        headers: {
          cookie,
          "content-type": "image/heic",
          "x-file-name": "photo.heic",
        },
        body: Buffer.from("not a heic"),
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await request("/media/convert-heic", {
        method: "POST",
        headers: {
          cookie,
          "content-type": "image/heic",
          "content-length": String(25 * 1024 * 1024 + 1),
        },
      })
    ).status,
    413,
  );
});

test("Fastify streams uploads, byte ranges, protected shares and collection ZIPs", async () => {
  const cookie = await signIn("admin@example.com", "correct horse battery");
  const aliceCookie = await signIn("alice@example.com", "long enough password");
  const bytes = Buffer.from("streamed upload contents\n".repeat(2048));
  const created = await post(
    "/uploads",
    {
      name: "stream.txt",
      size: bytes.length,
      type: "text/plain",
      visibility: "public",
    },
    cookie,
  );
  assert.equal(created.response.status, 201);
  const uploadId = created.body.uploadId;
  assert.equal(
    (
      await request(`/uploads/${uploadId}`, {
        headers: { cookie: aliceCookie },
      })
    ).status,
    404,
  );
  assert.equal(
    (
      await request(`/uploads/${uploadId}`, {
        method: "PUT",
        headers: {
          cookie,
          "upload-offset": "1",
          "content-type": "application/octet-stream",
        },
        body: bytes,
      })
    ).status,
    409,
  );
  const uploaded = await json(`/uploads/${uploadId}`, {
    method: "PUT",
    headers: {
      cookie,
      "upload-offset": "0",
      "content-type": "application/octet-stream",
    },
    body: bytes,
  });
  assert.equal(uploaded.response.status, 201, uploaded.response.text);
  const file = uploaded.body.file;
  const recovered = await json(`/uploads/${uploadId}`, { headers: { cookie } });
  assert.equal(recovered.response.status, 200);
  assert.equal(recovered.body.complete, true);
  assert.equal(recovered.body.offset, bytes.length);
  assert.equal(recovered.body.file.id, file.id);
  assert.equal((await request(`/uploads/${uploadId}`, { headers: { cookie: aliceCookie } })).status, 404);
  const replay = await json(`/uploads/${uploadId}`, {
    method: "PUT", headers: { cookie, "upload-offset": "0", "content-type": "application/octet-stream" }, body: bytes,
  });
  assert.equal(replay.body.file.id, file.id);
  const deliveryPath = new URL(file.mediaUrl).pathname.replace(
    /^\/raw\//,
    "/media/",
  );
  const publicHeaders = { host: "f.dacho.me" };
  const filePage = await request(new URL(file.viewUrl).pathname, { headers: publicHeaders });
  assert.match(filePage.text, /<title>File<\/title>/);
  const downloaded = await request(deliveryPath, { headers: publicHeaders });
  assert.equal(downloaded.status, 200);
  assert.deepEqual(downloaded.buffer, bytes);
  const ranged = await request(deliveryPath, {
    headers: { ...publicHeaders, range: "bytes=2-7" },
  });
  assert.equal(ranged.status, 206);
  assert.deepEqual(ranged.buffer, bytes.subarray(2, 8));
  const head = await request(deliveryPath, {
    method: "HEAD",
    headers: { ...publicHeaders, range: "bytes=2-7" },
  });
  assert.equal(head.status, 206);
  assert.equal(head.buffer.length, 0);
  assert.equal(head.headers["content-length"], "6");
  const bundle = await post(
    "/bundles",
    { name: "Transport test", fileIds: [file.id], visibility: "public" },
    cookie,
  );
  assert.equal(bundle.response.status, 201);
  const bundlePage = await request(`/bundle/${bundle.body.bundle.id}`, { headers: publicHeaders });
  assert.match(bundlePage.text, /<title>Collection<\/title>/);
  const zip = await request(`/bundle/${bundle.body.bundle.id}/download`, {
    headers: publicHeaders,
  });
  assert.equal(zip.status, 200);
  assert.equal(zip.headers["content-type"], "application/zip");
  assert.equal(zip.buffer.subarray(0, 2).toString(), "PK");
  assert.equal(
    (
      await request(`/bundle/${bundle.body.bundle.id}`, {
        method: "HEAD",
        headers: publicHeaders,
      })
    ).status,
    200,
  );

  const multipart = multipartBody(
    { visibility: "protected", password: "a secret phrase" },
    {
      name: "secret.txt",
      type: "text/plain",
      data: Buffer.from("private stream"),
    },
  );
  const protectedFile = await json("/upload", {
    method: "POST",
    headers: {
      cookie,
      "content-type": `multipart/form-data; boundary=${multipart.boundary}`,
    },
    body: multipart.body,
  });
  assert.equal(protectedFile.response.status, 201, protectedFile.response.text);
  const viewPath = new URL(protectedFile.body.viewUrl).pathname;
  const accessPage = await request(viewPath, { headers: publicHeaders });
  assert.match(accessPage.text, /<title>Access<\/title>/);
  const rawPath = new URL(protectedFile.body.mediaUrl).pathname.replace(
    /^\/raw\//,
    "/media/",
  );
  assert.equal(
    (await request(rawPath, { headers: publicHeaders })).status,
    403,
  );
  const unlocked = await request(viewPath, {
    method: "POST",
    headers: {
      ...publicHeaders,
      origin: "https://f.dacho.me",
      "content-type": "application/x-www-form-urlencoded",
    },
    body: "password=a+secret+phrase",
  });
  assert.equal(unlocked.status, 303);
  const grant = unlocked.headers["set-cookie"][0].split(";")[0];
  assert.equal(
    (await request(rawPath, { headers: { ...publicHeaders, cookie: grant } }))
      .text,
    "private stream",
  );
  assert.equal(
    (await request(viewPath, { method: "HEAD", headers: publicHeaders }))
      .status,
    200,
  );
});

test("short-link redirects stay on their host and HEAD does not count as a visit", async () => {
  const cookie = await signIn("admin@example.com", "correct horse battery");
  const created = await post(
    "/links",
    { slug: "fastify-test", target: "https://example.com/path" },
    cookie,
  );
  assert.equal(created.response.status, 201);
  const headers = { host: "s.dacho.me" };
  const head = await request("/fastify-test", { method: "HEAD", headers });
  assert.equal(head.status, 302);
  assert.equal(head.headers.location, "https://example.com/path");
  assert.equal(
    db
      .prepare("SELECT access_count FROM short_links WHERE id=?")
      .get(created.body.link.id).access_count,
    0,
  );
  assert.equal((await request("/fastify-test", { headers })).status, 302);
  assert.equal(
    db
      .prepare("SELECT access_count FROM short_links WHERE id=?")
      .get(created.body.link.id).access_count,
    1,
  );
  assert.equal((await request("/files", { headers })).status, 404);
  assert.equal((await request("/auth/get-session", { headers })).status, 404);
  assert.equal(
    (await request("/files", { headers: { host: "unknown.example" } })).status,
    404,
  );
});

test("multipart video upload still runs ExifTool and FFmpeg and delivers the result", async () => {
  const run = promisify(execFile);
  const filename = path.join(root, "fixture.mov");
  await run("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=c=black:s=32x32:d=0.2",
    "-c:v",
    "libx264",
    "-y",
    filename,
  ]);
  const cookie = await signIn("admin@example.com", "correct horse battery");
  const upload = multipartBody(
    { visibility: "private", transcode: "true", muteAudio: "true" },
    {
      name: "clip.mov",
      type: "video/quicktime",
      data: await readFile(filename),
    },
  );
  const result = await json("/upload", {
    method: "POST",
    headers: {
      cookie,
      "content-type": `multipart/form-data; boundary=${upload.boundary}`,
    },
    body: upload.body,
  });
  assert.equal(result.response.status, 201, result.response.text);
  assert.equal(result.body.mime, "video/mp4");
  const target = new URL(result.body.mediaUrl).pathname.replace(
    /^\/raw\//,
    "/media/",
  );
  assert.equal(
    (await request(target, { headers: { host: "f.dacho.me" } })).status,
    403,
  );
  const delivery = await request(target, {
    headers: { host: "f.dacho.me", cookie },
  });
  assert.equal(delivery.status, 200);
  assert.equal(delivery.buffer.length, result.body.size);
});


test("admin uploads allow 10 GB, default to 48 hours, and support extending expiry", async t => {
  const admin = await signIn("admin@example.com", "correct horse battery");
  const member = await signIn("alice@example.com", "long enough password");
  const limit = 10 * 1024 ** 3;
  const start = now();
  // This reservation only tests the upload policy and never writes a 10 GB file.
  const simulatedDisk = t.mock.method(fs, "statfs", async () => ({ bavail: 64 * 1024 ** 2, bsize: 1024 }));
  syncBuiltinESMExports();
  let large;
  try {
    large = await post("/uploads", { name: "large.zip", size: limit }, admin);
  } finally {
    simulatedDisk.mock.restore();
    syncBuiltinESMExports();
  }
  assert.equal(large.response.status, 201, large.response.text);
  const pending = db.prepare("SELECT * FROM pending_uploads WHERE id=?").get(large.body.uploadId);
  assert.equal(pending.expected_size, limit);
  assert.ok(pending.expires_at >= start + 172800000);
  assert.ok(pending.expires_at <= now() + 172800000);
  db.prepare("DELETE FROM pending_uploads WHERE id=?").run(large.body.uploadId);
  assert.equal((await post("/uploads", { name: "too-large.zip", size: limit + 1 }, admin)).response.status, 413);
  assert.equal((await post("/uploads", { name: "member.zip", size: 2 * 1024 ** 3 + 1, role: "admin" }, member)).response.status, 413);

  for (const [expiry, duration] of [["7d", 604800000], ["30d", 2592000000], ["permanent", null]]) {
    const result = await post("/uploads", { name: "extended.txt", size: 1, expiry }, admin);
    assert.equal(result.response.status, 201, result.response.text);
    const row = db.prepare("SELECT expires_at FROM pending_uploads WHERE id=?").get(result.body.uploadId);
    if (duration === null) assert.equal(row.expires_at, null);
    else assert.ok(Math.abs(row.expires_at - now() - duration) < 5000);
    db.prepare("DELETE FROM pending_uploads WHERE id=?").run(result.body.uploadId);
  }
  const multipart = multipartBody({}, { name: "default.txt", type: "text/plain", data: Buffer.from("default expiry") });
  const uploaded = await json("/upload", {
    method: "POST",
    headers: { cookie: admin, "content-type": `multipart/form-data; boundary=${multipart.boundary}` },
    body: multipart.body,
  });
  assert.equal(uploaded.response.status, 201, uploaded.response.text);
  assert.ok(Math.abs(uploaded.body.expiresAt - now() - 172800000) < 5000);
  assert.equal(uploaded.body.visibility, "private");
  const extended = await json("/files", {
    method: "PATCH",
    headers: { cookie: admin, "content-type": "application/json" },
    body: JSON.stringify({ ids: [uploaded.body.id], expiry: "7d" }),
  });
  assert.equal(extended.response.status, 200, extended.response.text);
  const stored = db.prepare("SELECT expires_at FROM files WHERE id=?").get(uploaded.body.id);
  assert.ok(Math.abs(stored.expires_at - now() - 604800000) < 5000);
});

test("application hostname serves authentication and rejects untrusted mutation origins", async () => {
  assert.equal((await request("/auth/get-session", { headers: { host: "app.dacho.me" } })).status, 200);
  const body = JSON.stringify({});
  const headers = { host: "app.dacho.me", origin: "https://app.dacho.me", "content-type": "application/json" };
  assert.notEqual((await request("/auth/sign-in/email", { method: "POST", headers, body })).status, 403);
  assert.equal((await request("/account/notion", { method: "PUT", headers: { ...headers, origin: "https://evil.example" }, body })).status, 403);
});
