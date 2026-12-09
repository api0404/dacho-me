import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { betterAuth } from "better-auth";
import { defaultKeyHasher } from "@better-auth/api-key";
import { getMigrations } from "better-auth/db/migration";
import pg from "pg";
import { DatabaseSync } from "node:sqlite";
import { migratePostgres } from "./postgres-migrations.mjs";
import { stageNotionSnapshot } from "./stage-postgres-notion.mjs";
import { importBodySnapshot } from "./import-postgres-body.mjs";
import { importSqliteSnapshot } from "./import-postgres-sqlite.mjs";

const connectionString = process.env.DACHO_TEST_POSTGRES_URL;
if (!connectionString) throw new Error("Set DACHO_TEST_POSTGRES_URL to a disposable PostgreSQL test database.");

process.env.BETTER_AUTH_SECRET = randomBytes(32).toString("hex");
process.env.EMAIL_TRANSPORT = "test";
const fixtureDir = await mkdtemp(path.join(tmpdir(), "dacho-postgres-fixture-"));
process.env.UPLOAD_DIR = path.join(fixtureDir, "uploads");
const { buildApp } = await import("../dist/src/app.js");

const { authOptions } = await import("../dist/src/domains/identity/auth-options.js");
const legacy = new DatabaseSync(":memory:");
await mkdir(process.env.UPLOAD_DIR, { recursive: true });
await mkdir(path.join(fixtureDir, "pending"), { recursive: true });
legacy.exec(await readFile(new URL("./fixtures/legacy-schema.sql", import.meta.url), "utf8"));
const { bodyRepository } = await import("../dist/src/domains/weight/repository.js");
const { closePostgres, createPostgresPool } = await import("../dist/src/shared/postgres.js");
const { hashPassword } = await import("../dist/src/shared/security.js");

const database = "auth_rehearsal_" + randomBytes(8).toString("hex");
const testUrl = new URL(connectionString);
testUrl.pathname = "/" + database;
const setup = new pg.Pool({ connectionString });
testUrl.searchParams.set("options", "-c search_path=identity");
const pool = createPostgresPool(testUrl.href);

const origin = new Headers({ origin: "https://app.dacho.me" });
const password = "example migration fixture";
const email = "owner@example.test";
const userId = "legacy-owner-id";

try {
  legacy.exec(`
    CREATE TABLE public_pages (
      id TEXT PRIMARY KEY,user_id TEXT,slug TEXT,name TEXT,bio TEXT DEFAULT '',instagram TEXT DEFAULT '',
      github TEXT DEFAULT '',website TEXT DEFAULT '',links TEXT DEFAULT '[]',featured TEXT DEFAULT '[]',
      seo_title TEXT DEFAULT '',seo_description TEXT DEFAULT '',introduction TEXT DEFAULT '',
      featured_title TEXT DEFAULT 'Selected projects',indexable INTEGER DEFAULT 1
    );
    CREATE TABLE public_page_images (page_id TEXT PRIMARY KEY,version TEXT,mime TEXT,bytes BLOB);
    CREATE TABLE public_page_migrations (name TEXT PRIMARY KEY);
    CREATE TABLE account_disk_cleanup (directory TEXT,name TEXT,PRIMARY KEY(directory,name));
    CREATE TABLE mcp_write_receipts (user_id TEXT,operation TEXT,request_id TEXT,fingerprint TEXT,result TEXT);
    CREATE TABLE boostcamp_connections (
      user_id TEXT PRIMARY KEY,boostcamp_secret TEXT,cutoff TEXT,interval_minutes INTEGER,next_run INTEGER,
      last_attempt INTEGER,last_success INTEGER,latest_workout_finished_at TEXT,last_error TEXT,summary TEXT
    );
    CREATE TABLE boostcamp_runs (id TEXT PRIMARY KEY,user_id TEXT,started_at INTEGER,finished_at INTEGER,result TEXT,error TEXT);
    CREATE TABLE activity_settings (user_id TEXT PRIMARY KEY, source TEXT, timezone TEXT);
    CREATE TABLE activity_keys (id TEXT PRIMARY KEY,user_id TEXT,hash TEXT,name TEXT,created_at INTEGER,last_used_at INTEGER,revoked_at INTEGER);
    CREATE TABLE activity_diagnostics (user_id TEXT PRIMARY KEY,attempted_at INTEGER,successful_at INTEGER,last_result TEXT);
    CREATE TABLE weight_settings (user_id TEXT PRIMARY KEY, source TEXT, target REAL NOT NULL DEFAULT 85);
    CREATE TABLE nutrition_target_history (user_id TEXT,source TEXT,effective_day TEXT,changed_at TEXT,targets TEXT);
    CREATE TABLE goal_definition_history (sequence INTEGER PRIMARY KEY,user_id TEXT,record_id TEXT,changed_at TEXT,definition TEXT);
    CREATE TABLE body_measurement_bookings (user_id TEXT, source TEXT, booking TEXT, fingerprint TEXT, page_id TEXT);
  `);
  legacy.exec(`
CREATE TABLE IF NOT EXISTS occupancy_connections (
    id TEXT PRIMARY KEY, credential_secret TEXT, session_secret TEXT, state TEXT NOT NULL DEFAULT 'disconnected',
    last_success INTEGER, retry_at INTEGER NOT NULL DEFAULT 0
  );
  INSERT OR IGNORE INTO occupancy_connections (id) VALUES ('mysports');
  CREATE TABLE IF NOT EXISTS occupancy_studios (
    id INTEGER PRIMARY KEY, connection_id TEXT NOT NULL REFERENCES occupancy_connections(id),
    tenant TEXT NOT NULL, external_id TEXT NOT NULL, name TEXT NOT NULL, time_zone TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 0, shared INTEGER NOT NULL DEFAULT 0,
    next_run INTEGER NOT NULL DEFAULT 0, last_attempt INTEGER, last_success INTEGER,
    last_result TEXT, forecast_due INTEGER NOT NULL DEFAULT 0, failures INTEGER NOT NULL DEFAULT 0,
    UNIQUE(connection_id, tenant, external_id)
  );
  CREATE TABLE IF NOT EXISTS occupancy_observations (
    studio_id INTEGER NOT NULL REFERENCES occupancy_studios(id) ON DELETE CASCADE,
    poll_slot INTEGER NOT NULL, sampled_at INTEGER NOT NULL,
    hour_start INTEGER NOT NULL, hour_end INTEGER NOT NULL,
    percentage REAL NOT NULL CHECK(percentage BETWEEN 0 AND 100),
    PRIMARY KEY(studio_id, poll_slot)
  );
  CREATE INDEX IF NOT EXISTS occupancy_observations_hour ON occupancy_observations(studio_id, hour_start);
  CREATE TABLE IF NOT EXISTS occupancy_provider_forecasts (
    studio_id INTEGER NOT NULL REFERENCES occupancy_studios(id) ON DELETE CASCADE,
    issued_hour INTEGER NOT NULL, issued_at INTEGER NOT NULL, target_start INTEGER NOT NULL,
    percentage REAL NOT NULL CHECK(percentage BETWEEN 0 AND 100),
    PRIMARY KEY(studio_id, issued_hour, target_start)
  );
  CREATE INDEX IF NOT EXISTS occupancy_provider_forecasts_target
    ON occupancy_provider_forecasts(studio_id, target_start, issued_at);
  CREATE TABLE IF NOT EXISTS occupancy_model_forecasts (
    studio_id INTEGER NOT NULL REFERENCES occupancy_studios(id) ON DELETE CASCADE,
    poll_slot INTEGER NOT NULL, issued_at INTEGER NOT NULL, target_start INTEGER NOT NULL,
    model_version TEXT NOT NULL,
    percentage REAL NOT NULL CHECK(percentage BETWEEN 0 AND 100),
    PRIMARY KEY(studio_id, poll_slot, target_start)
  );
  CREATE INDEX IF NOT EXISTS occupancy_model_forecasts_target
    ON occupancy_model_forecasts(studio_id, target_start, issued_at);
  CREATE TABLE IF NOT EXISTS occupancy_preferences (
    user_id TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
    studio_id INTEGER NOT NULL REFERENCES occupancy_studios(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS occupancy_bedtimes (
    user_id TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
    bedtime TEXT NOT NULL
  );
  `);
  const now = Date.now();
  legacy.prepare(
    "INSERT INTO user (id,name,email,emailVerified,createdAt,updatedAt,role) VALUES (?,?,?,?,?,?,?)",
  ).run(userId, "Fixture owner", email, 1, now, now, "admin");
  legacy.prepare(
    "INSERT INTO account (id,accountId,providerId,userId,password,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?)",
  ).run("legacy-credential-id", userId, "credential", userId, await hashPassword(password), now, now);
  legacy.prepare("INSERT INTO user_modules (user_id,files,atlas,boostcamp,nutrition,weight,places) VALUES (?,?,?,?,?,?,?)")
    .run(userId, 1, 0, 0, 1, 1, 0);
  legacy.prepare("INSERT INTO user_profiles (user_id,slug) VALUES (?,?)").run(userId, "fixture-owner");
  legacy.prepare("INSERT INTO mcp_oauth_grants (id,user_id,scope,created_at,expires_at,client_id) VALUES (?,?,?,?,?,?)")
    .run("grant", userId, "files:read", now, now + 60_000, "fixture-client");
  legacy.prepare("INSERT INTO mcp_oauth_tokens (hash,grant_id,kind,expires_at,used_at) VALUES (?,?,?,?,?)")
    .run("fixture-hash", "grant", "refresh", now + 60_000, now);

  legacy.prepare("INSERT INTO public_pages (id,user_id,slug,name) VALUES (?,?,?,?)")
    .run("first-page", userId, "", "First");
  legacy.prepare("INSERT INTO public_pages (id,user_id,slug,name) VALUES (?,?,?,?)")
    .run("second-page", userId, "second", "Second");
  legacy.prepare("INSERT INTO public_page_images (page_id,version,mime,bytes) VALUES (?,?,?,?)")
    .run("first-page", "1", "image/png", Buffer.from([1, 2, 3]));
  legacy.prepare("INSERT INTO files (id,user_id,stored_name,original_name,mime,size,created_at,visibility) VALUES (?,?,?,?,?,?,?,?)")
    .run("file", userId, "fixture.jpg", "photo.jpg", "image/jpeg", 12, now, "private");
  legacy.prepare("INSERT INTO bundles (id,user_id,name,created_at,visibility) VALUES (?,?,?,?,?)")
    .run("collection", userId, "Photos", now, "private");
  legacy.prepare("INSERT INTO bundle_files (bundle_id,file_id,position) VALUES (?,?,?)")
    .run("collection", "file", 3);
  legacy.prepare("INSERT INTO fitness_media (id,user_id,file_id,category,day,created_at,updated_at) VALUES (?,?,?,?,?,?,?)")
    .run("association", userId, "file", "photo", "2026-01-01", now, now);

  legacy.prepare("INSERT INTO places_devices (id,user_id,name,credential_hash,tracker,created_at) VALUES (?,?,?,?,?,?)")
    .run("device", userId, "Fixture", "test-hash", "FI", now);
  legacy.prepare("INSERT INTO places_events (id,user_id,device_id,fingerprint,kind,stamp,received) VALUES (?,?,?,?,?,?,?)")
    .run(10, userId, "device", "kept-event", "location", now, now);
  legacy.prepare("INSERT INTO places_events (id,user_id,device_id,fingerprint,kind,stamp,received) VALUES (?,?,?,?,?,?,?)")
    .run(100, userId, "device", "deleted-event", "location", now, now);
  legacy.prepare("DELETE FROM places_events WHERE id=100").run();
  legacy.prepare("INSERT INTO occupancy_studios (id,connection_id,tenant,external_id,name,time_zone,enabled,shared) VALUES (?,?,?,?,?,?,?,?)")
    .run(3, "mysports", "tenant", "studio", "Fixture studio", "Europe/Vienna",1,1);
  legacy.prepare("INSERT INTO occupancy_observations VALUES (?,?,?,?,?,?)")
    .run(3, now, now, now, now + 3_600_000, 32.5);

  const legacyKey = randomBytes(32).toString("base64url");
  legacy.prepare(`INSERT INTO apikey (id,name,referenceId,key,createdAt,updatedAt)
    VALUES (?,?,?,?,?,?)`).run("legacy-api-key", "Migration fixture", userId, await defaultKeyHasher(legacyKey), now, now);

  await setup.query(`CREATE DATABASE "${database}"`);
  const concurrent = await Promise.all([migratePostgres(pool), migratePostgres(pool)]);
  assert.deepEqual(concurrent.map(applied => applied.length).sort(), [0, 14]);
  assert.deepEqual(await migratePostgres(pool), []);

  const options = { ...authOptions, database: pool };
  const expected = await getMigrations(options);
  assert.deepEqual(expected.schemaProblems, []);
  assert.deepEqual(expected.toBeAdded, []);
  assert.deepEqual(expected.toBeCreated, []);
  assert.deepEqual(expected.toBeAddedIndexes, []);
  const firstImport = await importSqliteSnapshot(legacy, pool);
  assert.equal(firstImport.user.inserted, 1);
  assert.equal(firstImport.apikey.inserted, 1);
  assert.equal(firstImport.mcp_oauth_tokens.inserted, 1);
  assert.equal(firstImport.public_pages.inserted, 2);
  assert.equal(firstImport.bundle_files.inserted, 1);
  const { rows: pages } = await pool.query("SELECT id,sort_order FROM public_pages ORDER BY sort_order");
  assert.deepEqual(pages, [{ id: "first-page", sort_order: "1" }, { id: "second-page", sort_order: "2" }]);
  const { rows: [image] } = await pool.query("SELECT bytes FROM public_page_images WHERE page_id='first-page'");
  assert.deepEqual(image.bytes, Buffer.from([1, 2, 3]));
  const { rows: [member] } = await pool.query("SELECT user_id,position FROM library.collection_files WHERE collection_id='collection'");
  assert.deepEqual(member, { user_id: userId, position: 3 });
  const replay = await importSqliteSnapshot(legacy, pool);
  assert.equal(replay.user.matched, 1);
  assert.equal(replay.apikey.matched, 1);
  assert.equal(replay.user_modules.matched, 1);
  assert.equal(replay.user_profiles.matched, 1);
  assert.equal(replay.mcp_oauth_tokens.matched, 1);
  const { rows: [token] } = await pool.query("SELECT used_at FROM core.mcp_oauth_tokens WHERE hash=$1", ["fixture-hash"]);
  assert.equal(token.used_at.getTime(), now);
  legacy.prepare("UPDATE user_profiles SET slug='different-slug' WHERE user_id=?").run(userId);
  await assert.rejects(importSqliteSnapshot(legacy, pool), /row differs/);
  const { rows: [grants] } = await pool.query("SELECT nutrition, places FROM user_modules WHERE user_id=$1", [userId]);
  assert.deepEqual(grants, { nutrition: true, places: false });

  const { rows: [newPage] } = await pool.query(
    "INSERT INTO public_pages (id,user_id,slug,name) VALUES ($1,$2,$3,$4) RETURNING sort_order",
    ["third-page", userId, "third", "Third"],
  );
  assert.equal(newPage.sort_order, "3");

  const { rows: [event] } = await pool.query(
    "INSERT INTO places.events (user_id,device_id,fingerprint,kind,stamp,received) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id",
    [userId, "device", "new-event", "location", new Date(now), new Date(now)],
  );
  assert.equal(event.id, "101");
  const { rows: [observation] } = await pool.query("SELECT percentage FROM occupancy.observations WHERE studio_id=3");
  assert.equal(observation.percentage, 32.5);

  const auth = betterAuth(options);
  const signIn = await auth.api.signInEmail({ body: { email, password }, headers: origin, asResponse: true });
  assert.equal(signIn.status, 200);
  const cookie = signIn.headers.getSetCookie().map(value => value.split(";", 1)[0]).join("; ");
  assert.match(cookie, /dacho\.session_token=/);
  const session = await auth.api.getSession({ headers: new Headers({ cookie }) });
  assert.equal(session?.user.id, userId);
  assert.equal(session.user.role, "admin");

  const key = await auth.api.verifyApiKey({ body: { key: legacyKey } });
  assert.equal(key.valid, true);
  assert.equal(key.key.referenceId, userId);
  const importedAt = new Date(now).toISOString();
  const basePage = { object: "page", created_time: importedAt, last_edited_time: importedAt };
  const input = JSON.stringify({ startedAt: importedAt, finishedAt: importedAt, results: [
    { owner: userId, source: "fixture-weight", purposes: ["weight"], schema: { properties: {} },
      pages: [{ ...basePage, id: "legacy-weight", properties: {
        Datum: { date: { start: "2026-01-02" } }, "Gewicht (kg)": { number: 73.875 },
      } }] },
    { owner: userId, source: "fixture-body", purposes: ["body"], schema: { properties: {
      "Waist (cm)": { type: "number" }, "Chest (cm)": { type: "number" }, Date: { type: "date" },
    } }, pages: [{ ...basePage, id: "legacy-body", properties: {
      Date: { date: { start: "2026-01-02T10:00:00+01:00" } }, "Waist (cm)": { number: 0 }, "Chest (cm)": { number: null },
    } }] },
  ] });
  assert.equal((await stageNotionSnapshot(input, pool)).pages, 2);
  assert.equal((await stageNotionSnapshot(input, pool)).replay, true);
  assert.deepEqual(await importBodySnapshot(pool), { weight: 1, sessions: 1, invalid: 0, archived: 0, replay: false });
  assert.equal((await importBodySnapshot(pool)).replay, true);
  const repo = bodyRepository(pool);
  const [importedWeight] = await repo.readWeights(userId);
  assert.equal(importedWeight.stamp, "2026-01-02");
  assert.equal(importedWeight.kg, 73.875);
  const importedBody = await repo.readBody(userId);
  assert.deepEqual(importedBody.fields, ["Waist (cm)", "Chest (cm)"]);
  assert.deepEqual(importedBody.rows[0].values, [{ field: "Waist (cm)", value: 0 }]);
  assert.equal(importedBody.rows[0].measuredAt, "2026-01-02T09:00:00.000Z");
  assert.deepEqual(await repo.readWeights("other-account"), []);

  const booking = "42633bcb-f972-455d-8a13-c7c0202984ff";
  const values = { day: "2026-01-03", kg: 73.5, time: "07:15" };
  const [first, retry] = await Promise.all([repo.createWeight(userId, booking, values), repo.createWeight(userId, booking, values)]);
  assert.deepEqual(first, retry);
  await assert.rejects(repo.createWeight(userId, booking, { ...values, kg: 72 }), { status: 409 });
  await assert.rejects(repo.updateWeight("other-account", first.id, first.revision, values), { status: 404 });
  const corrected = await repo.updateWeight(userId, first.id, first.revision, { ...values, kg: 73.25 });
  await assert.rejects(repo.deleteWeight(userId, first.id, first.revision), { status: 409 });
  await repo.deleteWeight(userId, first.id, corrected.revision);
  assert.equal((await repo.readWeights(userId)).length, 1);

  const bodyInput = { day: "2026-01-03", values: { "Waist (cm)": 0 }, notes: "Fixture" };
  const saved = await repo.createBody(userId, booking, bodyInput);
  const edited = await repo.updateBody(userId, saved.id, saved.revision,
    { ...bodyInput, values: { "Waist (cm)": null, "Chest (cm)": 90 } });
  assert.deepEqual(edited.values, [{ field: "Chest (cm)", value: 90 }]);
  assert.equal(edited.notes, "Fixture");
  await repo.deleteBody(userId, edited.id, edited.revision);
  await repo.setTarget(userId, 82.25);
  assert.equal(await repo.target(userId), 82.25);
  process.env.DATABASE_URL = testUrl.href;
  const app = await buildApp();
  try {
    await legacy.prepare("INSERT INTO user_modules (user_id,files,atlas,boostcamp,nutrition,weight,places) VALUES (?,?,?,?,?,?,?) ON CONFLICT DO NOTHING")
      .run(userId, 1, 0, 0, 0, 1, 0);
    const signedIn = await app.inject({
      method: "POST", url: "/auth/sign-in/email", headers: { host: "app.dacho.me", origin: "https://app.dacho.me" },
      payload: { email, password },
    });
    assert.equal(signedIn.statusCode, 200);
    const cookieHeader = signedIn.cookies.map(({ name, value }) => name + "=" + value).join("; ");
    const headers = { host: "app.dacho.me", origin: "https://app.dacho.me", cookie: cookieHeader };
    const read = await app.inject({ method: "GET", url: "/weight/measurements", headers });
    assert.equal(read.statusCode, 200);
    assert.deepEqual(read.json().measurements.map(row => row.id), ["legacy-weight"]);
    const created = await app.inject({
      method: "POST", url: "/weight/measurements", headers,
      payload: { ...values, time: "", booking: "a0276889-633d-4779-aa13-7ac0b9a2c2c2" },
    });
    assert.equal(created.statusCode, 200);
    assert.equal(created.json().stamp, values.day);
    assert.equal((await app.inject({ method: "GET", url: "/weight/body/settings", headers })).statusCode, 404);
    assert.equal((await app.inject({ method: "PUT", url: "/weight/settings", headers, payload: {} })).statusCode, 404);
    const goals = await app.inject({ method: "POST", url: "/goals", headers,
      payload: { name: "Fixture target", type: "body_weight", target: 73, milestone: "", deadline: "2027-01-03",
        booking: "ca0a11b8-e325-4cd7-9348-5cc4eae59134" } });
    assert.equal(goals.statusCode, 200, goals.body);
    const overview = await app.inject({ method: "GET", url: "/goals/overview", headers });
    assert.equal(overview.statusCode, 200, overview.body);
    assert.equal(overview.json().goals[0].name, "Fixture target");
    const status = await app.inject({ method: "GET", url: "/admin/occupancy", headers });
    assert.equal(status.statusCode, 200, status.body);
    assert.equal(status.json().studios[0].name, "Fixture studio");
    const date = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Vienna", year:"numeric", month:"2-digit", day:"2-digit" }).format(new Date(now));
    const history = await app.inject({ method: "GET", url: "/training/occupancy/history?studioId=3&date=" + date, headers });
    assert.equal(history.statusCode, 200, history.body);
    const profile = await app.inject({ method: "GET", url: "/account/profile", headers });
    assert.equal(profile.statusCode, 200, profile.body);
    assert.equal(profile.json().name, "Fixture owner");
    const publicPage = await app.inject({ method: "GET", url: "/profile", headers: { host: "dacho.me" } });
    assert.equal(publicPage.statusCode, 200, publicPage.body);
    assert.equal(publicPage.json().name, "First");
    const createdLink = await app.inject({ method: "POST", url: "/links", headers, payload: {
      target: "https://example.com/fixture", slug: "postgres-fixture", name: "Fixture redirect",
    } });
    assert.equal(createdLink.statusCode, 201, createdLink.body);
    const redirectLink = await app.inject({ method: "GET", url: "/postgres-fixture", headers: { host: "s.dacho.me" } });
    assert.equal(redirectLink.statusCode, 302);
    assert.equal(redirectLink.headers.location, "https://example.com/fixture");
    const links = await app.inject({ method: "GET", url: "/links", headers });
    assert.equal(links.json().links.find(link => link.slug === "postgres-fixture").accessCount, 1);

    const key = await app.inject({ method: "POST", url: "/activity/keys", headers, payload: {} });
    assert.equal(key.statusCode, 201, key.body);
    const capture = new Date();
    const hour = new Date(Math.floor((capture.getTime() - 3_600_000) / 3_600_000) * 3_600_000);
    const activity = await app.inject({ method: "POST", url: "/activity/sync",
      headers: { host: "app.dacho.me", "x-api-key": key.json().token }, payload: {
        version: 1, source: "apple_health", device: "iphone", timezone: "Europe/Vienna",
        windowStart: hour.toISOString(), capturedAt: capture.toISOString(), samples: hour.toISOString() + "|0",
      } });
    assert.equal(activity.statusCode, 200, activity.body);
    const observation = await pool.query("SELECT steps FROM activity.hourly_observations WHERE user_id=$1 AND steps=0", [userId]);
    assert.ok(observation.rowCount);

    const { saveWorkouts } = await import("../dist/src/domains/training/ingest.js");
    const workout = {
      key: "fixture-anchor", source_id: "fixture-workout", completed: new Date(now).toISOString(),
      day: "Upper", title: "Fixture workout", program: "Fixture split", fully_mapped: true, duration_seconds: 600,
      sets: [{ exercise: "Fixture Dumbbell Press", exercise_id: "fixture-press", source_name: "Dumbbell Press",
        set_id: "fixture-set", number: 1, weight: 20.25, reps: 6, rir: 2, note: "", seconds: null, exercise_order: 1 },
        { exercise: "Fixture Dumbbell Press", exercise_id: "fixture-press", source_name: "Dumbbell Press",
          set_id: "fixture-set", number: 2, weight: 21, reps: 6, rir: 2, note: "", seconds: null, exercise_order: 1 }],
    };
    const workerConnection = await pool.connect();
    try {
      await workerConnection.query("BEGIN");
      assert.equal((await saveWorkouts(workerConnection, userId, [workout])).createdSets, 2);
      assert.equal((await saveWorkouts(workerConnection, userId, [workout])).unchangedSets, 2);
      await workerConnection.query("COMMIT");
    } catch (error) {
      await workerConnection.query("ROLLBACK");
      throw error;
    } finally { workerConnection.release(); }
    const training = await app.inject({ method: "GET", url: "/training/analytics", headers });
    assert.equal(training.statusCode, 200, training.body);
    assert.equal(training.json().sessions.find(session => session.id === "workout:fixture-workout").exercises[0].sets[0].load, 20.25);
    const placesConfig = await app.inject({ method: "GET", url: "/places/config", headers });
    assert.equal(placesConfig.statusCode, 200, placesConfig.body);
    const createdDevice = await app.inject({ method: "POST", url: "/places/devices", headers,
      payload: { name: "Fixture phone", tracker: "FX" } });
    assert.equal(createdDevice.statusCode, 201, createdDevice.body);
    const { intakePath } = await import("../dist/src/domains/places/model.js");
    const { configuration } = createdDevice.json();
    const deviceAuthorization = "Basic " + Buffer.from(configuration.username + ":" + configuration.password).toString("base64");
    const report = () => app.inject({ method: "POST", url: intakePath,
      headers: { host: "app.dacho.me", "x-forwarded-proto": "https", authorization: deviceAuthorization },
      payload: { _type: "location", tst: Math.floor(now / 1000), lat: 48.21, lon: 16.37, acc: 3, batt: 77 },
    });
    const recorded = await report();
    assert.equal(recorded.statusCode, 200, recorded.body);
    assert.equal((await report()).statusCode, 200);
    const path = "/places/measurements?device=" + configuration.username;
    const measurements = await app.inject({ method: "GET", url: path, headers });
    assert.equal(measurements.statusCode, 200, measurements.body);
    assert.equal(measurements.json().items.length, 1);
    const placesOverview = await app.inject({ method: "GET", url: "/places/overview?device=" + configuration.username, headers });
    assert.equal(placesOverview.statusCode, 200, placesOverview.body);
    assert.equal(placesOverview.json().today.sampleCount, 1);
    const deletion = await app.inject({ method: "DELETE", url: "/places/history", headers, payload: { all: true } });
    assert.equal(deletion.statusCode, 200, deletion.body);
    assert.ok(deletion.json().deleted >= 1);
    assert.equal((await report()).statusCode, 200);
    assert.equal((await app.inject({ method: "GET", url: path, headers })).json().items.length, 0);
    const dateOfIntake = date;
    const createdFood = await app.inject({ method: "POST", url: "/nutrition/foods", headers, payload: {
      name: "Fixture oats", brand: "", category: "", unit: "g", macros: { kcal: 400, protein: 10, carbs: 60, fat: 5 },
      source: "Etikett", notes: "", typical: null,
    } });
    assert.equal(createdFood.statusCode, 200, createdFood.body);
    const food = createdFood.json();
    const bookingId = "88eabb6f-b116-4c6f-9bea-bbbfa244e64d";
    const book = () => app.inject({ method: "POST", url: "/nutrition/entries", headers, payload: {
      day: dateOfIntake, foodId: food.id, bookingId, quantity: 75,
    } });
    const booked = await book();
    assert.equal(booked.statusCode, 200, booked.body);
    assert.deepEqual((await book()).json(), booked.json());
    const dailyNutrition = await app.inject({ method: "GET", url: "/nutrition/day?date=" + dateOfIntake, headers });
    assert.equal(dailyNutrition.json().totals.kcal, 300, dailyNutrition.body);
    const complete = await app.inject({ method: "PUT", url: "/nutrition/day/completion", headers, payload: {
      day: dateOfIntake, complete: false,
    } });
    assert.equal(complete.statusCode, 204, complete.body);
    assert.equal((await app.inject({ method: "GET", url: "/nutrition/day?date=" + dateOfIntake, headers })).json().completeness, "Unvollständig");
    assert.equal((await app.inject({ method: "GET", url: "/account/notion", headers })).statusCode, 404);

    const library = await app.inject({ method: "GET", url: "/files", headers });
    assert.equal(library.statusCode, 200, library.body);
    assert.equal(library.json().files[0].name, "photo.jpg");
    const refusedPublicFile = await app.inject({ method: "PATCH", url: "/files", headers,
      payload: { ids: ["file"], visibility: "public" } });
    assert.equal(refusedPublicFile.statusCode, 409, refusedPublicFile.body);
    const collection = await app.inject({ method: "POST", url: "/bundles", headers, payload: {
      name: "Fixture collection", fileIds: ["file"],
    } });
    assert.equal(collection.statusCode, 201, collection.body);
    assert.deepEqual(collection.json().bundle.files.map(file => file.id), ["file"]);
    const refusedPublicCollection = await app.inject({ method: "PATCH", url: "/bundles/" + collection.json().bundle.id, headers,
      payload: { visibility: "public", confirmExposure: true } });
    assert.equal(refusedPublicCollection.statusCode, 409, refusedPublicCollection.body);
    const upload = await app.inject({ method: "POST", url: "/uploads", headers, payload: {
      name: "fixture.txt", type: "text/plain", size: 12, visibility: "private", expiry: "permanent",
    } });
    assert.equal(upload.statusCode, 201, upload.body);
    const uploadId = upload.json().uploadId;
    const finishedUpload = await app.inject({ method: "PUT", url: "/uploads/" + uploadId,
      headers: { ...headers, "upload-offset": "0", "content-type": "application/octet-stream" },
      payload: Buffer.from("fixture text") });
    assert.equal(finishedUpload.statusCode, 201, finishedUpload.body);
    const receipt = await app.inject({ method: "GET", url: "/uploads/" + uploadId, headers });
    assert.deepEqual(receipt.json(), finishedUpload.json());
    const privateDelivery = await app.inject({ method: "GET", url: "/media/" + finishedUpload.json().file.mediaUrl.split("/").at(-1),
      headers: { host: "f.dacho.me" } });
    assert.equal(privateDelivery.statusCode, 403, privateDelivery.body);
    const verifier = "fixture-test-pkce-code-verifier-with-forty-three-characters";
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const clientId = "dacho-chatgpt";
    const redirect = "https://chatgpt.com/connector_platform_oauth_redirect";
    const resource = "https://app.dacho.me/mcp";
    const query = new URLSearchParams({ client_id: clientId, redirect_uri: redirect, resource,
      response_type: "code", code_challenge_method: "S256", code_challenge: challenge,
      scope: "body:read body:write nutrition:read nutrition:write files:read collections:read", state: "fixture" });
    const authorization = await app.inject({ method: "GET", url: "/oauth/authorize?" + query, headers });
    assert.equal(authorization.statusCode, 200, authorization.body);
    const consent = /name="consent" value="([^"]+)"/.exec(authorization.body)?.[1];
    assert.ok(consent);
    const form = (url, values, requestHeaders=headers) => app.inject({ method: "POST", url,
      headers: { ...requestHeaders, "content-type": "application/x-www-form-urlencoded" },
      payload: new URLSearchParams(values).toString() });
    const approved = await form("/oauth/authorize", { consent, decision: "allow" });
    assert.equal(approved.statusCode, 200, approved.body);
    const code = /[?&]code=([A-Za-z0-9_-]+)/.exec(approved.body)?.[1] ??
      /&amp;code=([A-Za-z0-9_-]+)/.exec(approved.body)?.[1];
    assert.ok(code);
    const exchange = await form("/oauth/token", { code, client_id: clientId, redirect_uri: redirect, resource,
      grant_type: "authorization_code", code_verifier: verifier }, { host: "app.dacho.me" });
    assert.equal(exchange.statusCode, 200, exchange.body);
    const { access_token: access, refresh_token: refresh } = exchange.json();
    const mcpHeaders = { host: "app.dacho.me", authorization: "Bearer " + access, accept: "application/json, text/event-stream" };
    const tools = await app.inject({ method: "POST", url: "/mcp", headers: mcpHeaders,
      payload: { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} } });
    assert.equal(tools.statusCode, 200, tools.body);
    assert.ok(tools.json().result.tools.some(tool => tool.name === "get_body"));
    const requestId = "68955df3-bf29-408e-9672-4cfef03269f3";
    const args = { items: [{ type: "weight", day: "2026-01-03", kg: 73.25, requestId }] };
    const call = () => app.inject({ method: "POST", url: "/mcp", headers: mcpHeaders,
      payload: { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "log_body_measurements", arguments: args } } });
    const savedViaMcp = await call();
    assert.equal(savedViaMcp.json().result.structuredContent.results[0].ok, true, savedViaMcp.body);
    assert.deepEqual((await call()).json().result.structuredContent.results, savedViaMcp.json().result.structuredContent.results);
    const callTool = (name, args) => app.inject({ method: "POST", url: "/mcp", headers: mcpHeaders,
      payload: { jsonrpc: "2.0", id: 8, method: "tools/call", params: { name, arguments: args } } });
    const foodWrite = { day: dateOfIntake, items: [{ requestId: "2bd59428-c792-42eb-87a3-e7f56fd5244e",
      foodId: food.id, quantity: { value: 10, unit: "g" } }] };
    const foodResult = await callTool("log_nutrition", foodWrite);
    assert.equal(foodResult.json().result.structuredContent.results[0].ok, true, foodResult.body);
    assert.deepEqual((await callTool("log_nutrition", foodWrite)).json().result.structuredContent.results,
      foodResult.json().result.structuredContent.results);
    const fileResult = await callTool("get_file", { file_id: "file" });
    assert.equal(fileResult.json().result.structuredContent.file.id, "file", fileResult.body);
    const accountExport = await app.inject({ method: "GET", url: "/account/export/account", headers });
    assert.equal(accountExport.statusCode, 200, accountExport.body);
    assert.ok(accountExport.json().data.files.some(file => file.id === "file"));
    const refreshInput = { client_id: clientId, resource, grant_type: "refresh_token", refresh_token: refresh };
    const refreshed = await form("/oauth/token", refreshInput, { host: "app.dacho.me" });
    assert.equal(refreshed.statusCode, 200, refreshed.body);
    assert.equal((await form("/oauth/token", refreshInput, { host: "app.dacho.me" })).statusCode, 400);
    assert.equal((await app.inject({ method: "GET", url: "/mcp", headers: mcpHeaders })).statusCode, 401);
  } finally {
    await app.close();
    await closePostgres();
  }
  const version = await pool.query("SHOW server_version");
  console.log(`PostgreSQL ${version.rows[0].server_version}: migrated password sign-in, session, role, API key, OAuth and MCP, public pages, uploads and Library sharing, Places intake and deletion, occupancy, and native tracker reads and writes passed.`);
} finally {
  legacy.close();
  await pool.end();
  try {
    await setup.query(`DROP DATABASE IF EXISTS "${database}"`);
  } finally {
    await setup.end();
    await rm(fixtureDir, { recursive: true, force: true });
  }
}
