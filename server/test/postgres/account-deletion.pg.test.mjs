import assert from "node:assert/strict";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { disposablePostgres } from "../../scripts/fixtures/disposable-postgres.mjs";
import { browser, host, password, seedAccount, signIn } from "./accounts.mjs";
import { oauth, rpc } from "./oauth.mjs";

let fixture, app, owner, target, other, secondary, avatarFileName, cleanupAccountFiles;
before(async () => {
  fixture = await disposablePostgres();
  app = await fixture.startApp();
  ({ avatarFileName, cleanupAccountFiles } = await import("../../dist/src/domains/identity/account-deletion.js"));
  const { pool, directory } = fixture;
  await mkdir(join(directory, "avatars"));
  owner = (await signIn(app, await seedAccount(pool, "owner", {}, "admin"))).headers;
  target = (await signIn(app, await seedAccount(pool, "target", { files: true, weight: true, places: true }))).headers;
  other = (await signIn(app, await seedAccount(pool, "other", { files: true, weight: true, places: true }))).headers;
  secondary = (await signIn(app, await seedAccount(pool, "secondary", {}, "admin"))).headers;
});
after(() => fixture?.close());

const send = (method, url, headers, payload) => app.inject({ method, url, headers, payload });
async function ok(method, url, headers, payload, status = 200) {
  const res = await send(method, url, headers, payload);
  assert.equal(res.statusCode, status, res.body);
  return res.json();
}
const deleteSelf = (headers, submitted = password) => send("DELETE", "/account/delete", headers, { password: submitted });
const deleteUser = (id, headers, email = id + "@example.test", submitted = password) =>
  send("DELETE", "/admin/users/" + id, headers, { email, password: submitted });
const rows = async (sql, params) => (await fixture.pool.query(sql, params)).rows;

async function state(id, headers) {
  const key = await ok("POST", "/api-keys", headers, { name: "Synthetic key" }, 201);
  const grant = await oauth(app).connect(headers, "files:read");
  const upload = { name: "fixture.txt", type: "text/plain", size: 12, visibility: "private", expiry: "permanent" };
  const uploadKey = { host, "x-api-key": key.token };
  const { uploadId } = await ok("POST", "/uploads", uploadKey, upload, 201);
  const { device, configuration } = await ok("POST", "/places/devices", headers, { name: "Fixture", tracker: "TS" }, 201);
  const intake = () => send("POST", "/integrations/owntracks", { host, "x-forwarded-proto": "https",
    authorization: "Basic " + Buffer.from(configuration.username + ":" + configuration.password).toString("base64") },
    { _type: "location", tst: 1767438000, lat: 41, lon: 12 });
  assert.equal((await intake()).statusCode, 200);
  const files = [join(fixture.directory, "uploads", id + ".txt"), join(fixture.directory, "uploads", id + "-poster.jpg"),
    join(fixture.directory, "avatars", avatarFileName(id))];
  for (const file of files) await writeFile(file, id);
  const [{ temp_name: pending }] = await rows("SELECT temp_name FROM library.pending_uploads WHERE id=$1", [uploadId]);
  files.push(join(fixture.directory, "pending", pending));

  await fixture.pool.query(`
    INSERT INTO library.files (id,user_id,stored_name,original_name,mime,size,created_at,visibility,poster_name)
    VALUES ($1,$1,$2,'test.txt','text/plain',1,now(),'private',$3)
  `, [id, id + ".txt", id + "-poster.jpg"]);
  await ok("POST", "/bundles", headers, { name: "Fixture", fileIds: [id] }, 201);
  await ok("POST", "/links", headers, { target: "https://example.test/fixture", slug: "fixture-" + id }, 201);
  await fixture.pool.query("INSERT INTO integrations.connections (user_id,provider,next_run) VALUES ($1,'boostcamp',now()+interval '1 day')", [id]);
  await fixture.pool.query("INSERT INTO integrations.sync_runs (id,user_id,provider,started_at,trigger) VALUES ($1,$1,'boostcamp',now(),'manual')", [id]);
  await fixture.pool.query("INSERT INTO nutrition.foods (user_id,id,name,unit,kcal,protein,carbs,fat,source,revision) VALUES ($1,$1,'Fixture food','g',100,5,10,4,'Etikett','r')", [id]);
  await fixture.pool.query("INSERT INTO nutrition.meals (user_id,id,name,revision) VALUES ($1,$1,'Fixture meal','r')", [id]);
  await fixture.pool.query("INSERT INTO nutrition.meal_items (user_id,meal_id,position,food_id,unit,quantity,mode) VALUES ($1,$1,0,$1,'g',100,'fixed')", [id]);
  await fixture.pool.query("INSERT INTO nutrition.days (user_id,day) VALUES ($1,'2026-01-05')", [id]);
  await fixture.pool.query("INSERT INTO nutrition.entries (user_id,id,food_id,day,name,quantity,unit,kcal,quantity_status,source,revision,meal_id) VALUES ($1,$1,$1,'2026-01-05','Fixture food',100,'g',100,'Genau','Manuell','r',$1)", [id]);
  return { files, grant, upload, uploadId, uploadKey, intake, device };
}

test("R4 enforces actual passwords and ownership, deletes account data and revokes credentials, and leaves another tenant intact", async () => {
  const deleted = await state("target", target);
  const survivor = await state("other", other);
  const secondSession = (await signIn(app, "target@example.test")).headers;
  assert.equal((await deleteSelf(browser)).statusCode, 401);
  assert.equal((await deleteSelf(target, "unexpected password")).statusCode, 403);
  assert.equal((await deleteUser("target", other)).statusCode, 403);
  assert.equal((await deleteUser("target", owner, "different@example.test")).statusCode, 400);
  assert.equal((await deleteSelf(owner)).statusCode, 403);
  assert.equal((await deleteUser("owner", secondary)).statusCode, 403);
  assert.equal((await deleteUser("secondary", secondary)).statusCode, 400);
  assert.equal((await send("GET", "/files", target)).statusCode, 200);

  await fixture.pool.query("UPDATE integrations.connections SET lease_until=now()+interval '1 minute' WHERE user_id='target'");
  assert.equal((await deleteSelf(target)).statusCode, 409);
  await fixture.pool.query("UPDATE integrations.connections SET lease_until=NULL WHERE user_id='target'");
  const removed = await deleteSelf(target);
  assert.equal(removed.statusCode, 200, removed.body);
  assert.deepEqual(removed.json(), { deleted: true });
  assert.match(String(removed.headers["set-cookie"]), /Max-Age=0/);
  await cleanupAccountFiles();
  for (const file of deleted.files) await assert.rejects(readFile(file), { code: "ENOENT" });
  for (const file of survivor.files) await readFile(file);
  const ownership = [
    ['identity."user"', "id"], ["identity.user_modules", "user_id"], ["identity.session", '"userId"'],
    ["identity.account", '"userId"'], ["identity.apikey", '"referenceId"'], ["core.mcp_oauth_grants", "user_id"],
    ["places.events", "user_id"], ["places.devices", "user_id"], ["integrations.sync_runs", "user_id"],
    ["integrations.connections", "user_id"], ["library.files", "user_id"], ["library.collections", "user_id"],
    ["nutrition.foods", "user_id"], ["nutrition.entries", "user_id"], ["nutrition.meals", "user_id"], ["nutrition.meal_items", "user_id"],
    ["library.pending_uploads", "user_id"], ["library.short_links", "user_id"],
  ];
  for (const [table, column] of ownership) {
    assert.equal((await rows(`SELECT 1 FROM ${table} WHERE ${column}=$1`, ["target"])).length, 0, table);
    assert.ok((await rows(`SELECT 1 FROM ${table} WHERE ${column}=$1`, ["other"])).length > 0, table);
  }
  assert.deepEqual(await rows("SELECT * FROM core.account_disk_cleanup"), []);
  assert.equal((await send("GET", "/files", secondSession)).statusCode, 401);
  assert.equal((await send("POST", "/uploads", deleted.uploadKey, deleted.upload)).statusCode, 401);
  assert.equal((await rpc(app, deleted.grant.access_token, "tools/list")).statusCode, 401);
  assert.equal((await oauth(app).form("/oauth/token", {
    client_id: "dacho-chatgpt", resource: "https://app.dacho.me/mcp", grant_type: "refresh_token",
    refresh_token: deleted.grant.refresh_token,
  })).json().error, "invalid_grant");
  assert.equal((await deleted.intake()).statusCode, 401);
  assert.equal((await survivor.intake()).statusCode, 200);
  assert.equal((await rpc(app, survivor.grant.access_token, "tools/list")).statusCode, 200);
  assert.equal((await send("GET", "/files", other)).statusCode, 200);
});

test("R4 allows an authorized administrator to delete another account with matching confirmation", async () => {
  const response = await deleteUser("secondary", owner);
  assert.equal(response.statusCode, 200, response.body);
  assert.deepEqual(response.json(), { deleted: true });
  assert.equal((await send("GET", "/admin/users", secondary)).statusCode, 401);
  assert.equal((await send("GET", "/admin/users", owner)).statusCode, 200);
});
