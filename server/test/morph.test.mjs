import assert from "node:assert/strict";
import { mkdtemp, mkdir } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import test, { before, after } from "node:test";

const root = await mkdtemp(path.join(os.tmpdir(), "dacho-morph-test-"));
process.env.UPLOAD_DIR = path.join(root, "uploads");
process.env.BETTER_AUTH_SECRET = "morph-test-secret-at-least-thirty-two-characters";
process.env.EMAIL_TRANSPORT = "test";
process.env.NODE_ENV = "production";
process.env.MORPH_PYTHON ||= path.resolve("../worker/.venv/bin/python");
const buildRoot = process.env.DACHO_TEST_BUILD_DIR || "../dist";
const { buildApp } = await import(`${buildRoot}/src/app.js`);
const { db } = await import(`${buildRoot}/src/shared/database.js`);
const { hashPassword, now } = await import(`${buildRoot}/src/shared/security.js`);
const { renderMorph } = await import(`${buildRoot}/src/domains/landmarks/morph.js`);
const { MorphWorker } = await import(`${buildRoot}/src/domains/landmarks/morph-worker.js`);
let app, ownerCookie, otherCookie, blockedCookie;
const points = { G: [218, 88], N: [210, 145], Prn: [301, 233], Cm: [264, 262], Sn: [245, 287], UL: [267, 325], LL: [267, 358], Sl: [238, 406], Pg: [269, 454], Me: [246, 485], CervicalPoint: [176, 508], NeckPoint: [151, 538], Tr: [175, 40] };
const payload = {
  revision: 1, width: 350, height: 585, pxPerMm: 4, basis: [[1, 0], [0, 1]],
  landmarks: Object.fromEntries(Object.entries(points).map(([id, [x, y]]) => [id, { x, y }])),
  plan: { lf1_x: 0, lf1_y: 0, bsso_x: 0, genio_x: 0, genio_y: 0, mandibular_rotation_deg: 0 },
};
const request = (cookie, body = payload, headers = {}) => app.inject({ method: "POST", url: "/landmark-api/projects/morph-project/morph", headers: { host: "dacho.me", origin: "https://dacho.me", ...(cookie ? { cookie } : {}), ...headers }, payload: body });

before(async () => {
  app = await buildApp();
  for (const [id, atlas] of [["owner", 1], ["other", 1], ["blocked", 0]]) {
    db.prepare("INSERT INTO user (id,name,email,emailVerified,createdAt,updatedAt,role) VALUES (?,?,?,?,?,?,?)").run(id, id, `${id}@example.test`, 1, now(), now(), "user");
    db.prepare("INSERT INTO account (id,accountId,providerId,userId,password,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?)").run(id, id, "credential", id, await hashPassword("morph test password"), now(), now());
    db.prepare("INSERT INTO user_modules (user_id,files,atlas) VALUES (?,0,?)").run(id, atlas);
    const result = await app.inject({ method: "POST", url: "/auth/sign-in/email", headers: { host: "dacho.me", origin: "https://dacho.me" }, payload: { email: `${id}@example.test`, password: "morph test password" } });
    assert.equal(result.statusCode, 200, result.body);
    const cookie = result.cookies.find(item => item.name.includes("session_token"));
    assert.ok(cookie);
    if (id === "owner") ownerCookie = `${cookie.name}=${cookie.value}`;
    if (id === "other") otherCookie = `${cookie.name}=${cookie.value}`;
    if (id === "blocked") blockedCookie = `${cookie.name}=${cookie.value}`;
  }
  db.prepare("INSERT INTO landmark_projects (id,slug,name,image_name,image_original_name,image_mime,image_size,image_width,image_height,project_json,revision,created_at,updated_at,user_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run("morph-project", "morph-project", "Morph", "profile.png", "profile.png", "image/png", 1000, 350, 585, "{}", 1, now(), now(), "owner");
  db.prepare("INSERT INTO landmark_project_images (project_id,view,image_name,image_original_name,image_mime,image_size,image_width,image_height) VALUES (?,?,?,?,?,?,?,?)").run("morph-project", "profile", "profile.png", "profile.png", "image/png", 1000, 350, 585);
  await mkdir(path.join(root, "landmark-images"), { recursive: true });
  execFileSync(process.env.MORPH_PYTHON, ["-c", "from PIL import Image; import sys; Image.new('RGB',(350,585),'white').save(sys.argv[1])", path.join(root, "landmark-images/profile.png")]);
});
after(async () => { await app?.close(); db.close(); });

test("morph enforces browser session, module, origin and ownership", async () => {
  assert.equal((await request(null)).statusCode, 401);
  assert.equal((await request(blockedCookie)).statusCode, 403);
  assert.equal((await request(otherCookie)).statusCode, 404);
  assert.equal((await request(ownerCookie, payload, { origin: "https://example.test" })).statusCode, 403);
  assert.equal((await request(ownerCookie, payload, { "x-api-key": "not-a-browser" })).statusCode, 403);
});
test("morph rejects stale revisions, dimensions, unbounded movements and points", async () => {
  assert.equal((await request(ownerCookie, { ...payload, revision: 2 })).statusCode, 409);
  assert.equal((await request(ownerCookie, { ...payload, width: 400 })).statusCode, 409);
  assert.equal((await request(ownerCookie, { ...payload, plan: { ...payload.plan, genio_x: 200 } })).statusCode, 400);
  assert.equal((await request(ownerCookie, { ...payload, landmarks: { ...payload.landmarks, N: { x: 351, y: 145 } } })).statusCode, 422);
  assert.equal((await request(ownerCookie, { ...payload, pxPerMm: 0 })).statusCode, 400);
});
test("real persistent worker renders all Atlas landmarks without changing the project", async () => {
  const response = await request(ownerCookie);
  assert.equal(response.statusCode, 200, response.body);
  const result = response.json();
  assert.match(result.image, /^data:image\/png;base64,/);
  assert.deepEqual(result.landmarks, payload.landmarks);
  const moved = await request(ownerCookie, { ...payload, plan: { ...payload.plan, genio_x: 2 } });
  assert.equal(moved.statusCode, 200, moved.body);
  assert.ok(moved.json().landmarks.Pg.x > payload.landmarks.Pg.x+7);
  assert.equal(db.prepare("SELECT revision FROM landmark_projects WHERE id='morph-project'").get().revision, 1);
});
test("results are discarded if the photo/project changes during rendering", async () => {
  const mock = { render: async () => { db.prepare("UPDATE landmark_projects SET revision=2 WHERE id='morph-project'").run(); return {}; } };
  await assert.rejects(renderMorph(mock, "morph-project", "owner", payload), error => error.status === 409);
  db.prepare("UPDATE landmark_projects SET revision=1 WHERE id='morph-project'").run();
});
test("worker bounds concurrency and shutdown rejects pending work", async () => {
  const worker = new MorphWorker();
  const first = worker.render({ ...payload, imagePath: path.join(root, "landmark-images/profile.png") });
  await assert.rejects(worker.render({}), error => error.status === 429);
  worker.close();
  await assert.rejects(first, error => error.status === 503);
});
