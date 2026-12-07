import { mockNotionClock } from "./notion-clock.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test, before, after } from "node:test";

const root = await mkdtemp(path.join(os.tmpdir(), "dacho-fitness-"));
process.env.UPLOAD_DIR = path.join(root, "uploads");
process.env.BETTER_AUTH_SECRET = "fitness-media-test-secret-with-thirty-two-characters";
process.env.EMAIL_TRANSPORT = "test";
process.env.MIN_FREE_BYTES = "0";
const build = process.env.DACHO_TEST_BUILD_DIR || "../dist";
const { buildApp } = await import(build + "/src/app.js");
const { db } = await import(build + "/src/shared/database.js");
const { hashPassword } = await import(build + "/src/shared/security.js");
const { cleanupAccountFiles } = await import(build + "/src/domains/identity/account-deletion.js");
const { setModules } = await import(build + "/src/domains/identity/modules.js");
const { ensureConnection, seal } = await import(build + "/src/domains/integrations/connection-store.js");
const { saveSource, saveBodySource } = await import(build + "/src/domains/weight/settings.js");
const app = await buildApp();
const origin = "https://app.dacho.me";
const photoPath = "/fitness-media/body";
const recordingPath = "/fitness-media/training";
const day = "2026-02-01";
const password = "correct horse battery";
const cookies = {};
function request(method, url, user = "alice", payload, headers = {}) {
  return app.inject({ method, url, payload, headers: { host: "app.dacho.me", origin, ...(user && { cookie: cookies[user] }), ...headers } });
}
async function ok(promise, status = 200) {
  const response = await promise;
  assert.equal(response.statusCode, status, response.body);
  return response.json();
}
async function upload(data, name, mime, category, user = "alice") {
  const session = await ok(request("POST", "/uploads", user, {
    name, type: mime, size: data.length, visibility: category ? "public" : "private",
    expiry: category ? "1d" : "permanent", keepLocation: !!category, fitnessCategory: category,
  }), 201);
  const completed = await ok(request("PUT", "/uploads/" + session.uploadId, user, data, {
    "content-type": "application/octet-stream", "content-length": String(data.length), "upload-offset": "0",
  }), 201);
  return completed.file;
}
const associate = (url, file, category, extra = {}, user = "alice") =>
  request("POST", url, user, { day, fileId: file.id, category, ...extra });

before(async () => {
  const hash = await hashPassword(password);
  for (const id of ["alice", "bob", "library-only"]) {
    const stamp = Date.now();
    db.prepare("INSERT INTO user (id,name,email,emailVerified,createdAt,updatedAt,role) VALUES (?,?,?,1,?,?,'user')")
      .run(id, id, `${id}@example.test`, stamp, stamp);
    db.prepare("INSERT INTO account (id,accountId,providerId,userId,password,createdAt,updatedAt) VALUES (?,?,'credential',?,?,?,?)")
      .run(id, id, id, hash, stamp, stamp);
    setModules(id, { files: true, weight: id !== "library-only", boostcamp: id !== "library-only" });
    const result = await request("POST", "/auth/sign-in/email", null, { email: `${id}@example.test`, password });
    assert.equal(result.statusCode, 200, result.body);
    cookies[id] = result.cookies.map(item => item.name + "=" + item.value).join("; ");
  }
});
after(async () => { await app.close(); db.close(); await rm(root, { recursive: true, force: true }); });

test("a fully received upload can be finalized after interruption and recovered by its owner", async () => {
  const data = Buffer.from("staged upload");
  const { uploadId } = await ok(request("POST", "/uploads", "bob", {
    name: "staged.txt", size: data.length, type: "text/plain", expiry: "permanent",
  }), 201);
  const endpoint = "/uploads/" + uploadId;
  assert.equal((await request("POST", endpoint + "/complete", "bob")).statusCode, 409);

  // Model an interruption after persisting the final offset, before finalization.
  const { temp_name } = db.prepare("SELECT temp_name FROM pending_uploads WHERE id=?").get(uploadId);
  await writeFile(path.join(root, "pending", temp_name), data);
  db.prepare("UPDATE pending_uploads SET received_size=expected_size WHERE id=?").run(uploadId);
  const status = await ok(request("GET", endpoint, "bob"));
  assert.equal(status.offset, data.length);
  assert.equal(status.processing, false);
  assert.equal((await request("POST", endpoint + "/complete")).statusCode, 404);
  const [first, replay] = await Promise.all([
    ok(request("POST", endpoint + "/complete", "bob")),
    ok(request("POST", endpoint + "/complete", "bob")),
  ]);
  assert.equal(first.file.id, replay.file.id);
  assert.deepEqual(await ok(request("GET", endpoint, "bob")), first);
  await ok(request("DELETE", "/files/" + first.file.id, "bob"));
  assert.equal((await request("GET", endpoint, "bob")).statusCode, 404);
});

let photo;
test("fitness upload enforces private, permanent storage and strips GPS while using normal Library delivery", async () => {
  const source = path.join(root, "progress.jpg");
  execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=c=gray:s=32x32", "-frames:v", "1", "-threads", "1", source]);
  execFileSync("exiftool", ["-overwrite_original", "-GPSLatitude=48", "-GPSLongitude=16", "-GPSLatitudeRef=N", "-GPSLongitudeRef=E", source]);
  assert.match(execFileSync("exiftool", ["-GPSLatitude", source], { encoding: "utf8" }), /48 deg/);
  const jpeg = await readFile(source);
  assert.equal((await request("POST", "/uploads", "library-only", { name: "test.jpg", type: "image/jpeg", size: jpeg.length, fitnessCategory: "photo" })).statusCode, 403);
  photo = await upload(jpeg, "progress.jpg", "image/jpeg", "photo");
  assert.equal(photo.visibility, "private");
  assert.equal(photo.expiresAt, null);
  const stored = path.join(process.env.UPLOAD_DIR, new URL(photo.mediaUrl).pathname.split("/").at(-1));
  assert.equal(execFileSync("exiftool", ["-GPSLatitude", stored], { encoding: "utf8" }), "");
  const library = await ok(request("GET", "/files?type=image"));
  assert.equal(library.files.find(file => file.id === photo.id).visibility, "private");
});

test("photo reuse, ownership, explicit sharing, lifecycle and rollback guards", async () => {
  assert.equal((await request("GET", photoPath, null)).statusCode, 401);
  assert.equal((await request("GET", photoPath, "library-only")).statusCode, 403);
  assert.equal((await associate(photoPath, photo, "photo", {}, "bob")).statusCode, 404);
  assert.equal((await associate(photoPath, photo, "photo", { day: "2026-02-31" })).statusCode, 400);
  await ok(request("PATCH", "/files", "alice", { ids: [photo.id], expiry: "1d" }));
  assert.equal((await associate(photoPath, photo, "photo")).statusCode, 422);
  await ok(request("PATCH", "/files", "alice", { ids: [photo.id], expiry: "permanent" }));
  const picker = await ok(request("GET", photoPath + "/library?category=photo"));
  assert.deepEqual(picker.items.map(item => item.id), [photo.id]);
  const photoPreview = picker.items[0].thumbnailUrl.replace(/^\/api/, "");
  const preview = await request("GET", photoPreview);
  assert.equal(preview.statusCode, 200);
  assert.equal(preview.headers["content-type"], "image/jpeg");
  assert.equal(preview.headers["cache-control"], "private, no-store");
  assert.equal((await request("GET", photoPreview, null)).statusCode, 401);
  assert.equal((await request("GET", photoPreview, "bob")).statusCode, 404);
  assert.equal((await request("GET", photoPreview, "library-only")).statusCode, 403);
  assert.deepEqual((await ok(request("GET", photoPath + "/library?category=photo", "bob"))).items, []);
  const requestId = randomUUID();
  const first = await ok(associate(photoPath, photo, "photo", { requestId, perspective: "front", notes: "private" }), 201);
  assert.deepEqual(await ok(associate(photoPath, photo, "photo", { requestId, perspective: "front", notes: "private" }), 201), first);
  const second = await ok(associate(photoPath, photo, "photo", { day: "2026-02-03", perspective: "front" }), 201);
  const listing = await ok(request("GET", photoPath + "?limit=1"));
  assert.equal(listing.items[0].id, second.id);
  assert.equal(listing.nextOffset, 1);
  assert.equal(listing.items[0].weight, null);
  assert.equal((await ok(request("GET", photoPath, "bob"))).items.length, 0);
  const target = photoPath + "/items/" + first.id;
  assert.equal((await request("PATCH", target, "bob", { notes: "bad" })).statusCode, 404);
  assert.equal((await request("DELETE", target, "bob")).statusCode, 404);
  assert.equal((await request("GET", target + "/media", "bob")).statusCode, 404);
  assert.equal((await request("GET", target + "/media", null)).statusCode, 401);
  const own = await request("GET", target + "/media", "alice", undefined, { range: "bytes=0-4" });
  assert.equal(own.statusCode, 206);
  assert.equal(own.headers["cache-control"], "private, no-store");
  assert.equal(own.rawPayload.length, 5);
  assert.throws(() => db.prepare("UPDATE files SET visibility='public' WHERE id=?").run(photo.id), /Fitness media files/);
  assert.throws(() => db.prepare("UPDATE files SET expires_at=1 WHERE id=?").run(photo.id), /permanent/);
  assert.equal((await request("PATCH", "/files", "alice", { ids: [photo.id], visibility: "public" })).statusCode, 409);
  assert.equal((await request("POST", "/bundles", "alice", { name: "Public", visibility: "public", fileIds: [photo.id] })).statusCode, 409);
  const { bundle } = await ok(request("POST", "/bundles", "alice", { name: "Private", visibility: "private", fileIds: [photo.id] }), 201);
  assert.equal((await request("PATCH", "/bundles/" + bundle.id, "alice", { visibility: "protected", password: "long-collection-password" })).statusCode, 409);
  assert.equal((await ok(request("GET", "/account/export/account"))).data.fitnessMedia.length, 2);
  await ok(request("DELETE", photoPath + "/items/" + second.id));
  await ok(request("PATCH", target, "alice", { allowSharing: true }));
  await ok(request("PATCH", "/files", "alice", { ids: [photo.id], visibility: "public" }));
  const fileHost = { host: "f.dacho.me" };
  const shared = await request("GET", "/media/" + new URL(photo.mediaUrl).pathname.split("/").at(-1), null, undefined, fileHost);
  assert.equal(shared.statusCode, 200);
  assert.equal(shared.headers["cache-control"], "private, no-store");
  assert.equal((await request("GET", target + "/media", null)).statusCode, 401);
  assert.equal((await associate(photoPath, photo, "photo")).statusCode, 409);
  assert.equal((await request("PATCH", target, "alice", { allowSharing: false })).statusCode, 409);
  await ok(request("PATCH", "/files", "alice", { ids: [photo.id], visibility: "private" }));
  await ok(request("PATCH", target, "alice", { allowSharing: false, notes: "updated" }));
  await ok(request("DELETE", target));
  assert.ok((await ok(request("GET", "/files"))).files.some(file => file.id === photo.id));
});

test("late set linking survives repeated imports, resolves zero values and avoids unrelated Notion rows", async t => {
  await mockNotionClock(t);
  const videoPath = path.join(root, "form.mp4");
  execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=c=gray:s=48x32:r=10", "-t", "1.5", "-threads", "1", "-pix_fmt", "yuv420p", videoPath]);
  const video = await upload(await readFile(videoPath), "form.mp4", "video/mp4", "recording");
  const choices = await ok(request("GET", recordingPath + "/library?category=recording"));
  const thumbnail = choices.items.find(item => item.id === video.id).thumbnailUrl;
  const cover = await request("GET", thumbnail.replace(/^\/api/, ""));
  assert.equal(cover.statusCode, 200);
  assert.equal(cover.headers["content-type"], "image/jpeg");
  const recording = await ok(associate(recordingPath, video, "recording"), 201);
  const endpoint = recordingPath + "/items/" + recording.id;
  const shareEndpoint = endpoint + "/share";
  assert.equal((await ok(request("GET", shareEndpoint))).details.pr, null);
  assert.equal((await request("GET", shareEndpoint, "bob")).statusCode, 404);
  const playback = await request("GET", endpoint + "/media", "alice", undefined, { range: "bytes=0-9" });
  assert.equal(playback.statusCode, 206);
  assert.equal(playback.headers["content-type"], "video/mp4");
  assert.equal((await request("HEAD", endpoint + "/poster")).statusCode, 200);
  const pdf = await upload(Buffer.from("%PDF-1.4\n%%EOF"), "review.pdf", "application/pdf");
  const analysisChoices = await ok(request("GET", recordingPath + "/library?category=analysis"));
  assert.equal(analysisChoices.items.find(item => item.id === pdf.id).thumbnailUrl, null);
  assert.equal((await associate(recordingPath, pdf, "analysis", { parentId: recording.id }, "bob")).statusCode, 404);
  await ok(associate(recordingPath, pdf, "analysis", { parentId: recording.id }), 201);
  assert.equal((await ok(request("GET", recordingPath + "?parentId=" + recording.id))).items[0].mime, "application/pdf");

  const log = "11111111-1111-4111-8111-111111111111";
  const weigh = "22222222-2222-4222-8222-222222222222";
  const body = "33333333-3333-4333-8333-333333333333";
  ensureConnection("alice");
  db.prepare("UPDATE boostcamp_connections SET notion_secret=?, notion_source=? WHERE user_id='alice'")
    .run(seal("alice", "notion", "fixture"), log);
  saveSource("alice", weigh);
  saveBodySource("alice", body);
  const rich = value => ({ type: "rich_text", rich_text: [{ plain_text: value }] });
  const num = number => ({ type: "number", number });
  const date = { type: "date", date: { start: day } };
  const page = (id, properties) => ({ id, object: "page", created_time: day, last_edited_time: day, properties });
  const src = (pageId, order, name, load, setId) => page(pageId, {
    "Boostcamp-ID": rich("sync-" + pageId), "Übung": rich(name), Datum: date,
    "Boostcamp-Quelle": rich(JSON.stringify({ exercise_id: "exercise-1", set_id: setId, workout: "stable-anchor", workout_id: "workout-id" })),
    Satznummer: num(order), Wiederholungen: num(8), "Gewicht (kg)": num(load), RIR: num(0),
  });
  const linkedPage = "page-1";
  let weightReads = 0;
  let logRows = [src(linkedPage, 1, "Back Squat (Barbell)", 60, "boostcamp-set-1")];
  let logUnavailable = false, bodyRows = [page("body-1", { Date: date, Waist: num(80) })];
  const originalFetch = global.fetch;
  global.fetch = async (url, init) => {
    assert.equal(init.headers.Authorization, "Bearer fixture");
    const [, , , source, action] = new URL(url).pathname.split("/");
    if (source === log && logUnavailable) return Response.json({}, { status: 503 });
    if (source === body && !action) return Response.json({ properties: { Name: { type: "title" }, Date: { type: "date" }, Waist: { type: "number" } } });
    if (source === weigh) weightReads++;
    const rows = source === log ? logRows : source === weigh ? [page("weight-1", { Datum: date, "Gewicht (kg)": num(81.25) })] : bodyRows;
    return Response.json({ results: rows, has_more: false, next_cursor: null });
  };
  t.after(() => { global.fetch = originalFetch; });
  const refreshImport = value => db.prepare("UPDATE boostcamp_connections SET last_success=? WHERE user_id='alice'").run(value);
  assert.equal((await request("PATCH", endpoint, "alice", { setPageId: "foreign-page" })).statusCode, 422);
  await ok(request("PATCH", endpoint, "alice", { setPageId: linkedPage, notes: "Keep tension" }));
  let { items: [linked] } = await ok(request("GET", recordingPath + "?setPageId=" + linkedPage));
  assert.equal(linked.training.set.load, 60);
  assert.equal(linked.training.set.rir, 0);
  const firstPreview = await ok(request("GET", shareEndpoint));
  assert.equal(firstPreview.details.lift, "60 kg × 8");
  assert.equal(firstPreview.details.pr, null, "a first recorded set cannot be called a PR");
  assert.equal((await ok(request("GET", recordingPath + "?from=2026-02-02"))).items.length, 0);
  assert.equal((await ok(request("GET", recordingPath + "?exerciseId=" + encodeURIComponent(linked.exerciseId)))).items.length, 1);
  logRows = [src("inserted-set", 1, "Barbell Squat", 40, "new-set"), src(linkedPage, 2, "Barbell Squat", 65, "boostcamp-set-1")];
  refreshImport("2026-02-03");
  ({ items: [linked] } = await ok(request("GET", recordingPath)));
  assert.equal(linked.training.set.order, 2);
  assert.equal(linked.training.set.load, 65);
  assert.equal(linked.training.exercise.name, "Barbell Squat");
  const preview = await ok(request("GET", shareEndpoint));
  assert.equal(preview.details.pr, "8-rep PR");
  assert.deepEqual(preview.optionalStats, { estimated: "82.3 kg", improvement: "+25 kg" });
  assert.equal(preview.canCheckBodyweight, true);
  assert.equal(weightReads, 0, "preparing a normal share does not read bodyweight");
  assert.equal((await request("POST", shareEndpoint, "alice", { revision: firstPreview.revision })).statusCode, 409);
  assert.equal((await request("POST", shareEndpoint, "bob", { revision: preview.revision })).statusCode, 404);
  const privateUrl = new URL(video.mediaUrl).pathname.replace(/^\/raw\//, "/media/");
  const fileHost = { host: "f.dacho.me" };
  assert.equal((await request("GET", privateUrl, null, undefined, fileHost)).statusCode, 403);
  const caption = "First <script> attempt";
  const { share } = await ok(request("POST", shareEndpoint, "alice", { revision: preview.revision, caption }), 201);
  assert.equal(share.details.day, null);
  assert.equal(share.details.caption, caption);
  assert.ok(share.expiresAt > Date.now());
  const publicPage = new URL(share.url).pathname;
  const publicMedia = publicPage.replace("/view/", "/media/");
  const publicPoster = publicPage.replace("/view/", "/thumb/");
  const recipient = await request("GET", publicPage, null, undefined, fileHost);
  assert.equal(recipient.statusCode, 200);
  assert.equal(recipient.headers["cache-control"], "private, no-store");
  assert.match(recipient.body, /8-rep PR/);
  assert.match(recipient.body, /First &lt;script&gt; attempt/);
  assert.doesNotMatch(recipient.body, /<dl class="lift-card-stats">/);
  assert.doesNotMatch(recipient.body, /Keep tension|review\.pdf|form\.mp4|<time /);
  const publicRange = await request("GET", publicMedia, null, undefined, { ...fileHost, range: "bytes=0-9" });
  assert.equal(publicRange.statusCode, 206);
  assert.equal(publicRange.headers["cache-control"], "private, no-store");
  assert.equal(publicRange.rawPayload.length, 10);
  assert.equal((await request("GET", publicPoster, null, undefined, fileHost)).statusCode, 200);
  assert.equal((await request("GET", privateUrl, null, undefined, fileHost)).statusCode, 403);
  assert.equal((await request("DELETE", shareEndpoint, "bob")).statusCode, 404);
  assert.equal((await ok(request("GET", "/account/export/account"))).data.fitnessLiftShares[0].url, share.url);
  assert.equal(weightReads, 0, "publishing default details does not read bodyweight");
  await ok(request("DELETE", shareEndpoint));
  for (const url of [publicPage, publicMedia, publicPoster])
    assert.equal((await request("GET", url, null, undefined, fileHost)).statusCode, 404);
  const withRatio = await ok(request("GET", shareEndpoint + "?bodyweight=true"));
  assert.equal(withRatio.optionalStats.bodyweight, "0.80×");
  assert.equal(weightReads, 1);
  assert.equal((await request("POST", shareEndpoint, "alice", {
    revision: preview.revision, statistics: ["bodyweight"],
  })).statusCode, 409);
  const { share: optedIn } = await ok(request("POST", shareEndpoint, "alice", {
    revision: withRatio.revision, statistics: ["estimated", "improvement", "bodyweight"],
  }), 201);
  assert.deepEqual(optedIn.details.stats, { estimated: "82.3 kg", improvement: "+25 kg", bodyweight: "0.80×" });
  const optedInPath = new URL(optedIn.url).pathname;
  const optedPage = await request("GET", optedInPath, null, undefined, fileHost);
  assert.match(optedPage.body, /<dt>Estimated 1RM<\/dt><dd>82\.3 kg<\/dd>/);
  assert.match(optedPage.body, /<dt>Load \/ bodyweight<\/dt><dd>0\.80×<\/dd>/);
  assert.doesNotMatch(optedPage.body, /81\.25/);
  logRows = [src("other-page", 2, "Barbell Squat", 99, "boostcamp-set-1")];
  refreshImport("2026-02-04");
  ({ items: [linked] } = await ok(request("GET", recordingPath)));
  assert.equal(linked.training.unresolved, true);
  assert.equal(linked.training.set, null);
  assert.equal((await ok(request("GET", shareEndpoint))).share.details.lift, "65 kg × 8", "the approved card is a snapshot");
  await ok(request("DELETE", shareEndpoint));
  assert.equal((await request("GET", optedInPath, null, undefined, fileHost)).statusCode, 404);
  const plainDraft = await ok(request("GET", shareEndpoint));
  assert.equal(plainDraft.details.pr, null);
  const { share: datedShare } = await ok(request("POST", shareEndpoint, "alice", {
    revision: plainDraft.revision, includeDate: true, expiry: "1d",
  }), 201);
  assert.equal(datedShare.details.day, day);
  const datedPath = new URL(datedShare.url).pathname;
  assert.strictEqual((await request("GET", datedPath, null, undefined, fileHost)).statusCode, 200);
  db.prepare("UPDATE fitness_lift_shares SET expires_at=1 WHERE media_id=?").run(recording.id);
  assert.equal((await request("GET", datedPath, null, undefined, fileHost)).statusCode, 404);
  const { share: replacement } = await ok(request("POST", shareEndpoint, "alice", {
    revision: plainDraft.revision, expiry: "never",
  }), 201);
  assert.equal(replacement.expiresAt, null);
  logUnavailable = true;
  refreshImport("2026-02-05");
  ({ items: [linked] } = await ok(request("GET", recordingPath)));
  assert.equal(linked.training.unresolved, true);
  assert.equal(linked.notes, "Keep tension");
  await ok(request("PATCH", endpoint, "alice", { notes: "Still editable" }));

  const progress = await ok(associate(photoPath, photo, "photo", { bodyId: "body-1" }), 201);
  let progressPage = await ok(request("GET", photoPath + "?id=" + progress.id));
  assert.equal(progressPage.items[0].weight.kg, 81.25);
  assert.equal(progressPage.items[0].measurement.values[0].value, 80);
  bodyRows = [];
  progressPage = await ok(request("GET", photoPath + "?id=" + progress.id));
  assert.equal(progressPage.items[0].measurement, null);
  assert.equal(progressPage.items[0].bodyId, "body-1");
  await ok(request("DELETE", "/files/" + video.id));
  assert.equal((await request("GET", new URL(replacement.url).pathname, null, undefined, fileHost)).statusCode, 404);
  assert.equal((await ok(request("GET", recordingPath + "?parentId=" + recording.id))).items.length, 0);
  assert.ok((await ok(request("GET", "/files"))).files.some(file => file.id === pdf.id));
  await ok(request("DELETE", "/account/delete", "alice", { password }));
  await cleanupAccountFiles();
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM fitness_media WHERE user_id='alice'").get().count, 0);
});
