import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";

const run = promisify(execFile);
const root = await mkdtemp(path.join(os.tmpdir(), "atlas-morph-browser-"));
const workerRoot = path.resolve("../worker");
const python = process.env.MORPH_PYTHON || path.join(workerRoot, ".venv/bin/python");
const imagePath = path.join(root, "profile.png");
const { stdout } = await run(python, ["-c", `
import sys,json
sys.path.insert(0,sys.argv[1])
from tests.test_engine import POINTS
from PIL import Image,ImageDraw
im=Image.new('RGB',(350,585),'#e9e4dc'); d=ImageDraw.Draw(im)
outline=[(65,35),(175,40)]+[POINTS[k] for k in ['G','N','Prn','Cm','Sn','UL','Sto','LL','Sl','Pg','Me','CervicalPoint','NeckPoint']]+[(100,575),(65,390)]
d.polygon(outline,fill='#b5aaa0'); d.line(outline,fill='#675d56',width=2)
d.arc((144,183,190,260),50,320,fill='#675d56',width=2)
im.save(sys.argv[2]); print(json.dumps({k:dict(x=x,y=y) for k,(x,y) in POINTS.items()}))
`, workerRoot, imagePath], { env: { ...process.env, OPENBLAS_NUM_THREADS: "1" } });
const landmarks = JSON.parse(stdout);
const state = {
  schemaVersion: 2, measurementSpec: { schema: "dacho-faceiq-landmarking-spec", version: 1 },
  view: "profile", profileFacing: "right", image: { filename: "profile.png", width: 350, height: 585 },
  transform: { rotationDegrees: 0, flipX: false },
  calibration: { type: "known-distance", pointA: "N", pointB: "Me", referenceMm: Math.hypot(36,340)/4 },
  landmarks, profileReferencePlane: "analysis-horizontal", settings: { scoreExcellent: "#62cc91", scoreLow: "#e47786" },
};
let project = { id: "morph-test", slug: "morph-test", name: "Morph test", revision: 1,
  views: { profile: { filename: "profile.png", width: 350, height: 585, url: "/landmark-api/projects/morph-test/image/profile" } },
  project: { schemaVersion: 2, measurementSpec: state.measurementSpec, activeView: "profile", views: { profile: state } },
};
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const errors = [];
page.on("pageerror", error => errors.push(error.message));
let renders = 0;
await page.route("**/auth/get-session", route => route.fulfill({ json: { user: { id: "owner", name: "Owner" } } }));
await page.route("**/api/**", async route => {
  const pathname = new URL(route.request().url()).pathname.replace(/^\/api/, "");
  if (pathname === "/landmark-api/projects") return route.fulfill({ json: { projects: [project] } });
  if (pathname.endsWith("/image/profile")) return route.fulfill({ contentType: "image/png", body: await readFile(imagePath) });
  if (pathname.endsWith("/morph")) {
    renders++;
    const payload = route.request().postDataJSON();
    assert.equal(payload.revision, project.revision);
    const { stdout } = await run(python, ["-c", "import sys,json;sys.path.insert(0,sys.argv[1]);from engine import render;print(json.dumps(render(json.loads(sys.argv[2]))))", workerRoot, JSON.stringify({ ...payload, imagePath })], { maxBuffer: 12*1024*1024, env: { ...process.env, OPENBLAS_NUM_THREADS: "1" } });
    return route.fulfill({ json: JSON.parse(stdout) });
  }
  if (pathname === "/landmark-api/projects/morph-test") {
    if (route.request().method() === "PATCH") {
      const body = route.request().postDataJSON();
      assert.equal(body.revision, project.revision);
      project = { ...project, project: body.project, revision: project.revision+1 };
    }
    return route.fulfill({ json: { project } });
  }
  return route.fulfill({ status: 404, json: { error: "Unknown test route" } });
});
try {
  await page.goto(`${process.env.LANDMARKING_TEST_URL || "http://127.0.0.1:8098/landmarking/"}morph-test`);
  await page.locator("#open-morph").waitFor({ state: "visible" });
  await page.waitForFunction(() => !document.querySelector("#open-morph").disabled);
  const normalReadings = await page.locator("#measurements-list .measurement").evaluateAll(rows => Object.fromEntries(rows.map(row => [row.querySelector(".measurement-name").textContent, { color: getComputedStyle(row.querySelector("output")).color, score: row.querySelector(".measurement-score")?.textContent }])));
  await page.locator("#open-morph").click();
  assert.equal(await page.locator(".morph-workspace").isVisible(), true);
  assert.equal(await page.locator("#workspace").isVisible(), false);
  assert.equal(await page.locator(".site-header").isVisible(), true);
  assert.equal(await page.locator("dialog.morph-dialog").count(), 0);
  await page.waitForFunction(() => document.querySelector("[data-status]")?.textContent.includes("Preview ready"));
  assert.ok(await page.locator("[data-measurements] .morph-measurement").count() > 5);
  assert.ok(await page.locator("[data-measurements]").textContent().then(value => value.includes("pts")));
  const morphReadings = await page.locator(".morph-measurement").evaluateAll(cards => Object.fromEntries(cards.map(card => [card.querySelector("h3").textContent, { color: getComputedStyle(card.querySelector(".measurement output")).color, score: card.querySelector(".measurement-score")?.textContent }])));
  for (const [label, reading] of Object.entries(morphReadings)) assert.deepEqual(reading, normalReadings[label]);
  assert.ok(await page.locator(".morph-readings .score-low").count() > 0);
  const curveButton = page.locator(".morph-readings .measurement").filter({ has: page.locator(".measurement-score:not(.hidden)") }).first();
  await curveButton.click();
  assert.equal(await page.locator("#harmony-dialog").isVisible(), true);
  assert.match(await page.locator("#harmony-result").textContent(), /Original/);
  await page.locator("#close-harmony").click();
  await page.locator('input[type="number"][data-movement="genio_x"]').fill("2");
  await page.waitForFunction(() => document.querySelector("[data-status]")?.textContent.includes("Preview ready"));
  await page.locator("[data-filter]").selectOption("improved");
  assert.ok(await page.locator('.morph-measurement[data-change="improved"]').count() > 0);
  assert.equal(await page.locator('.morph-measurement:not([data-change="improved"])').count(), 0);
  await page.locator("[data-filter]").selectOption("available");
  await page.locator("[data-search]").fill("convexity");
  assert.ok(await page.locator(".morph-measurement").count() > 0);
  assert.ok((await page.locator(".morph-measurement h3").allTextContents()).every(text => /convexity/i.test(text)));
  await page.locator("[data-search]").fill("");
  const exported = page.waitForEvent("download");
  await page.locator("[data-json]").click();
  const download = await exported;
  const comparison = JSON.parse(await readFile(await download.path(), "utf8"));
  assert.equal(comparison.plan.genio_x, 2);
  assert.ok(comparison.after.landmarks.Pg.x > landmarks.Pg.x+7);
  assert.deepEqual(comparison.before.landmarks, landmarks);
  await page.locator("[data-plan-name]").fill("Chin +2");
  await page.locator("[data-save-plan]").click();
  await page.waitForFunction(() => document.querySelector("#save-state").textContent === "saved");
  assert.equal(project.project.views.profile.morph.plans[0].name, "Chin +2");
  assert.deepEqual(project.project.views.profile.landmarks, landmarks);

  await page.screenshot({ path: path.join(root, "desktop.png") });
  const pngDownload = page.waitForEvent("download");
  await page.locator("[data-png]").click();
  assert.equal((await pngDownload).suggestedFilename(), "atlas-morph-preview.png");
  await page.locator("[data-close]").click();
  await page.locator("#open-morph").click();
  await page.waitForFunction(() => document.querySelector("[data-status]")?.textContent.includes("Preview ready"));
  assert.equal(await page.locator('input[type="number"][data-movement="genio_x"]').inputValue(), "2");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: path.join(root, "mobile.png") });
  assert.ok(await page.locator(".morph-workspace").evaluate(node => node.scrollWidth <= node.clientWidth+1));
  await page.locator("[data-close]").click();
  assert.equal(await page.locator("#workspace").isVisible(), true);
  assert.equal(await page.locator("#open-morph").getAttribute("aria-pressed"), "false");
  assert.ok(renders >= 3);
  assert.deepEqual(errors, []);
  console.log(`Morph browser checks passed; screenshots: ${root}`);
} finally {
  await browser.close();
}
