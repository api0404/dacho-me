import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { disposablePostgres } from "../../scripts/fixtures/disposable-postgres.mjs";
import { seedAccount, signIn } from "./accounts.mjs";

let fixture, app, owner, other, libraryOnly;
const fileHost = { host: "f.dacho.me", origin: "https://f.dacho.me" };
const range = { range: "bytes=0-4" };
before(async () => {
  fixture = await disposablePostgres();
  app = await fixture.startApp();
  for (const [id, grants] of [["owner", { files: true, weight: true, boostcamp: true }],
    ["other", { files: true, weight: true, boostcamp: true }], ["library", { files: true }]]) {
    await seedAccount(fixture.pool, id, grants);
  }
  owner = (await signIn(app, "owner@example.test")).headers;
  other = (await signIn(app, "other@example.test")).headers;
  libraryOnly = (await signIn(app, "library@example.test")).headers;
});
after(() => fixture?.close());

const send = (method, url, headers, payload) => app.inject({ method, url, headers, payload });
async function ok(method, url, headers, payload, status = 200) {
  const res = await send(method, url, headers, payload);
  assert.equal(res.statusCode, status, res.body);
  return res.json();
}
const fileAs = cookie => ({ ...fileHost, cookie });
const deliveryPath = url => new URL(url).pathname.replace(/^\/raw\//, "/media/");
const attach = (area, fileId, category, extra = {}) => ok("POST", "/fitness-media/" + area, owner,
  { fileId, category, day: "2026-01-03", ...extra }, 201);
async function upload(headers, jpeg, name, extra = {}) {
  const pending = await ok("POST", "/uploads", headers,
    { name, type: "image/jpeg", size: jpeg.length, visibility: "private", expiry: "permanent", ...extra }, 201);
  return (await ok("PUT", "/uploads/" + pending.uploadId,
    { ...headers, "content-type": "application/octet-stream", "upload-offset": "0" }, jpeg, 201)).file;
}
async function jpg(name) {
  const path = join(fixture.directory, name);
  execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=c=gray:s=32x32", "-frames:v", "1", "-threads", "1", path]);
  return path;
}
async function dbFile(id, mime, bytes, extension = "mp4") {
  const name = id + "." + extension;
  await writeFile(join(fixture.directory, "uploads", name), bytes);
  await fixture.pool.query(`
    INSERT INTO library.files (id,user_id,stored_name,original_name,mime,size,created_at,visibility,final_hash)
    VALUES ($1,'owner',$2,$2,$3,$4,now(),'private','fixture-hash')
  `, [id, name, mime, bytes.length]);
  return name;
}

test("R4 strips GPS through the real fitness upload and protects files, previews, ranges and collections", async () => {
  const source = await jpg("synthetic-progress.jpg");
  execFileSync("exiftool", ["-overwrite_original", "-GPSLatitude=42", "-GPSLongitude=12",
    "-GPSLatitudeRef=N", "-GPSLongitudeRef=E", source]);
  const gps = path => execFileSync("exiftool", ["-GPSLatitude", "-GPSLongitude", path], { encoding: "utf8" });
  assert.match(gps(source), /42 deg/);
  const jpeg = await readFile(source);
  const details = { name: "test.jpg", type: "image/jpeg", size: jpeg.length, fitnessCategory: "photo" };
  assert.equal((await send("POST", "/uploads", libraryOnly, details)).statusCode, 403);
  const photo = await upload(owner, jpeg, "progress.jpg", { fitnessCategory: "photo", visibility: "public", expiry: "1d" });
  assert.equal(photo.visibility, "private");
  assert.equal(photo.expiresAt, null);
  const path = deliveryPath(photo.mediaUrl);
  const stored = join(fixture.directory, "uploads", path.split("/").at(-1));
  assert.equal(gps(stored), "");
  const sanitized = await readFile(stored);
  const item = await attach("body", photo.id, "photo");
  const itemPath = "/fitness-media/body/items/" + item.id;
  const preview = "/fitness-media/body/library/" + photo.id + "/preview?category=photo";
  assert.equal((await send("GET", preview, other)).statusCode, 404);
  assert.equal((await send("GET", preview, libraryOnly)).statusCode, 403);
  assert.equal((await send("GET", preview, owner)).statusCode, 200);
  assert.equal((await send("PATCH", itemPath, other, { notes: "foreign update" })).statusCode, 404);
  assert.equal((await send("DELETE", itemPath, other)).statusCode, 404);
  assert.equal((await send("GET", itemPath + "/media", other)).statusCode, 404);
  assert.equal((await send("POST", "/fitness-media/body", other, { fileId: photo.id, category: "photo", day: "2026-01-03" })).statusCode, 404);
  assert.equal((await send("GET", path, { ...fileHost, ...range })).statusCode, 403);
  assert.equal((await send("GET", path, { ...fileAs(other.cookie), ...range })).statusCode, 403);
  const served = await send("GET", path, { ...fileAs(owner.cookie), ...range });
  assert.equal(served.statusCode, 206, served.body);
  assert.deepEqual(served.rawPayload, sanitized.subarray(0, 5));
  assert.equal(served.headers["content-range"], `bytes 0-4/${sanitized.length}`);
  assert.equal(served.headers["cache-control"], "private, no-store");

  const { link } = await ok("POST", "/links", owner, { target: photo.mediaUrl, slug: "fixture-private-photo" }, 201);
  const redirect = await send("GET", new URL(link.url).pathname, { host: "s.dacho.me" });
  assert.equal(redirect.statusCode, 302);
  assert.equal(redirect.headers.location, photo.mediaUrl);
  assert.equal((await send("GET", deliveryPath(redirect.headers.location), fileHost)).statusCode, 403);

  const { bundle } = await ok("POST", "/bundles", owner, { name: "Private", fileIds: [photo.id] }, 201);
  const bundlePath = "/bundle/" + bundle.id;
  assert.equal((await send("GET", bundlePath, fileHost)).statusCode, 403);
  assert.equal((await send("GET", bundlePath + "/download", fileAs(other.cookie))).statusCode, 403);
  const zipped = await send("GET", bundlePath + "/download", fileAs(owner.cookie));
  assert.equal(zipped.statusCode, 200);
  assert.equal(zipped.rawPayload.subarray(0, 2).toString(), "PK");
  assert.equal((await send("PATCH", "/bundles/" + bundle.id, owner, { visibility: "public", confirmExposure: true })).statusCode, 409);
  const publicBundle = await ok("POST", "/bundles", owner, { name: "Public", visibility: "public" }, 201);
  assert.equal((await send("POST", "/bundles/" + publicBundle.bundle.id + "/files", owner,
    { fileId: photo.id, confirmExposure: true })).statusCode, 409);
  for (const mutation of [
    ["UPDATE library.files SET visibility='public' WHERE id=$1", [photo.id], "fitness_media_guard_file"],
    ["UPDATE library.files SET expires_at=now() WHERE id=$1", [photo.id], "fitness_media_guard_file"],
    ["UPDATE library.collections SET visibility='public' WHERE id=$1", [bundle.id], "fitness_media_guard_collection"],
    ["INSERT INTO library.collection_files (user_id,collection_id,file_id) VALUES ('owner',$1,$2)",
      [publicBundle.bundle.id, photo.id], "fitness_media_guard_membership"],
  ]) {
    await assert.rejects(fixture.pool.query(mutation[0], mutation[1]), { code: "23514", constraint: mutation[2] });
  }
  await ok("PATCH", itemPath, owner, { allowSharing: true });
  await ok("PATCH", "/files", owner, { ids: [photo.id], visibility: "public" });
  assert.equal((await send("GET", path, fileHost)).headers["cache-control"], "private, no-store");
  await ok("PATCH", "/files", owner, { ids: [photo.id], visibility: "private" });
  assert.equal((await send("GET", path, fileHost)).statusCode, 403);
});

test("R4 enforces protected Library passwords, file expiry, and short-link revocation", async () => {
  const name = await dbFile("locked", "text/plain", Buffer.from("0123456789"), "txt");
  const { hashPassword } = await import("../../dist/src/shared/security.js");
  const password = "synthetic share password";
  await fixture.pool.query("UPDATE library.files SET visibility='protected',password_hash=$1 WHERE id='locked'", [await hashPassword(password)]);
  const media = "/media/" + name;
  const view = "/view/" + name;
  const form = value => send("POST", view, { ...fileHost, "content-type": "application/x-www-form-urlencoded" },
    new URLSearchParams({ password: value }).toString());
  assert.equal((await send("GET", media, { ...fileHost, ...range })).statusCode, 403);
  assert.equal((await form("incorrect")).statusCode, 401);
  const access = await form(password);
  assert.equal(access.statusCode, 303, access.body);
  const cookie = access.cookies.map(({ name, value }) => name + "=" + value).join("; ");
  const bytes = await send("GET", media, { ...fileAs(cookie), ...range });
  assert.equal(bytes.statusCode, 206);
  assert.equal(bytes.body, "01234");
  await fixture.pool.query("UPDATE library.files SET expires_at=now()-interval '1 second' WHERE id='locked'");
  assert.equal((await send("GET", media, fileAs(cookie))).statusCode, 404);
  const member = await dbFile("private-member", "text/plain", Buffer.from("collection member"), "txt");
  const { bundle } = await ok("POST", "/bundles", owner, {
    name: "Protected collection", visibility: "protected", password, fileIds: ["private-member"],
    confirmExposure: true,
  }, 201);
  const collection = "/bundle/" + bundle.id;
  const memberPath = "/media/" + member;
  assert.equal((await send("GET", memberPath, fileHost)).statusCode, 403);
  const unlock = await send("POST", collection, { ...fileHost, "content-type": "application/x-www-form-urlencoded" },
    new URLSearchParams({ password }).toString());
  assert.equal(unlock.statusCode, 303, unlock.body);
  const grant = fileAs(unlock.cookies.map(({ name, value }) => name + "=" + value).join("; "));
  const throughCollection = await send("GET", memberPath, { ...grant, ...range });
  assert.equal(throughCollection.statusCode, 206, throughCollection.body);
  assert.equal(throughCollection.body, "colle");
  assert.equal((await send("GET", collection + "/download", grant)).statusCode, 200);
  await ok("DELETE", "/bundles/" + bundle.id, owner);
  assert.equal((await send("GET", memberPath, grant)).statusCode, 403);
  assert.equal((await send("GET", collection + "/download", grant)).statusCode, 404);
  const { link } = await ok("POST", "/links", owner, { target: "https://example.test/fixture", slug: "fixture-revocation" }, 201);
  await ok("DELETE", "/links/" + link.id, owner);
  assert.equal((await send("GET", new URL(link.url).pathname, { host: "s.dacho.me" })).statusCode, 404);
});

test("R4 requires fresh lift share consent, snapshots opted-in stats, and revokes ranges and child associations", async () => {
  const video = Buffer.from("synthetic-video");
  const name = await dbFile("recording", "video/mp4", video);
  const analysisPath = await jpg("synthetic-analysis.jpg");
  await dbFile("analysis", "image/jpeg", await readFile(analysisPath), "jpg");

  const { saveWorkouts } = await import("../../dist/src/domains/training/ingest.js");
  const { inTransaction, postgresPool } = await import("../../dist/src/shared/postgres.js");
  const ingest = loads => inTransaction(postgresPool(), client => saveWorkouts(client, "owner", loads.map(([day, weight]) => ({
    key: day, source_id: day, completed: day + "T11:00:00Z", day: "Upper", title: "Test", program: "Fixture",
    fully_mapped: true, duration_seconds: 600, sets: [{ exercise: "Barbell Press", exercise_id: "press", source_name: "Barbell Press",
      set_id: "working-set", number: 1, weight, reps: 8, rir: 0, note: "", seconds: null, exercise_order: 1 }],
  }))));
  await ingest([["2026-01-02", 60], ["2026-01-03", 65]]);
  const [{ source_page_id: setPageId }] = (await fixture.pool.query(
    "SELECT source_page_id FROM training.sets WHERE user_id='owner' AND session_id='workout:2026-01-03'")).rows;
  await ok("POST", "/weight/measurements", owner, { day: "2026-01-03", time: "09:00", kg: 65, booking: randomUUID() });
  const item = await attach("training", "recording", "recording", { setPageId });
  const child = await attach("training", "analysis", "analysis", { parentId: item.id });
  const itemPath = "/fitness-media/training/items/" + item.id;
  const sharePath = itemPath + "/share";
  const first = await ok("GET", sharePath, owner);
  assert.equal(first.optionalStats.bodyweight, undefined);
  assert.equal(first.details.pr, "8-rep PR");
  await ingest([["2026-01-03", 70]]);
  assert.equal((await send("POST", sharePath, owner, { revision: first.revision })).statusCode, 409);
  assert.equal((await send("GET", sharePath, other)).statusCode, 404);

  const draft = await ok("GET", sharePath + "?bodyweight=true", owner);
  assert.equal(draft.optionalStats.bodyweight, "1.08×");
  assert.equal(draft.optionalStats.improvement, "+10 kg");
  const { share } = await ok("POST", sharePath, owner,
    { revision: draft.revision, caption: "Fixture lift", statistics: ["bodyweight", "improvement"], expiry: "1d" }, 201);
  assert.equal(share.details.lift, "70 kg × 8");
  assert.equal(share.details.day, null);
  assert.deepEqual(share.details.stats, { bodyweight: "1.08×", improvement: "+10 kg" });
  const publicPath = new URL(share.url).pathname;
  const token = publicPath.split("/").at(-1);
  assert.equal((await send("GET", "/media/" + name, fileHost)).statusCode, 403);
  const publicRange = await send("GET", "/media/pr/" + token, { ...fileHost, ...range });
  assert.equal(publicRange.statusCode, 206);
  assert.deepEqual(publicRange.rawPayload, video.subarray(0, 5));
  assert.match(publicRange.headers["cache-control"], /no-store/);
  await ingest([["2026-01-03", 80]]);
  assert.deepEqual((await ok("GET", sharePath, owner)).share, share);
  const publicPage = await send("GET", publicPath, fileHost);
  assert.equal(publicPage.statusCode, 200);
  assert.match(publicPage.body, /70 kg × 8/);
  assert.doesNotMatch(publicPage.body, /80 kg × 8|2026-01-03/);
  await fixture.pool.query("UPDATE library.lift_shares SET expires_at=now()-interval '1 second' WHERE media_id=$1", [item.id]);
  assert.equal((await send("GET", publicPath, fileHost)).statusCode, 404);
  assert.equal((await send("GET", "/media/pr/" + token, { ...fileHost, ...range })).statusCode, 404);
  const fresh = await ok("GET", sharePath, owner);
  const { share: replacement } = await ok("POST", sharePath, owner, { revision: fresh.revision }, 201);
  assert.notEqual(replacement.url, share.url);
  await ok("DELETE", sharePath, owner);
  assert.equal((await send("GET", new URL(replacement.url).pathname, fileHost)).statusCode, 404);
  await ok("DELETE", itemPath, owner);
  assert.equal((await send("GET", "/fitness-media/training/items/" + child.id + "/media", owner)).statusCode, 404);
  assert.equal((await fixture.pool.query("SELECT id FROM library.fitness_media WHERE id=ANY($1)", [[item.id, child.id]])).rowCount, 0);
  assert.equal((await fixture.pool.query("SELECT id FROM library.files WHERE id IN ('recording','analysis')")).rowCount, 2);
});
