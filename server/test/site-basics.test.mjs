import { mockNotionClock } from "./notion-clock.mjs";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const root = await mkdtemp(path.join(os.tmpdir(), "dacho-site-basics-"));
process.env.UPLOAD_DIR = path.join(root, "uploads");
process.env.BETTER_AUTH_SECRET = "test-secret-with-at-least-thirty-two-characters";
process.env.ADMIN_EMAIL = "owner@example.test";
process.env.EMAIL_TRANSPORT = "test";
const build = process.env.DACHO_TEST_BUILD_DIR || "../dist";
const { db } = await import(build + "/src/shared/database.js");
const { buildApp } = await import(build + "/src/app.js");
const { hashPassword } = await import(build + "/src/shared/security.js");
const { sentEmails } = await import(build + "/src/domains/identity/email.js");
const { ensureConnection, seal } = await import(build + "/src/domains/integrations/connection-store.js");

test("private defaults, verified account changes, support and tenant-scoped JSON exports", async t => {
  await mockNotionClock(t);
  const app = await buildApp();
  const previousFetch = global.fetch;
  t.after(async () => {
    global.fetch = previousFetch;
    await app.close();
    db.close();
    await rm(root, { recursive: true, force: true });
  });
  const headers = { host: "dacho.me", origin: "https://dacho.me", "x-real-ip": "192.0.2.1" };
  const request = (method, url, cookie, payload, extra) => app.inject({
    method, url, headers: { ...headers, ...(cookie && { cookie }), ...extra }, payload,
  });
  const cookieOf = reply => reply.cookies.map(({ name, value }) => name + "=" + value).join("; ");
  const password = "test current password";
  const newPassword = "test replacement password";
  const hash = await hashPassword(password);
  const now = Date.now();

  function seed(id, verified = true, role = "user") {
    db.prepare("INSERT INTO user (id,name,email,emailVerified,createdAt,updatedAt,role) VALUES (?,?,?,?,?,?,?)")
      .run(id, id, id + "@example.test", Number(verified), now, now, role);
    db.prepare("INSERT INTO account (id,accountId,providerId,userId,password,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?)")
      .run(id, id, "credential", id, hash, now, now);
    db.prepare("INSERT INTO user_modules (user_id,files,atlas,boostcamp,nutrition,weight) VALUES (?,1,0,0,0,?)")
      .run(id, Number(id === "tenant"));
  }
  async function signIn(id, pw = password) {
    const response = await request("POST", "/auth/sign-in/email", null, { email: id + "@example.test", password: pw });
    assert.equal(response.statusCode, 200, response.body);
    return cookieOf(response);
  }

  seed("tenant");
  seed("owner", true, "admin");
  seed("other");
  seed("unverified", false);
  let tenant = await signIn("tenant");
  const older = await signIn("tenant");
  const owner = await signIn("owner");
  assert.equal((await request("GET", "/account/profile", owner)).json().canChangeEmail, false);
  assert.equal((await request("GET", "/account/profile", tenant)).json().canChangeEmail, true);

  const pending = await request("POST", "/uploads", tenant, { name: "private.txt", size: 3 });
  assert.equal(pending.statusCode, 201, pending.body);
  assert.equal(db.prepare("SELECT visibility FROM pending_uploads WHERE id=?").get(pending.json().uploadId).visibility, "private");
  const collection = await request("POST", "/bundles", tenant, { name: "Private collection", fileIds: [] });
  assert.equal(collection.statusCode, 201, collection.body);
  assert.equal(collection.json().bundle.visibility, "private");

  const support = await request("POST", "/support/request", null, {
    email: "tenant@example.test", topic: "invite", message: "My invite expired yesterday.",
  });
  assert.equal(support.statusCode, 200, support.body);
  assert.deepEqual(sentEmails.at(-1), {
    to: "owner@example.test", subject: "dacho.me support · Replacement invite",
    text: "Reply address: tenant@example.test\n\nMy invite expired yesterday.",
  });
  assert.equal((await request("POST", "/support/request", null, {
    email: "tenant@example.test", topic: "invite", message: "Please send a replacement.",
  }, { origin: "https://other.example.test" })).statusCode, 403);
  assert.equal((await request("POST", "/auth/send-verification-email", null, {
    email: "unverified@example.test", callbackURL: "https://app.dacho.me/sign-in",
  })).statusCode, 200);
  assert.equal(sentEmails.at(-1).to, "unverified@example.test");

  const changed = await request("POST", "/auth/change-password", tenant, {
    currentPassword: password, newPassword, revokeOtherSessions: true,
  });
  assert.equal(changed.statusCode, 200, changed.body);
  assert.ok(cookieOf(changed));
  tenant = cookieOf(changed);
  assert.equal((await request("GET", "/account/profile", older)).statusCode, 401);

  const emailChange = { newEmail: "updated@example.test", callbackURL: "https://app.dacho.me/account" };
  assert.equal((await request("POST", "/auth/change-email", owner, emailChange)).statusCode, 403);
  const startEmail = await request("POST", "/auth/change-email", tenant, emailChange);
  assert.equal(startEmail.statusCode, 200, startEmail.body);
  assert.equal(sentEmails.at(-1).to, "tenant@example.test");
  const link = () => {
    const parsed = new URL(sentEmails.at(-1).text.match(/https:\/\/app\.dacho\.me\/auth\/verify-email[^\s]+/)[0]);
    return parsed.pathname + parsed.search;
  };
  const oldAddress = await request("GET", link(), tenant);
  assert.equal(oldAddress.statusCode, 302, oldAddress.body);
  assert.equal(db.prepare("SELECT email FROM user WHERE id=?").get("tenant").email, "tenant@example.test");
  assert.equal(sentEmails.at(-1).to, "updated@example.test");
  const newAddress = await request("GET", link(), tenant);
  assert.equal(newAddress.statusCode, 302, newAddress.body);
  assert.equal(db.prepare("SELECT email FROM user WHERE id=?").get("tenant").email, "updated@example.test");
  tenant = cookieOf(newAddress) || tenant;

  const addFile = db.prepare("INSERT INTO files (id,stored_name,original_name,mime,size,created_at,user_id,password_hash) VALUES (?,?,?,?,?,?,?,?)");
  addFile.run("mine", "mine.txt", "Mine", "text/plain", 3, now, "tenant", "secret-hash");
  addFile.run("theirs", "theirs.txt", "Their file", "text/plain", 4, now, "other", "other-secret");
  const archive = await request("GET", "/account/export/account", tenant);
  assert.equal(archive.statusCode, 200, archive.body);
  assert.match(archive.headers["content-disposition"], /dacho-account-\d{4}-\d{2}-\d{2}\.json/);
  assert.deepEqual(archive.json().data.files.map(file => file.id), ["mine"]);
  assert.equal(archive.json().data.profile.email, "updated@example.test");
  assert.doesNotMatch(archive.body, /secret-hash|Their file|sessionToken|password_hash/);
  assert.equal((await request("GET", "/account/export/account", null)).statusCode, 401);
  assert.equal((await request("GET", "/account/export/nutrition", tenant)).statusCode, 403);

  const source = "aabbccdd-1111-2222-3333-445566778899";
  db.prepare("INSERT INTO weight_settings (user_id,source,target) VALUES (?,?,?)").run("tenant", source, 79);
  ensureConnection("tenant");
  db.prepare("UPDATE boostcamp_connections SET notion_secret=? WHERE user_id=?")
    .run(seal("tenant", "notion", "private-notion-test-key"), "tenant");
  const notionTables = new Set([source]);
  global.fetch = async (url, init) => {
    const requestUrl = new URL(url);
    assert.equal(requestUrl.origin, "https://api.notion.com");
    const match = requestUrl.pathname.match(/^\/v1\/data_sources\/([^/]+)\/query$/);
    assert.ok(match && notionTables.has(match[1]), requestUrl.pathname);
    assert.equal(init.headers.Authorization, "Bearer private-notion-test-key");
    return Response.json({ has_more: false, results: [{
      id: match[1] + "-row", object: "page", created_time: "2026-11-01T13:00:00Z", last_edited_time: "2026-11-01T13:00:00Z",
      properties: { "Gewicht (kg)": { type: "number", number: 81 } },
    }] });
  };
  const recordExport = await request("GET", "/account/export/weight", tenant);
  assert.equal(recordExport.statusCode, 200, recordExport.body);
  assert.equal(recordExport.json().data.targetKg, 79);
  assert.equal(recordExport.json().data.tables[0].rows[0].properties["Gewicht (kg)"].number, 81);
  assert.doesNotMatch(recordExport.body, /private-notion-test-key/);

  const [catalog, entries, daily, goals, body, trainingLog, plan] = Array.from({ length: 7 }, (_, index) =>
    "aabbccdd-1111-2222-3333-" + String(index + 1).padStart(12, "0"));
  for (const id of [catalog, entries, daily, goals, body, trainingLog, plan]) notionTables.add(id);
  db.prepare("UPDATE user_modules SET nutrition=1,boostcamp=1 WHERE user_id=?").run("tenant");
  db.prepare("INSERT INTO nutrition_settings (user_id,catalog,entries,daily,goals) VALUES (?,?,?,?,?)")
    .run("tenant", catalog, entries, daily, goals);
  db.prepare("INSERT INTO body_measurement_sources (user_id,source) VALUES (?,?)").run("tenant", body);
  db.prepare("UPDATE boostcamp_connections SET notion_source=? WHERE user_id=?").run(trainingLog, "tenant");
  db.prepare("INSERT INTO training_settings (user_id,plan_source) VALUES (?,?)").run("tenant", plan);
  for (const [scope, expected] of [
    ["nutrition", [catalog, entries, daily, goals]], ["body", [body]], ["training", [trainingLog, plan]],
  ]) {
    const result = await request("GET", "/account/export/" + scope, tenant);
    assert.equal(result.statusCode, 200, result.body);
    assert.deepEqual(result.json().data.tables.map(table => table.sourceId), expected);
    assert.deepEqual(result.json().data.tables.map(table => table.rows[0].id), expected.map(id => id + "-row"));
  }
});

