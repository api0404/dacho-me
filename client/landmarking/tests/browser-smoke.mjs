import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";

const base = process.env.LANDMARKING_TEST_URL || "http://127.0.0.1:8097/landmarking/";
const imagePath = process.env.LANDMARKING_TEST_IMAGE || "/home/niki/apps/dacho-me/client/sun.png";
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
let revision = 1;
let savedProject;
let replacementCalls = 0;

await page.route("**/api/**", async route => {
  const request = route.request(); const path = new URL(request.url()).pathname.replace(/^\/api/, "");
  if (path === "/landmark-api/projects" && request.method() === "GET") return route.fulfill({ json: { projects: [] } });
  if (path === "/landmark-api/projects" && request.method() === "POST") {
    savedProject = { id: "browser-test", slug: "browser-test-a1b2c3", name: "Browser test", revision, views: { front: { filename: "sun.png", width: 1024, height: 1024, url: "/landmark-api/projects/browser-test/api/front" } } };
    return route.fulfill({ json: { project: savedProject } });
  }
  if (path === "/landmark-api/projects/browser-test/views/profile" && request.method() === "POST") {
    revision += 1;
    const profile = { schemaVersion: 2, measurementSpec: { schema: "dacho-faceiq-landmarking-spec", version: 1 }, view: "profile", profileFacing: "right", image: { filename: "sun.png", width: 1024, height: 1024 }, transform: { rotationDegrees: 0, flipX: false }, calibration: { type: "none" }, frankfortEstimate: { method: "exocanthion-tragion", offsetDegrees: 17.6, source: "population-default", note: "" }, profileReferencePlane: "analysis-horizontal", landmarks: {}, settings: {} };
    savedProject = { ...savedProject, revision, activeView: "profile", views: { ...savedProject.views, profile: { filename: "sun.png", width: 1024, height: 1024, url: "/landmark-api/projects/browser-test/api/profile" } }, project: { schemaVersion: 2, measurementSpec: { schema: "dacho-faceiq-landmarking-spec", version: 1 }, activeView: "profile", views: { front: profile, profile } } };
    savedProject.project.views.front = { ...profile, view: "front" };
    return route.fulfill({ json: { project: savedProject } });
  }
  if (path === "/landmark-api/projects/browser-test/views/profile" && request.method() === "PUT") {
    replacementCalls += 1; revision += 1;
    const profile = { schemaVersion: 2, measurementSpec: { schema: "dacho-faceiq-landmarking-spec", version: 1 }, workflow: { stage: "mapping", completedAt: null, previewVisible: true }, view: "profile", profileFacing: "right", image: { filename: "sun.png", width: 1024, height: 1024 }, transform: { rotationDegrees: 0, flipX: false }, calibration: { type: "none" }, frankfortEstimate: { method: "exocanthion-tragion", offsetDegrees: 17.6, source: "population-default", note: "" }, profileReferencePlane: "analysis-horizontal", landmarks: {}, settings: {} };
    savedProject = { ...savedProject, revision, activeView: "profile", project: { ...savedProject.project, activeView: "profile", views: { ...savedProject.project.views, profile } } };
    return route.fulfill({ json: { project: savedProject } });
  }
  if (path === "/landmark-api/projects/browser-test" && request.method() === "PATCH") {
    revision += 1; savedProject.revision = revision; return route.fulfill({ json: { project: savedProject } });
  }
  return route.fulfill({ status: 404, json: { error: "Not found" } });
});
await page.route("**/auth/get-session", route => route.fulfill({ json: { user: { id: "browser-user" } } }));

page.on("dialog", dialog => dialog.accept("Browser test"));
await page.goto(base, { waitUntil: "networkidle" });
assert.equal(await page.locator("#project-browser").isVisible(), true);
assert.equal(await page.locator("#review-workflow").isVisible(), false);
assert.equal(await page.locator("#save-state").isVisible(), false);
assert.equal(await page.locator("#refresh-projects").count(), 0);
assert.deepEqual(await page.locator("#start-new-project").evaluate(element => {
  const style = getComputedStyle(element); return { color: style.color, background: style.backgroundColor };
}), { color: "rgb(15, 16, 17)", background: "rgb(236, 236, 237)" });
await page.locator("#start-new-project").click();
assert.equal(await page.locator("#new-project-dialog").isVisible(), true);
await page.locator("#new-project-file").setInputFiles(imagePath);
assert.equal(await page.locator("#create-new-project").isEnabled(), true);
await page.locator("#new-project-name").fill("Browser test");
await page.locator("#create-new-project").click();
await page.locator("#viewport canvas").waitFor({ state: "visible" });
await page.waitForFunction(() => document.querySelector("#save-state")?.textContent === "saved");
assert.equal(await page.locator("#header-project-name").textContent(), "Browser test");

const viewport = page.locator("#viewport"); const box = await viewport.boundingBox();
await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
assert.notEqual(await page.locator(".landmark-row.selected").getAttribute("data-id"), "Tr");
await page.locator("#auto-advance").uncheck();
await page.locator('.landmark-row[data-id="Tr"]').click();
await page.keyboard.press("ArrowRight");
await page.keyboard.press("Shift+ArrowDown");
assert.match(await page.locator("#coord-x").textContent(), /px/);
assert.match(await page.locator("#coord-nx").textContent(), /^0\./);
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
await page.mouse.wheel(0, -6000);
assert.ok(parseInt(await page.locator("#zoom-output").textContent(), 10) > 800);
await page.keyboard.press("Control+z");
await page.keyboard.press("Delete");
assert.equal(await page.locator("#coord-x").textContent(), "not placed");

await page.locator('.landmark-row[data-id="PuL"]').click();
await page.mouse.click(box.x + box.width * .42, box.y + box.height * .45);
await page.locator('.landmark-row[data-id="PuR"]').click();
await page.mouse.click(box.x + box.width * .58, box.y + box.height * .45);
const beforeDrag = await page.locator("#coord-x").textContent();
await page.mouse.move(box.x + box.width * .58, box.y + box.height * .45);
await page.mouse.down(); await page.mouse.move(box.x + box.width * .61, box.y + box.height * .45); await page.mouse.up();
assert.notEqual(await page.locator("#coord-x").textContent(), beforeDrag);
await page.locator('.landmark-row[data-id="ZyL"]').click();
await page.mouse.click(box.x + box.width * .34, box.y + box.height * .56);
await page.locator('.landmark-row[data-id="ZyR"]').click();
await page.mouse.click(box.x + box.width * .66, box.y + box.height * .56);
await page.locator("#calibration-mode").selectOption("ipd");
await page.locator("#reference-mm").fill("64");
assert.match(await page.locator("#calibration-result").textContent(), /px\/mm/);
assert.equal(await page.locator("#measurements-list").getByText("Eye Separation Ratio (ESR)").isVisible(), true);
const esrRow = page.locator(".measurement").filter({ hasText: "Eye Separation Ratio (ESR)" });
assert.match(await esrRow.locator(".harmony-range").textContent(), /^Ideal /);
assert.doesNotMatch(await esrRow.locator(".harmony-range").textContent(), /curve score|Reference/);
assert.match(await esrRow.locator(".measurement-score").textContent(), /^\d+\.\d\/10$/);
assert.ok(parseFloat(await esrRow.locator("output").evaluate(element => getComputedStyle(element).fontSize)) > parseFloat(await esrRow.locator(".measurement-name").evaluate(element => getComputedStyle(element).fontSize)));
assert.equal(await esrRow.evaluate(element => element.classList.contains("score-low")), true);
assert.deepEqual(await esrRow.evaluate(element => { const row=getComputedStyle(element),value=getComputedStyle(element.querySelector("output")),score=getComputedStyle(element.querySelector(".measurement-score"));return {rail:row.borderLeftColor,value:value.color,score:score.color,scoreBorder:score.borderLeftWidth};}), { rail: "rgb(202, 123, 123)", value: "rgb(202, 123, 123)", score: "rgb(202, 123, 123)", scoreBorder: "0px" });
assert.equal(await page.locator('.accent-fields input[type="color"]').count(), 9);
await page.locator(".accent-settings summary").click();
await page.locator("#score-low").evaluate(element => { element.value = "#b85cff"; element.dispatchEvent(new Event("input", { bubbles: true })); });
assert.equal(await esrRow.evaluate(element => getComputedStyle(element).borderLeftColor), "rgb(184, 92, 255)");
await page.locator("#reset-accents").click();
assert.equal(await esrRow.evaluate(element => getComputedStyle(element).borderLeftColor), "rgb(202, 123, 123)");
await page.locator("#review-workflow").click();
await page.screenshot({ path: "/tmp/landmarking-review.png" });
await esrRow.click();
assert.equal(await page.locator("#harmony-chart .harmony-x-label").count(), 5);
assert.deepEqual(await page.locator("#harmony-chart .harmony-score-label").allTextContents(), ["0", "5", "10"]);
assert.equal(await page.locator("#harmony-chart .harmony-area").count(), 1);
assert.match(await page.locator("#harmony-chart .harmony-current-label").textContent(), /^Current /);
assert.equal(await page.locator("#harmony-result").getByText("Weighted contribution", { exact: true }).count(), 1);
await page.screenshot({ path: "/tmp/landmarking-harmony-complete.png" });
await page.locator("#show-harmony-construction").click();
assert.equal(await esrRow.evaluate(element => element.classList.contains("active")), true);
assert.match(await esrRow.evaluate(element => getComputedStyle(element).boxShadow), /(?:242.*184.*75|0\.94902.*0\.721569.*0\.294118)/);
assert.equal(await esrRow.evaluate(element => getComputedStyle(element).borderLeftColor), "rgb(202, 123, 123)");
await page.locator("#review-workflow").click();

await viewport.focus(); await page.keyboard.down("Space");
await page.mouse.move(box.x + 400, box.y + 300); await page.mouse.down(); await page.mouse.move(box.x + 430, box.y + 325); await page.mouse.up();
await page.keyboard.up("Space");

await page.locator("#paired-view-file").setInputFiles(imagePath);
await page.waitForFunction(() => document.querySelector('[data-view="profile"]')?.classList.contains("active"));
await page.locator("#profile-facing").selectOption("left");
assert.equal(await page.locator("#profile-facing").inputValue(), "left");
await page.locator("#profile-facing").selectOption("right");
await page.locator("#fit-view").click();
await page.locator('.landmark-row[data-id="Ex"]').click();
await page.mouse.click(box.x + box.width * .60, box.y + box.height * .43);
await page.locator('.landmark-row[data-id="Trg"]').click();
await page.mouse.click(box.x + box.width * .40, box.y + box.height * .50);
assert.match(await page.locator("#frankfort-result").textContent(), /Estimated FH/);
await page.locator("#frankfort-offset").fill("18.2");
assert.equal(await page.locator("#frankfort-source").textContent(), "Custom");
await page.locator("#frankfort-note").fill("Browser validation source");
await page.locator("#profile-reference-plane").selectOption("estimated-fh");
assert.equal(await page.locator("#profile-reference-plane").inputValue(), "estimated-fh");
assert.equal(await page.locator("#measurement-count").textContent(), "0 / 35 available");
await page.locator("#review-workflow").click();
assert.equal(await page.locator("body").evaluate(element => element.classList.contains("measurement-review")), true);
const lockedReviewCoordinate = await page.locator("#coord-x").textContent();
await viewport.focus(); await page.keyboard.press("ArrowRight");
assert.equal(await page.locator("#coord-x").textContent(), lockedReviewCoordinate);
assert.match(await page.locator("#edit-lock-status").textContent(), /locked.*ratio review/i);
assert.equal(await page.locator("#harmony-reference").isVisible(), true);
await page.locator(".measurement").first().click();
assert.equal(await page.locator("#harmony-dialog").isVisible(), true);
assert.match(await page.locator("#harmony-profile-label").textContent(), /White\/Caucasian male/);
assert.ok((await page.locator("#harmony-chart .harmony-curve").getAttribute("d")).startsWith("M "));
assert.equal(await page.locator("#show-harmony-construction").isDisabled(), true);
await page.screenshot({ path: "/tmp/landmarking-harmony-dialog.png", fullPage: true });
await page.locator("#done-harmony").click();
await page.locator(".measurement").first().hover();
await page.locator("#toggle-review-preview").click();
assert.equal(await page.locator("body").evaluate(element => element.classList.contains("review-preview-hidden")), true);
await page.locator("#toggle-review-preview").click();
await page.locator("#review-workflow").click();
await page.locator("#show-points").uncheck();
const hiddenCoordinate = await page.locator("#coord-x").textContent();
await viewport.focus(); await page.keyboard.press("ArrowRight");
assert.equal(await page.locator("#coord-x").textContent(), hiddenCoordinate);
assert.match(await page.locator("#edit-lock-status").textContent(), /locked.*points hidden/i);
await page.locator("#show-points").check();

const jsonDownload = page.waitForEvent("download");
await page.locator("#export-json").click();
const jsonFile = await jsonDownload;
assert.match(jsonFile.suggestedFilename(), /\.json$/);
const exported = JSON.parse(await readFile(await jsonFile.path(), "utf8"));
assert.equal(exported.frankfortEstimate.method, "exocanthion-tragion");
assert.equal(exported.frankfortEstimate.offsetDeg, 18.2);
assert.equal(exported.frankfortEstimate.offsetSource, "custom");
assert.equal(exported.frankfortEstimate.note, "Browser validation source");
assert.equal(typeof exported.frankfortEstimate.exTrgAngleDeg, "number");
assert.equal(typeof exported.frankfortEstimate.estimatedFHAngleDeg, "number");
const pngDownload = page.waitForEvent("download");
await page.locator("#export-png").click();
assert.match((await pngDownload).suggestedFilename(), /\.png$/);

await page.setViewportSize({ width: 390, height: 844 });
await page.locator("#mobile-controls").click();
assert.equal(await page.locator("#left-panel").isVisible(), true);
await page.screenshot({ path: "/tmp/landmarking-mobile.png", fullPage: true });
await page.setViewportSize({ width: 1440, height: 900 });
await page.screenshot({ path: "/tmp/landmarking-desktop.png", fullPage: true });

const originalViewerStatus = await page.locator("#viewer-status").textContent();
const originalCoordinate = await page.locator("#coord-x").textContent();
await page.locator("#file-input").setInputFiles(imagePath);
await page.waitForTimeout(100);
assert.equal(await page.locator("#viewer-status").textContent(), originalViewerStatus);
assert.equal(await page.locator("#coord-x").textContent(), originalCoordinate);

await page.evaluate(async () => {
  const blob = await fetch("/sun.png").then(response => response.blob());
  const transfer = new DataTransfer(); transfer.items.add(new File([blob], "dropped.png", { type: "image/png" }));
  document.querySelector("#viewport").dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }));
});
await page.waitForTimeout(100);
assert.equal(await page.locator("#viewer-status").textContent(), originalViewerStatus);

await page.evaluate(async () => {
  const blob = await fetch("/sun.png").then(response => response.blob());
  const transfer = new DataTransfer(); transfer.items.add(new File([blob], "pasted.png", { type: "image/png" }));
  document.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: transfer }));
});
await page.waitForTimeout(100);
assert.equal(await page.locator("#viewer-status").textContent(), originalViewerStatus);

await page.locator("#replace-view").click();
assert.equal(await page.locator("#replace-view-dialog").isVisible(), true);
assert.match(await page.locator("#replace-view-warning").textContent(), /permanently replaces.*clears only its landmarks/i);
const replacementResponse = page.waitForResponse(response => response.request().method() === "PUT" && response.url().includes("/views/profile"));
await page.locator("#replace-view-file").setInputFiles(imagePath);
await replacementResponse;
await page.waitForFunction(() => document.querySelector("#save-state")?.textContent === "saved");
assert.equal(replacementCalls, 1);
assert.equal(await page.locator("#coord-x").textContent(), "not placed");

await browser.close();
console.log("browser smoke passed");
