import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 320, height: 860 }, isMobile: true, hasTouch: true });
await page.addInitScript(() => {
  Object.defineProperty(navigator, "standalone", { value: true });
  Object.defineProperty(navigator, "share", { value: async input => { window.sharedLift = input; } });
  Object.defineProperty(navigator, "clipboard", { value: { writeText: async url => { window.copiedLift = url; } } });
});
const base = process.env.FRONTEND_TEST_URL || "http://127.0.0.1:8097";
const png = execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc=s=180x260:r=1", "-threads", "1",
  "-frames:v", "1", "-f", "image2pipe", "-vcodec", "png", "pipe:1"]);
const video = execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc=s=160x96:r=10", "-t", "1.5",
  "-threads", "1", "-f", "webm", "-c:v", "libvpx", "pipe:1"]);
const sessions = [{
  id: "workout:fixture", mediaSessionId: "fixture", day: "2026-02-10", startedAt: null, completedAt: null, split: "Leg day",
  title: "Leg day", count: 1, durationSeconds: null,
  exercises: [{ name: "Barbell Squat (long exercise name for narrow screens)", series: "squat", mode: "barbell", perSide: false, mediaExerciseId: "squat-key",
    sets: [{ id: "set-a", pageId: "page-a", mediaIdentity: "stable-key", order: 1, load: 60, reps: 8, rir: 0, note: "" }] }],
}];
const training = {
  session: { id: "workout:fixture", day: "2026-02-10", title: "Leg day" },
  exercise: { name: "Barbell Squat", series: "squat", perSide: false }, set: { load: 60, reps: 8, rir: 0 }, unresolved: false,
};
function item(id, day, category, extra = {}) {
  const area = category === "photo" ? "body" : "training";
  const path = `/api/fitness-media/${area}/items/${id}`;
  return { id, fileId: id + "-file", day, category, time: null, perspective: "front", notes: "",
    allowSharing: false, attachmentCount: 0, weight: null, training: null, status: "ready",
    name: id + (category === "photo" ? ".png" : ".webm"), mime: category === "photo" ? "image/png" : "video/webm",
    mediaUrl: path + "/media", downloadUrl: path + "/download", posterUrl: category === "photo" ? null : path + "/poster", ...extra };
}
const items = [
  item("first", "2026-02-10", "photo", { weight: { kg: 80.5 } }),
  item("second", "2026-02-01", "photo", { weight: { kg: 82 } }),
  item("squat", "2026-02-10", "recording", { exerciseId: "source:squat-key", sessionId: "source:fixture", setPageId: "page-a", training, attachmentCount: 1 }),
  item("before-import", "2026-02-05", "recording"),
  item("review", "2026-02-10", "analysis", { name: "review.pdf", parentId: "squat", mime: "application/pdf", posterUrl: null }),
];
let savedPhoto, savedRecording, uploadInput, lastSetFilter, lastExerciseFilter;
let finishUpload;
const uploadGate = new Promise(resolve => { finishUpload = resolve; });
let uploadChunks = 0, attachAttempts = 0, recordingRequestId;
let completionReads = 0;
const prDraft = {
  revision: "fixture-revision",
  details: { title: "Barbell Squat (Barbell)", lift: "60 kg × 8", pr: "8-rep PR", day: "2026-02-10" },
  canCheckBodyweight: true,
  optionalStats: { estimated: "76 kg", improvement: "+5 kg" },
};
const prUrl = "https://f.dacho.me/view/pr/test-pr";
let liftShare;
const user = { id: "test", name: "Test", role: "user" };
const errors = [];
page.on("pageerror", error => errors.push(error.message));
await page.route("**/auth/get-session", route => route.fulfill({ json: { user } }));
await page.route("**/api/account/access", route => route.fulfill({ json: { modules: { files: true, weight: true, boostcamp: true } } }));
await page.route("**/api/weight/body/readings", route => route.fulfill({ status: 409, json: { error: "Not configured." } }));
await page.route("**/api/training/analytics", route => route.fulfill({
  json: { sessions, omitted: 0, connected: true, logSource: "training", planSource: null, program: { days: [], omitted: 0 } },
}));
await page.route("**/api/uploads**", async route => {
  if (route.request().method() === "GET") {
    completionReads++;
    if (completionReads === 1) return route.fulfill({ status: 503, json: { error: "Status temporarily unavailable." } });
    return route.fulfill({ json: completionReads === 2
      ? { offset: video.length, processing: true }
      : { offset: video.length, complete: true, file: { id: "new-video", name: "new-video.webm" } } });
  }
  if (route.request().method() === "POST") {
    uploadInput = route.request().postDataJSON();
    return route.fulfill({ status: 201, json: { uploadId: "fitness-upload", offset: 0, chunkSize: Math.ceil(video.length / 2) } });
  }
  uploadChunks++;
  const offset = Number(route.request().headers()["upload-offset"]) + route.request().postDataBuffer().length;
  if (offset < video.length) return route.fulfill({ json: { offset, complete: false } });
  await uploadGate;
  return route.fulfill({ status: 524, body: "A timeout occurred" });
});
await page.route("**/api/fitness-media/**", route => {
  const url = new URL(route.request().url());
  const [, , , area, action, id, variant] = url.pathname.split("/");
  if (variant === "share") {
    if (route.request().method() === "DELETE") {
      liftShare = undefined;
      return route.fulfill({ json: { revoked: true } });
    }
    if (route.request().method() === "POST") {
      const input = route.request().postDataJSON();
      assert.equal(input.revision, "fixture-with-ratio");
      assert.equal(input.caption, "New 8-rep best");
      assert.equal(input.includeDate, true);
      assert.equal(input.expiry, "7d");
      assert.deepEqual(input.statistics, ["estimated", "bodyweight"]);
      liftShare = { url: prUrl, expiresAt: Date.now() + 604800000, details: {
        ...prDraft.details, caption: input.caption, stats: { estimated: "76 kg", bodyweight: "0.80×" },
      } };
      return route.fulfill({ status: 201, json: { share: liftShare } });
    }
    const draft = url.searchParams.has("bodyweight") ? {
      ...prDraft, revision: "fixture-with-ratio", optionalStats: { ...prDraft.optionalStats, bodyweight: "0.80×" },
    } : prDraft;
    return route.fulfill({ json: liftShare ? { share: liftShare } : draft });
  }
  if (variant === "poster" || variant === "preview") return route.fulfill({ contentType: "image/png", body: png });
  if (variant === "media") return route.fulfill(area === "body" ? { contentType: "image/png", body: png } : { contentType: "video/webm", body: video });
  if (action === "library") {
    const body = area === "body";
    const file = body ? { id: "library-photo", name: "Library photo.png", mime: "image/png" } :
      { id: "library-video", name: "Library video.webm", mime: "video/webm" };
    const withoutPreview = { id: "without-preview", name: "Recording without poster.webm", mime: "video/webm", shared: 0, thumbnailUrl: null };
    return route.fulfill({ json: { items: [
      { ...file, shared: 0, thumbnailUrl: `/api/fitness-media/${area}/library/${file.id}/preview` },
      ...(body ? [] : [withoutPreview]),
    ], nextOffset: null } });
  }
  if (action === "counts") return route.fulfill({ json: { sets: [{ pageId: "page-a", setId: "set-a", count: 1, identity: "stable-key" }] } });
  if (route.request().method() === "POST") {
    const input = route.request().postDataJSON();
    if (area === "body") savedPhoto = input;
    else {
      attachAttempts++;
      if (attachAttempts === 1) {
        recordingRequestId = input.requestId;
        return route.fulfill({ status: 503, json: { error: "Attachment service unavailable." } });
      }
      assert.equal(input.requestId, recordingRequestId, "attachment retry keeps its request ID");
      savedRecording = input;
    }
    items.push(item(area + "-saved", input.day, input.category, { ...input, ...(area === "training" && { training }) }));
    return route.fulfill({ status: 201, json: { id: area + "-saved" } });
  }
  if (route.request().method() === "PATCH") {
    Object.assign(items.find(item => item.id === id), route.request().postDataJSON(), { training });
    return route.fulfill({ json: { id } });
  }
  const filters = url.searchParams;
  if (filters.has("setPageId")) lastSetFilter = filters.get("setPageId");
  if (filters.has("exerciseId")) lastExerciseFilter = filters.get("exerciseId");
  const results = items.filter(item => {
    if (filters.has("id")) return item.id === filters.get("id");
    if (filters.has("parentId")) return item.parentId === filters.get("parentId");
    return item.category === (area === "body" ? "photo" : "recording") &&
      (!filters.has("setPageId") || filters.get("setPageId") === item.setPageId) &&
      (!filters.has("exerciseId") || filters.get("exerciseId") === item.exerciseId) &&
      (!filters.has("from") || filters.get("from") <= item.day);
  });
  return route.fulfill({ json: { items: results.sort((a, b) => b.day.localeCompare(a.day)), nextOffset: null } });
});

async function fits(locator) {
  assert.ok(await locator.evaluate(el => el.scrollWidth <= el.clientWidth + 1), "view has no horizontal overflow");
}
async function previewLoaded(locator) {
  const image = await locator.locator("img").elementHandle();
  await page.waitForFunction(element => element.complete && element.naturalWidth > 0, image);
}
async function checkEditorLayout(dialog) {
  await fits(dialog);
  assert.ok(await dialog.locator(".fitness-field-row").evaluate(row => {
    const [day, time] = [...row.querySelectorAll("input")].map(input => input.getBoundingClientRect());
    const [dayLabel, timeLabel] = [...row.querySelectorAll("label")].map(label => label.getBoundingClientRect());
    return dayLabel.top === timeLabel.top && day.top === time.top && day.height === time.height && Math.abs(day.width - time.width) <= 1;
  }), "date and time controls align in equal columns");
  assert.ok(await dialog.locator(".fitness-sources").evaluate(row => {
    const sources = [...row.children].map(element => element.getBoundingClientRect());
    return sources.every(source => source.top === sources[0].top && source.height === sources[0].height && source.height >= 44);
  }), "source controls share one row and a common touch target");
}
try {
  await page.goto(base + "/weight#photos");
  await page.getByRole("button", { name: "View first.png" }).waitFor();
  await fits(page.locator(".fitness-gallery"));
  await page.getByRole("button", { name: "Compare", exact: true }).click();
  await page.getByRole("checkbox", { name: "Compare first.png" }).check();
  await page.getByRole("checkbox", { name: "Compare second.png" }).check();
  await page.getByRole("button", { name: "Compare photos" }).click();
  const comparison = page.getByRole("dialog", { name: "Compare photos" });
  await comparison.getByText("9 days apart · Weight change -1.5 kg").waitFor();
  assert.equal(await comparison.locator("figure").count(), 2);
  assert.ok(await comparison.locator("figure").evaluateAll(figures => figures[0].offsetTop === figures[1].offsetTop));
  await fits(comparison);
  await page.screenshot({ path: "/tmp/dacho-fitness-comparison-mobile.png" });
  await comparison.getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: "Add photo" }).click();
  const photoEditor = page.getByRole("dialog", { name: "Add progress photo" });
  await photoEditor.getByText("Body measurements are unavailable.", { exact: false }).waitFor();
  const share = photoEditor.getByLabel("Allow sharing through Library");
  assert.equal(await share.isChecked(), false);
  assert.equal(await share.evaluate(input => getComputedStyle(input.parentElement).display), "flex");
  await checkEditorLayout(photoEditor);
  await page.screenshot({ path: "/tmp/dacho-fitness-photo-editor-mobile.png" });
  await photoEditor.getByRole("button", { name: "Library", exact: true }).click();
  const libraryPhoto = photoEditor.getByRole("button", { name: "Library photo.png" });
  await previewLoaded(libraryPhoto);
  await fits(photoEditor);
  await page.screenshot({ path: "/tmp/dacho-fitness-library-picker-mobile.png" });
  await libraryPhoto.click();
  await previewLoaded(photoEditor.locator(".fitness-selected-file"));
  await photoEditor.getByLabel("Perspective").selectOption("side");
  await photoEditor.getByRole("button", { name: "Save", exact: true }).click();
  await photoEditor.waitFor({ state: "hidden" });
  assert.equal(savedPhoto.fileId, "library-photo");
  assert.equal(savedPhoto.perspective, "side");
  assert.equal(savedPhoto.allowSharing, false);

  await page.goto(base + "/training?session=workout%3Afixture#sessions");
  await page.getByRole("link", { name: "Set 1: 1 attachment" }).click();
  await page.getByRole("button", { name: "View squat.webm" }).waitFor();
  assert.equal(lastSetFilter, "page-a");
  await page.getByRole("button", { name: "Add recording" }).click();
  const recordingEditor = page.getByRole("dialog", { name: "Add recording" });
  assert.equal(await recordingEditor.getByLabel("Set", { exact: true }).inputValue(), "page-a");
  await checkEditorLayout(recordingEditor);
  await page.screenshot({ path: "/tmp/dacho-fitness-recording-editor-mobile.png" });
  await recordingEditor.getByLabel("Choose file").setInputFiles({ name: "new-video.webm", mimeType: "video/webm", buffer: video });
  await recordingEditor.getByLabel("Technique notes").fill("Steady tempo");
  await recordingEditor.getByRole("button", { name: "Save", exact: true }).click();
  await recordingEditor.waitFor({ state: "hidden" });
  const uploads = page.getByRole("region", { name: "Fitness uploads" });
  await uploads.getByRole("progressbar", { name: "Upload progress for new-video.webm" }).waitFor();
  await page.waitForFunction(() => !history.state?.dachoSheet);
  const appTabs = page.getByRole("navigation", { name: "Application tabs" });
  await appTabs.getByRole("link", { name: "Body", exact: true }).click();
  await page.waitForURL(/\/weight(?:#|$)/);
  await uploads.getByRole("progressbar").waitFor();
  await page.waitForFunction(() => Number(document.querySelector(".fitness-transfer progress")?.getAttribute("value")) > 0 ||
    document.querySelector(".fitness-transfer-status")?.textContent === "Processing media…");
  assert.equal(attachAttempts, 0, "association waits for the upload");
  await page.screenshot({ path: "/tmp/dacho-fitness-upload-mobile.png" });
  await page.setViewportSize({ width: 1280, height: 900 });
  await uploads.getByRole("progressbar").waitFor();
  await fits(uploads);
  await page.screenshot({ path: "/tmp/dacho-fitness-upload-desktop.png" });
  await page.setViewportSize({ width: 320, height: 860 });
  finishUpload();
  await uploads.getByText("Attachment service unavailable.").waitFor();
  await uploads.getByRole("button", { name: "Retry" }).click();
  await uploads.getByText("Attachment saved").waitFor();
  assert.equal(uploadChunks, 2, "retry saves the uploaded Library file without transferring it again");
  assert.equal(completionReads, 3, "recover the final receipt after a processing timeout");
  assert.equal(savedRecording.setPageId, "page-a");
  assert.equal(uploadInput.fitnessCategory, "recording");
  assert.equal(uploadInput.visibility, "private");
  assert.equal(uploadInput.keepLocation, false);
  await appTabs.getByRole("link", { name: "Activity", exact: true }).click();
  await page.getByRole("button", { name: /View training-saved/ }).waitFor();
  await page.getByRole("button", { name: "Show all recordings" }).click();
  const filters = page.getByRole("group", { name: "Recording filters" });
  await filters.getByLabel("Filter by exercise").waitFor();
  await fits(filters);
  assert.equal(await page.getByRole("navigation", { name: "Activity", exact: true }).count(),0,"recordings are a detail page");
  await fits(page.locator(".training-page > .page-body"));
  assert.ok(await filters.evaluate(group => {
    const [exercise, from, to] = [...group.querySelectorAll("select, input")].map(el => el.getBoundingClientRect());
    return exercise.top < from.top && from.top === to.top && from.left < to.left &&
      from.width >= 120 && Math.abs(from.width - to.width) <= 1;
  }), "the exercise spans the filter row and date controls stay equal and usable");
  await page.screenshot({ path: "/tmp/dacho-fitness-filters-mobile.png" });
  await page.getByLabel("Filter by exercise").selectOption("source:squat-key");
  await page.getByLabel("Capture date from").fill("2026-02-08");
  await page.getByRole("button", { name: "View squat.webm" }).click();
  assert.equal(lastExerciseFilter, "source:squat-key");
  const viewer = page.getByRole("dialog", { name: "Barbell Squat" });
  await viewer.getByText("60 kg · 8 reps · 0 RIR", { exact: false }).waitFor();
  const player = viewer.locator("video");
  await player.evaluate(element => element.play());
  await page.waitForFunction(() => document.querySelector("dialog video")?.currentTime > 0);
  await viewer.getByRole("button", { name: "review.pdf" }).waitFor();
  await viewer.getByRole("button", { name: "Share PR" }).click();
  const sharing = page.getByRole("dialog", { name: "Share recording" });
  const prPreview = sharing.getByRole("article", { name: "Public preview" });
  await prPreview.getByText("8-rep PR").waitFor();
  await prPreview.getByRole("heading", { name: "Barbell Squat", exact: true }).waitFor();
  assert.equal(await sharing.getByRole("checkbox", { name: "Include date" }).isChecked(), false);
  assert.equal(await prPreview.locator("dl").count(), 0);
  await sharing.getByRole("checkbox", { name: "Estimated 1RM" }).check();
  await prPreview.getByText("76 kg").waitFor();
  await sharing.getByRole("checkbox", { name: "Load relative to bodyweight" }).check();
  await prPreview.getByText("0.80×").waitFor();
  await sharing.getByLabel("Caption").fill("New 8-rep best");
  await sharing.getByRole("checkbox", { name: "Include date" }).check();
  await prPreview.getByText("New 8-rep best").waitFor();
  await fits(sharing);
  await sharing.evaluate(dialog => { dialog.scrollTop = 0; });
  await page.screenshot({ path: "/tmp/dacho-lift-share-mobile.png" });
  await page.setViewportSize({ width: 390, height: 860 });
  await fits(sharing);
  await page.screenshot({ path: "/tmp/dacho-lift-share-390.png" });
  await sharing.getByRole("button", { name: "Create share link" }).click();
  await sharing.getByLabel("Share link", { exact: true }).waitFor();
  assert.equal(await sharing.getByLabel("Share link", { exact: true }).inputValue(), prUrl);
  await sharing.getByRole("button", { name: "Share", exact: true }).click();
  assert.equal(await page.evaluate(() => window.sharedLift.url), prUrl);
  await sharing.getByRole("button", { name: "Copy link" }).click();
  await sharing.getByText("Link copied.").waitFor();
  assert.equal(await page.evaluate(() => window.copiedLift), prUrl);
  await page.setViewportSize({ width: 1280, height: 900 });
  await fits(sharing);
  await sharing.evaluate(dialog => { dialog.scrollTop = 0; });
  await page.screenshot({ path: "/tmp/dacho-lift-share-desktop.png" });
  await sharing.getByRole("button", { name: "Revoke link" }).click();
  await sharing.getByRole("button", { name: "Revoke", exact: true }).click();
  await sharing.getByText("Share link revoked.").waitFor();
  assert.equal(await sharing.getByLabel("Share link", { exact: true }).count(), 0);
  await sharing.getByRole("button", { name: "Back to recording" }).click();
  await viewer.getByRole("button", { name: "Close" }).click();

  await page.getByLabel("Filter by exercise").selectOption("");
  await page.getByLabel("Capture date from").fill("");
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(base + "/training#media");
  await page.getByRole("button", { name: "View squat.webm" }).waitFor();
  await fits(page.locator(".fitness-gallery"));
  await page.screenshot({ path: "/tmp/dacho-fitness-training-desktop.png" });
  await page.getByRole("button", { name: "Compare", exact: true }).click();
  await page.getByRole("checkbox", { name: "Compare squat.webm" }).check();
  await page.getByRole("checkbox", { name: "Compare before-import.webm" }).check();
  await page.getByRole("button", { name: "Compare recordings" }).click();
  const videoComparison = page.getByRole("dialog", { name: "Compare recordings" });
  assert.equal(await videoComparison.locator("video").count(), 2);
  await fits(videoComparison);
  await page.screenshot({ path: "/tmp/dacho-fitness-training-comparison.png" });
  await videoComparison.getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: "Add recording" }).click();
  await recordingEditor.getByRole("button", { name: "Library", exact: true }).click();
  await previewLoaded(recordingEditor.getByRole("button", { name: "Library video.webm" }));
  await recordingEditor.getByRole("button", { name: "Recording without poster.webm" }).locator(".library-thumbnail svg").waitFor();
  await fits(recordingEditor);
  await page.screenshot({ path: "/tmp/dacho-fitness-library-picker-desktop.png" });
  assert.deepEqual(errors, []);
} finally { finishUpload(); await browser.close(); }
