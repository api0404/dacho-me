import assert from "node:assert/strict";
import { access, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const root = await mkdtemp(path.join(os.tmpdir(), "dacho-account-deletion-"));
process.env.UPLOAD_DIR = path.join(root, "uploads");
process.env.BETTER_AUTH_SECRET = "test-secret-with-at-least-thirty-two-characters";
process.env.ADMIN_EMAIL = "owner@example.test";
process.env.EMAIL_TRANSPORT = "test";
const build = process.env.DACHO_TEST_BUILD_DIR || "../dist";
const { db } = await import(build + "/src/shared/database.js");
// Reproduce the schema left by a legacy production database before startup.
db.exec(`
  CREATE TABLE landmark_projects (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, slug TEXT, image_name TEXT NOT NULL,
    image_original_name TEXT NOT NULL, image_mime TEXT NOT NULL, image_size INTEGER NOT NULL,
    image_width INTEGER NOT NULL, image_height INTEGER NOT NULL, project_json TEXT NOT NULL,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, user_id TEXT REFERENCES user(id)
  );
  CREATE TABLE landmark_project_images (
    project_id TEXT NOT NULL REFERENCES landmark_projects(id) ON DELETE CASCADE,
    view TEXT NOT NULL, image_name TEXT NOT NULL, image_original_name TEXT NOT NULL,
    image_mime TEXT NOT NULL, image_size INTEGER NOT NULL, image_width INTEGER NOT NULL,
    image_height INTEGER NOT NULL, PRIMARY KEY(project_id,view)
  );
`);
const { buildApp } = await import(build + "/src/app.js");
const { hashPassword } = await import(build + "/src/shared/security.js");
const { rememberStateDirectory } = await import(build + "/src/domains/boostcamp/storage.js");
const { avatarFileName, cleanupAccountFiles, withAccountWrite } = await import(build + "/src/domains/identity/account-deletion.js");

test("self and admin deletion revoke access, remove owned data, and protect the site owner", async t => {
  const app = await buildApp();
  t.after(async () => {
    await cleanupAccountFiles();
    await app.close();
    db.close();
    await rm(root, { recursive: true, force: true });
  });
  const password = "test account password";
  const hash = await hashPassword(password);
  const headers = { host: "dacho.me", origin: "https://dacho.me" };
  const request = (method, url, cookie, payload, extra) => app.inject({
    method, url, payload, headers: { ...headers, ...(cookie && { cookie }), ...extra },
  });
  async function seed(id, role = "user") {
    const now = Date.now();
    const email = id + "@example.test";
    db.prepare("INSERT INTO user (id,name,email,emailVerified,createdAt,updatedAt,role) VALUES (?,?,?,?,?,?,?)")
      .run(id, id, email, 1, now, now, role);
    db.prepare("INSERT INTO account (id,accountId,providerId,userId,password,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?)")
      .run(id, id, "credential", id, hash, now, now);
    db.prepare("INSERT INTO user_modules (user_id,files,atlas,boostcamp,nutrition,weight) VALUES (?,1,1,1,1,1)").run(id);
    db.prepare("INSERT INTO user_profiles (user_id,slug) VALUES (?,?)").run(id, id);
    const signIn = await request("POST", "/auth/sign-in/email", null, { email, password });
    assert.equal(signIn.statusCode, 200, signIn.body);
    return signIn.cookies.map(({ name, value }) => `${name}=${value}`).join("; ");
  }

  const owner = await seed("owner", "admin");
  const admin = await seed("other-admin", "admin");
  const self = await seed("self-delete");
  const managed = await seed("admin-target");
  const survivor = await seed("survivor");
  const now = Date.now();

  assert.equal((await request("GET", "/account/profile", owner)).json().canDelete, false);
  assert.equal((await request("GET", "/account/profile", self)).json().canDelete, true);
  const adminUsers = (await request("GET", "/admin/users", admin)).json().users;
  assert.equal(adminUsers.find(user => user.id === "owner").canDelete, false);
  assert.equal(adminUsers.find(user => user.id === "other-admin").canDelete, false);
  assert.equal(adminUsers.find(user => user.id === "admin-target").canDelete, true);

  async function put(relative) {
    const filename = path.join(root, relative);
    await mkdir(path.dirname(filename), { recursive: true });
    await writeFile(filename, "fixture");
    return filename;
  }
  const originals = [
    await put("uploads/tenant.bin"),
    await put("pending/tenant.part"),
    await put("avatars/" + avatarFileName("self-delete")),
    await put("landmark-images/tenant.jpg"),
    await put("landmark-images/profile.jpg"),
  ];
  const boostcampDirectory = rememberStateDirectory("self-delete", "old-source");
  await mkdir(boostcampDirectory, { recursive: true });
  await writeFile(path.join(boostcampDirectory, "sync.json"), "{}");
  originals.push(boostcampDirectory);
  const sharedPoster = await put("uploads/shared.jpg");
  const survivorFile = await put("uploads/survivor.bin");
  db.prepare("INSERT INTO files (id,stored_name,original_name,mime,size,created_at,user_id,poster_name) VALUES (?,?,?,?,?,?,?,?)")
    .run("tenant-file", "tenant.bin", "tenant.bin", "application/octet-stream", 7, now, "self-delete", "shared.jpg");
  db.prepare("INSERT INTO files (id,stored_name,original_name,mime,size,created_at,user_id,poster_name) VALUES (?,?,?,?,?,?,?,?)")
    .run("survivor-file", "survivor.bin", "survivor.bin", "application/octet-stream", 7, now, "survivor", "shared.jpg");
  db.prepare("INSERT INTO pending_uploads (id,temp_name,original_name,mime,expected_size,created_at,visibility,user_id) VALUES (?,?,?,?,?,?,?,?)")
    .run("tenant-pending", "tenant.part", "tenant.bin", "application/octet-stream", 7, now, "private", "self-delete");
  db.prepare("INSERT INTO bundles (id,name,created_at,user_id) VALUES (?,?,?,?)").run("tenant-bundle", "Tenant bundle", now, "self-delete");
  db.prepare("INSERT INTO bundle_files (bundle_id,file_id) VALUES (?,?)").run("tenant-bundle", "tenant-file");
  db.prepare("INSERT INTO short_links (id,slug,name,target,created_at,user_id) VALUES (?,?,?,?,?,?)")
    .run("tenant-link", "tenant-link", "Tenant link", "https://example.test", now, "self-delete");
  db.prepare("INSERT INTO landmark_projects (id,name,image_name,image_original_name,image_mime,image_size,image_width,image_height,project_json,created_at,updated_at,user_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
    .run("tenant-project", "Project", "tenant.jpg", "tenant.jpg", "image/jpeg", 7, 1, 1, "{}", now, now, "self-delete");
  db.prepare("INSERT INTO landmark_project_images (project_id,view,image_name,image_original_name,image_mime,image_size,image_width,image_height) VALUES (?,?,?,?,?,?,?,?)")
    .run("tenant-project", "profile", "profile.jpg", "profile.jpg", "image/jpeg", 7, 1, 1);
  db.prepare("INSERT INTO verification (id,identifier,value,expiresAt) VALUES (?,?,?,?)")
    .run("reset-id", "reset-password:testing-token", "self-delete", now + 10000);
  db.prepare("INSERT INTO weight_settings (user_id) VALUES (?)").run("self-delete");
  const key = await request("POST", "/api-keys", self, { name: "Test key" });
  assert.equal(key.statusCode, 201, key.body);

  const exported = (await request("GET", "/account/export/account", self)).json().data;
  assert.deepEqual(exported.atlasProjects, [{ id: "tenant-project", slug: null, name: "Project", createdAt: now, updatedAt: now, project: {} }]);
  assert.deepEqual((await request("GET", "/account/export/account", survivor)).json().data.atlasProjects, []);

  const selfDelete = (cookie, value = password) => request("DELETE", "/account/delete", cookie, { password: value });
  assert.equal((await selfDelete(null)).statusCode, 401);
  assert.equal((await selfDelete(owner)).statusCode, 403);
  assert.equal((await selfDelete(self, "wrong password")).statusCode, 403);
  assert.equal((await request("DELETE", "/account/delete", null, { password }, { "x-api-key": key.json().token })).statusCode, 401);
  let finish;
  const inFlight = withAccountWrite("self-delete", () => new Promise(resolve => { finish = resolve; }));
  try { assert.equal((await selfDelete(self)).statusCode, 409); }
  finally { finish(); await inFlight; }
  const deleted = await selfDelete(self);
  assert.equal(deleted.statusCode, 200, deleted.body);
  assert.equal(deleted.json().deleted, true);
  assert.equal((await request("GET", "/account/profile", self)).statusCode, 401);
  assert.equal((await request("GET", "/profile?slug=self-delete", null)).statusCode, 404);
  for (const sql of [
    "SELECT 1 FROM user WHERE id=?",
    "SELECT 1 FROM account WHERE userId=?",
    "SELECT 1 FROM session WHERE userId=?",
    "SELECT 1 FROM apikey WHERE referenceId=?",
    "SELECT 1 FROM files WHERE user_id=?",
    "SELECT 1 FROM pending_uploads WHERE user_id=?",
    "SELECT 1 FROM bundles WHERE user_id=?",
    "SELECT 1 FROM short_links WHERE user_id=?",
    "SELECT 1 FROM landmark_projects WHERE user_id=?",
    "SELECT 1 FROM weight_settings WHERE user_id=?",
    "SELECT 1 FROM verification WHERE value=?",
  ]) assert.equal(db.prepare(sql).get("self-delete"), undefined, sql);
  await cleanupAccountFiles();
  for (const filename of originals) await assert.rejects(access(filename), { code: "ENOENT" });
  await access(sharedPoster);
  await access(survivorFile);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM account_disk_cleanup").get().count, 0);

  const adminDelete = (cookie, id, email) => request("DELETE", "/admin/users/" + id, cookie, { email, password });
  assert.equal((await adminDelete(survivor, "admin-target", "admin-target@example.test")).statusCode, 403);
  assert.equal((await adminDelete(admin, "owner", "owner@example.test")).statusCode, 403);
  assert.equal((await adminDelete(admin, "other-admin", "other-admin@example.test")).statusCode, 400);
  assert.equal((await adminDelete(admin, "admin-target", "survivor@example.test")).statusCode, 400);
  const removed = await adminDelete(admin, "admin-target", "admin-target@example.test");
  assert.equal(removed.statusCode, 200, removed.body);
  assert.equal((await request("GET", "/account/profile", managed)).statusCode, 401);
  assert.equal((await request("GET", "/account/profile", admin)).statusCode, 200);
  assert.equal((await request("GET", "/account/profile", survivor)).statusCode, 200);
});

