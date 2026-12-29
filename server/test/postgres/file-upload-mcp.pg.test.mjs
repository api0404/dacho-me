import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { disposablePostgres } from "../../scripts/fixtures/disposable-postgres.mjs";
import { host, seedAccount, signIn } from "./accounts.mjs";
import { oauth, sdkClient } from "./oauth.mjs";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0WQAAAAASUVORK5CYII=", "base64");

test("Assistants upload private files in parts and copy images from Files to pages", async t => {
  const fixture = await disposablePostgres();
  t.after(() => fixture.close());
  const { pool } = fixture, app = await fixture.startApp();
  const browser = new Map();
  const connect = async (id, scope, modules = { files: true }) => {
    if (!browser.has(id)) browser.set(id, (await signIn(app, await seedAccount(pool, id, modules))).headers);
    const { access_token } = await oauth(app).connect(browser.get(id), scope);
    const client = await sdkClient(app, access_token);
    t.after(() => client.close());
    return client;
  };
  const call = (client, name, args) => client.callTool({ name, arguments: args });
  const ok = async (client, name, args) => {
    const response = await call(client, name, args);
    assert.ok(!response.isError, JSON.stringify(response));
    return response.structuredContent;
  };
  const fails = async (client, name, args, pattern) => {
    const response = await call(client, name, args);
    assert.equal(response.isError, true, JSON.stringify(response));
    assert.match(JSON.stringify(response.content), pattern);
  };
  const names = async client => (await client.listTools()).tools.map(tool => tool.name);
  const owner = await connect("upload-owner", "files:read files:write pages:read pages:write pages:publish");
  const other = await connect("upload-other", "files:read files:write pages:write");
  const reader = await connect("upload-owner", "files:read pages:read");
  assert.ok(!(await names(reader)).some(name => ["upload_file", "add_page_image"].includes(name)), "existing connections gain nothing");
  assert.ok(!(await names(await connect("upload-pages", "pages:write", {}))).includes("add_page_image"));

  // A text file avoids the metadata tool, which not every machine has.
  const text = Buffer.from("0123456789".repeat(1000));
  const upload = { requestId: randomUUID(), name: "notes.txt", mimeType: "text/plain", size: text.length };
  const part = (from, to) => ({ ...upload, offset: from, content: text.subarray(from, to).toString("base64") });
  await fails(owner, "upload_file", part(4000, 8000), /offset 0/);
  await fails(owner, "upload_file", { ...part(0, 100), content: "not base64!" }, /base64/);
  await fails(owner, "upload_file", { ...part(0, 4000), size: 100 }, /exceeds/);
  assert.deepEqual(await ok(owner, "upload_file", part(0, 4000)), { complete: false, nextOffset: 4000 });
  assert.deepEqual(await ok(owner, "upload_file", part(0, 4000)), { complete: false, nextOffset: 4000 }, "a retry adds nothing");
  await fails(owner, "upload_file", part(8000, 10000), /offset 4000/);
  await fails(owner, "upload_file", { ...part(4000, 8000), size: text.length + 1 }, /another file/);
  assert.deepEqual(await ok(owner, "upload_file", part(4000, 8000)), { complete: false, nextOffset: 8000 });
  const done = await ok(owner, "upload_file", part(8000, 10000));
  assert.equal(done.complete, true);
  assert.equal(done.file.name, "notes.txt");
  assert.equal(done.file.visibility, "private");
  assert.equal(done.file.expiresAt, null);
  assert.deepEqual(await ok(owner, "upload_file", part(8000, 10000)), done, "a lost final response can be repeated");
  const { rows: [stored] } = await pool.query("SELECT stored_name FROM library.files WHERE id=$1", [done.file.id]);
  assert.deepEqual(await readFile(join(fixture.directory, "uploads", stored.stored_name)), text);
  assert.equal((await pool.query("SELECT 1 FROM library.pending_uploads")).rowCount, 0);
  assert.equal((await ok(other, "upload_file", { ...part(0, 4000) })).nextOffset, 4000, "request IDs belong to one account");
  assert.equal((await ok(other, "search_files", {})).total, 0);

  const largest = Buffer.alloc(45_000, "a");
  assert.equal((await ok(owner, "upload_file", { requestId: randomUUID(), name: "largest-part.txt", mimeType: "text/plain", size: largest.length, content: largest.toString("base64") })).complete, true, "a full part fits the request limit");

  const image = async (id, values = {}) => {
    const { writeFile } = await import("node:fs/promises");
    const file = { name: id + ".png", mime: "image/png", size: png.length, keep: false, bytes: png, ...values };
    await writeFile(join(fixture.directory, "uploads", id + ".png"), file.bytes);
    await pool.query(`INSERT INTO library.files(id,stored_name,original_name,mime,size,created_at,visibility,user_id,status,keep_location)
      VALUES($1,$2,$3,$4,$5,now(),'private','upload-owner','ready',$6)`, [id, id + ".png", file.name, file.mime, file.size, file.keep]);
  };
  await image("shot"); await image("located", { keep: true }); await image("large", { size: 3 * 1024 * 1024 }); await image("fake", { bytes: Buffer.from("text") });
  const { page } = await ok(owner, "create_public_page", { requestId: randomUUID(), page: { name: "Example", bio: "", links: [], featured: [] } });
  const add = (fileId, more = {}) => ({ requestId: randomUUID(), pageId: page.id, fileId, ...more });
  const request = add("shot");
  const { asset } = await ok(owner, "add_page_image", request);
  assert.deepEqual([asset.mime, asset.size], ["image/png", png.length]);
  assert.equal((await ok(owner, "add_page_image", request)).asset.id, asset.id);
  assert.equal((await ok(owner, "list_page_assets", { pageId: page.id })).items.length, 1);
  await fails(owner, "add_page_image", add("located"), /location/);
  await fails(owner, "add_page_image", add("large"), /2 MB/);
  await fails(owner, "add_page_image", add("fake"), /cannot be used/);
  await fails(owner, "add_page_image", add(done.file.id), /JPEG, PNG, or WebP/);
  await fails(other, "add_page_image", add("shot"), /not found/);
  await fails(owner, "add_page_image", add("shot", { cover: true }), /revision/);

  const { page: live } = await ok(owner, "publish_public_page", { requestId: randomUUID(), pageId: page.id, expectedRevision: page.revision, slug: "upload-page", confirm: true });
  assert.equal(live.pageImage, null);
  const { page: covered } = await ok(owner, "add_page_image", add("shot", { cover: true, expectedRevision: live.revision }));
  assert.match(covered.pageImage, /\/image\?v=/);
  assert.equal(covered.hasUnpublishedChanges, true);
  const visible = async () => (await app.inject({ method: "GET", url: "/profile?slug=upload-page", headers: { host: "dacho.me" } })).json();
  assert.ok(!(await visible()).renderedHtml?.includes("typed-hero-image"), "the live page keeps its image until publication");

  // The page owns a copy, so deleting the file changes nothing.
  await pool.query("DELETE FROM library.files WHERE id='shot'");
  const send = (url, headers) => app.inject({ method: "GET", url, headers });
  const mine = browser.get("upload-owner");
  assert.deepEqual((await send("/account/public-pages/" + page.id + "/image", mine)).rawPayload, png);

  await image("again");
  const list = (await send("/account/public-pages/library", mine)).json();
  assert.deepEqual(list.items.map(item => item.id).sort(), ["again", "fake"]);
  assert.equal((await send("/account/public-pages/library", { ...mine, "x-library-filename": "AGA" })).json().items.length, 1);
  assert.deepEqual((await send("/account/public-pages/library/again", mine)).rawPayload, png);
  assert.equal((await send("/account/public-pages/library/again", browser.get("upload-other"))).statusCode, 404);
  assert.equal((await send("/account/public-pages/library", browser.get("upload-pages"))).statusCode, 403);
  assert.equal((await send("/account/public-pages/library", { host })).statusCode, 401);
});
