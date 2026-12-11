import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { disposablePostgres } from "../../scripts/fixtures/disposable-postgres.mjs";
import { seedAccount, signIn, host } from "./accounts.mjs";
import { oauth, sdkClient } from "./oauth.mjs";

test("Public Pages MCP: private drafts, receipts, owner boundaries and explicit publication", async t => {
  const fixture = await disposablePostgres();
  t.after(() => fixture.close());
  const app = await fixture.startApp();
  const connect = async (id, scope) => {
    const email = await seedAccount(fixture.pool, id);
    const { headers } = await signIn(app, email);
    const { access_token } = await oauth(app).connect(headers, scope);
    const client = await sdkClient(app, access_token);
    t.after(() => client.close());
    return client;
  };
  const owner = await connect("page-owner", "pages:read pages:write pages:publish");
  const other = await connect("page-neighbor", "pages:read pages:write");
  const call = (client, name, args) => client.callTool({ name, arguments: args });
  const result = async (client, name, args) => {
    const response = await call(client, name, args);
    assert.ok(!response.isError, JSON.stringify(response));
    return response.structuredContent;
  };
  const request = { requestId: randomUUID(), page: { name: "Example", bio: "", links: [], featured: [] } };
  const { page: draft } = await result(owner, "create_public_page", request);
  assert.equal(draft.published, false);
  assert.equal(draft.url, null);
  assert.equal(draft.indexable, false);
  assert.deepEqual((await result(owner, "create_public_page", request)).page, draft);
  assert.equal((await result(owner, "list_public_pages", {})).total, 1);
  assert.equal((await call(other, "get_public_page", { pageId: draft.id })).isError, true);
  assert.ok(!(await other.listTools()).tools.some(tool => tool.name === "publish_public_page"));
  const { page: edited } = await result(owner, "update_public_page", {
    requestId: randomUUID(), pageId: draft.id, expectedRevision: draft.revision, changes: { bio: "Updated" },
  });
  assert.equal(edited.published, false);
  const publish = { requestId: randomUUID(), pageId: draft.id, expectedRevision: edited.revision, slug: "fixture-page", confirm: true };
  const { page: live } = await result(owner, "publish_public_page", publish);
  assert.equal(live.url, "https://dacho.me/fixture-page");
  assert.equal((await call(owner, "update_public_page", { requestId: randomUUID(), pageId: draft.id, expectedRevision: live.revision, changes: { bio: "Unapproved" } })).isError, true);
  assert.equal((await call(owner, "update_public_page", { requestId: randomUUID(), pageId: draft.id, expectedRevision: edited.revision, changes: { bio: "Stale" }, confirmLive: true })).isError, true);
  const { page: hidden } = await result(owner, "unpublish_public_page", { requestId: randomUUID(), pageId: draft.id, expectedRevision: live.revision, confirm: true });
  assert.equal(hidden.url, null);
  assert.equal(hidden.bio, "Updated");
  const row = await fixture.pool.query("SELECT slug FROM identity.public_pages WHERE id=$1", [draft.id]);
  assert.equal(row.rows[0].slug, null);
});
