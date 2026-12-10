import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { disposablePostgres } from "../../scripts/fixtures/disposable-postgres.mjs";
import { seedAccount, signIn } from "./accounts.mjs";
import { oauth, rpc } from "./oauth.mjs";

let fixture, app, owner, token;
before(async () => {
  fixture = await disposablePostgres();
  const { pool } = fixture;
  app = await fixture.startApp();
  owner = (await signIn(app, await seedAccount(pool, "writer", { files: true, weight: true, nutrition: true }))).headers;
  ({ access_token: token } = await oauth(app).connect(owner,
    "links:write body:read body:write body:media-write files:read collections:write sharing:write nutrition:write goals:write"));
  await pool.query(`
    CREATE TABLE core.fixture_receipt_faults (request_id text PRIMARY KEY);
    CREATE FUNCTION core.fixture_reject_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF EXISTS (SELECT 1 FROM core.fixture_receipt_faults WHERE request_id=NEW.request_id) THEN
        RAISE EXCEPTION 'fixture failure before receipt finalization';
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER fixture_receipt_fault BEFORE UPDATE OF result ON core.write_receipts
      FOR EACH ROW EXECUTE FUNCTION core.fixture_reject_receipt();
  `);
});
after(() => fixture?.close());

async function call(name, args) {
  const response = await rpc(app, token, "tools/call", { name, arguments: args });
  assert.equal(response.statusCode, 200, response.body);
  const { result } = response.json();
  assert.ok(result, response.body);
  return result;
}
async function resultOf(name, args) {
  const result = await call(name, args);
  assert.ok(!result.isError && result.structuredContent, JSON.stringify(result));
  return result.structuredContent;
}
async function rows(sql, params) {
  return (await fixture.pool.query(sql, params)).rows;
}
const receipts = requestId => rows("SELECT operation,result FROM core.write_receipts WHERE request_id=$1 ORDER BY operation", [requestId]);

async function rejectFinalization(requestId, work) {
  await fixture.pool.query("INSERT INTO core.fixture_receipt_faults VALUES ($1)", [requestId]);
  try {
    await work();
    assert.deepEqual(await receipts(requestId), []);
  } finally {
    await fixture.pool.query("DELETE FROM core.fixture_receipt_faults WHERE request_id=$1", [requestId]);
  }
}

test("R3 commits one non-idempotent short link for concurrent and lost-response retries, and rolls it back on finalization failure", async () => {
  const requestId = randomUUID();
  const payload = { target: "https://example.test/receipt", requestId };
  const links = () => rows("SELECT id,target FROM library.short_links WHERE user_id='writer' ORDER BY id");
  await rejectFinalization(requestId, async () => {
    assert.equal((await call("create_short_link", payload)).isError, true);
    assert.deepEqual(await links(), []);
  });
  const create = () => resultOf("create_short_link", payload);
  const [first, second] = await Promise.all([create(), create()]);
  assert.deepEqual(second, first);
  // A client that lost the first response can retry with the same intent.
  assert.deepEqual(await create(), first);
  const conflict = await call("create_short_link", { ...payload, target: "https://example.test/changed" });
  assert.equal(conflict._meta["dacho.me/error"].status, 409);
  assert.deepEqual(await links(), [{ id: first.link.id, target: payload.target }]);
  assert.deepEqual(await receipts(requestId), [{ operation: "short-link-create", result: first }]);
});

test("R3 rolls back food and entry together and replays nutrition corrections and targets", async () => {
  const requestId = randomUUID();
  const profile = { name: "Synthetic bread", unit: "g", source: "label", macros: { kcal: 200, carbs: 35, protein: 10, fat: 2 } };
  const logging = { day: "2026-01-03", items: [{ requestId, newFood: profile, quantity: { value: 10, unit: "g" } }] };
  await rejectFinalization(requestId, async () => {
    const { results } = await resultOf("log_nutrition", logging);
    assert.equal(results[0].ok, false);
    assert.deepEqual(await rows("SELECT id FROM nutrition.foods WHERE user_id='writer'"), []);
    assert.deepEqual(await rows("SELECT id FROM nutrition.entries WHERE user_id='writer'"), []);
  });
  const saved = (await resultOf("log_nutrition", logging)).results[0];
  assert.equal(saved.ok, true, JSON.stringify(saved));
  assert.deepEqual((await resultOf("log_nutrition", logging)).results[0], saved);

  const food = { change: { action: "create", requestId: randomUUID(), profile: { ...profile, name: "Separate fixture food" } } };
  const createdFood = await resultOf("save_nutrition_food", food);
  assert.deepEqual(await resultOf("save_nutrition_food", food), createdFood);
  assert.equal((await rows("SELECT id FROM nutrition.foods WHERE user_id='writer'")).length, 2);

  const correction = { items: [{ action: "delete", requestId: randomUUID(), entryId: saved.entry.id, revision: saved.entry.revision }] };
  await rejectFinalization(correction.items[0].requestId, async () => {
    assert.equal((await resultOf("correct_nutrition_entries", correction)).results[0].ok, false);
    assert.equal((await rows("SELECT id FROM nutrition.entries WHERE id=$1", [saved.entry.id])).length, 1);
  });
  const removed = (await resultOf("correct_nutrition_entries", correction)).results;
  assert.equal(removed[0].deleted, true);
  assert.deepEqual((await resultOf("correct_nutrition_entries", correction)).results, removed);
  assert.deepEqual(await rows("SELECT id FROM nutrition.entries WHERE id=$1", [saved.entry.id]), []);

  const targets = { requestId: randomUUID(), kcal: 2200 };
  const changed = await resultOf("set_nutrition_targets", targets);
  assert.deepEqual(await resultOf("set_nutrition_targets", targets), changed);
  assert.equal((await rows("SELECT * FROM nutrition.target_history WHERE user_id='writer'")).length, 1);
});

test("R3 rolls back and replays Body bookings and corrections", async () => {
  const input = { items: [{ type: "weight", day: "2026-01-03", kg: 73, requestId: randomUUID() }] };
  await rejectFinalization(input.items[0].requestId, async () => {
    assert.equal((await resultOf("log_body_measurements", input)).results[0].ok, false);
    assert.deepEqual(await rows("SELECT id FROM body.weight_entries WHERE user_id='writer'"), []);
    assert.deepEqual(await rows("SELECT * FROM body.write_receipts WHERE user_id='writer'"), []);
  });
  const logged = (await resultOf("log_body_measurements", input)).results[0];
  assert.equal(logged.ok, true, JSON.stringify(logged));
  assert.deepEqual((await resultOf("log_body_measurements", input)).results[0], logged);
  const { id, revision } = logged.measurement;
  const correction = { items: [{ type: "weight", requestId: randomUUID(), id, revision, kg: 74 }] };
  const updated = (await resultOf("correct_body_measurements", correction)).results[0];
  assert.equal(updated.ok, true, JSON.stringify(updated));
  assert.deepEqual((await resultOf("correct_body_measurements", correction)).results[0], updated);
  assert.deepEqual(await rows("SELECT kg FROM body.weight_entries WHERE user_id='writer' AND id=$1", [id]), [{ kg: 74 }]);
});

test("R3 rolls back a whole milestone batch and replays successful assignments with their original results", async () => {
  const goal = { name: "Weight target", requestId: randomUUID(), type: "body_weight", target: 75, deadline: "2026-12-31" };
  const saved = (await resultOf("save_goal", { items: [goal] })).results[0];
  assert.equal(saved.ok, true, JSON.stringify(saved));
  assert.deepEqual((await resultOf("save_goal", { items: [goal] })).results[0], saved);
  const { id, revision } = saved.goal;
  const requestId = randomUUID();
  const input = { requestId, name: "Milestone", deadline: "2027-01-01",
    goals: [{ id, revision }, { id: randomUUID(), revision }],
    newGoals: [{ name: "Second target", requestId: randomUUID(), type: "body_weight", target: 72 }] };
  await rejectFinalization(requestId, async () => {
    assert.equal((await call("save_milestone", input)).isError, true);
    assert.deepEqual(await rows("SELECT id FROM goals.milestones WHERE user_id='writer'"), []);
    assert.deepEqual(await rows("SELECT id,revision FROM goals.goals WHERE user_id='writer'"), [{ id, revision }]);
    assert.deepEqual(await receipts(input.newGoals[0].requestId), []);
  });
  const batch = await resultOf("save_milestone", input);
  assert.deepEqual(batch.results.map(item => item.ok), [true, false]);
  assert.equal(batch.created[0].ok, true, JSON.stringify(batch.created));
  assert.deepEqual(await resultOf("save_milestone", input), batch);
  const changed = await call("save_milestone", { ...input, goals: [] });
  assert.equal(changed._meta["dacho.me/error"].status, 409);
  assert.equal((await rows("SELECT id FROM goals.goals WHERE user_id='writer'")).length, 2);
  assert.equal((await rows("SELECT id FROM goals.milestones WHERE user_id='writer'")).length, 1);

  const target = { type: "milestone", id: batch.milestone.id };
  const preview = await resultOf("remove_goal_or_milestone", { target });
  const remove = { target: { ...target, confirmation: preview.confirmation, requestId: randomUUID() } };
  await rejectFinalization(remove.target.requestId, async () => {
    assert.equal((await call("remove_goal_or_milestone", remove)).isError, true);
    assert.equal((await rows("SELECT id FROM goals.milestones WHERE id=$1", [target.id])).length, 1);
    assert.equal((await rows("SELECT id FROM goals.goals WHERE milestone_id=$1", [target.id])).length, 2);
  });
  const removed = await resultOf("remove_goal_or_milestone", remove);
  assert.deepEqual(await resultOf("remove_goal_or_milestone", remove), removed);
  assert.deepEqual(await rows("SELECT id FROM goals.goals WHERE milestone_id=$1", [target.id]), []);
  const standalone = { target: { type: "goal", id, revision: (await rows("SELECT revision FROM goals.goals WHERE id=$1", [id]))[0].revision,
    requestId: randomUUID() } };
  const deleted = await resultOf("remove_goal_or_milestone", standalone);
  assert.deepEqual(await resultOf("remove_goal_or_milestone", standalone), deleted);
  assert.deepEqual(await rows("SELECT id FROM goals.goals WHERE id=$1", [id]), []);
});

test("R3 shares the Fitness Media receipt across HTTP and MCP and rolls back Library collection and sharing writes", async () => {
  await fixture.pool.query(`
    INSERT INTO library.files (id,user_id,stored_name,original_name,mime,size,created_at,visibility,final_hash)
    VALUES ('photo','writer','photo.jpg','photo.jpg','image/jpeg',1,now(),'private','fixture-hash')
  `);
  const attachment = { category: "photo", day: "2026-01-03", fileId: "photo", requestId: randomUUID() };
  const attachHTTP = () => app.inject({ method: "POST", url: "/fitness-media/body", headers: owner, payload: attachment });
  await rejectFinalization(attachment.requestId, async () => {
    const failed = await attachHTTP();
    assert.equal(failed.statusCode, 500, failed.body);
    assert.deepEqual(await rows("SELECT id FROM library.fitness_media WHERE user_id='writer'"), []);
  });
  const attached = await attachHTTP();
  assert.equal(attached.statusCode, 201, attached.body);
  assert.deepEqual(await resultOf("attach_body_media", attachment), attached.json());
  assert.equal((await rows("SELECT id FROM library.fitness_media WHERE user_id='writer'")).length, 1);

  const collection = { name: "Fixture collection", requestId: randomUUID(), addFileIds: ["photo"] };
  await rejectFinalization(collection.requestId, async () => {
    assert.equal((await call("save_collection", collection)).isError, true);
    assert.deepEqual(await rows("SELECT id FROM library.collections WHERE user_id='writer'"), []);
  });
  const saved = await resultOf("save_collection", collection);
  assert.deepEqual(await resultOf("save_collection", collection), saved);
  const target = { type: "collection", id: saved.collection.id, visibility: "private", expiry: "1d" };
  const preview = await resultOf("update_sharing", { target });
  const sharing = { target, confirmation: preview.confirmation, requestId: randomUUID() };
  await rejectFinalization(sharing.requestId, async () => {
    assert.equal((await call("update_sharing", sharing)).isError, true);
    assert.deepEqual(await rows("SELECT expires_at FROM library.collections WHERE id=$1", [target.id]), [{ expires_at: null }]);
  });
  const applied = await resultOf("update_sharing", sharing);
  assert.deepEqual(await resultOf("update_sharing", sharing), applied);
  assert.ok((await rows("SELECT expires_at FROM library.collections WHERE id=$1", [target.id]))[0].expires_at);
});
