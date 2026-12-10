import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
process.env.BETTER_AUTH_SECRET ??= randomBytes(32).toString("hex");
const { validWebhookSignature, webhookInboxHint } = await import("../dist/src/domains/notion/webhooks.js");

test("Notion signature uses exact bytes and rejects malformed signatures", () => {
  const body = Buffer.from('{ "type": "page.created" }');
  const secret = "synthetic-webhook-verification-token";
  const sig = "sha256=" + createHmac("sha256", secret).update(body).digest("hex");
  assert.equal(validWebhookSignature(body, sig, secret), true);
  assert.equal(validWebhookSignature(Buffer.from(JSON.stringify(JSON.parse(body))), sig, secret), false);
  assert.equal(validWebhookSignature(body, sig, "different-token"), false);
  for (const bad of [undefined, [], "sha256=aa", "sha256=" + "g".repeat(64)])
    assert.equal(validWebhookSignature(body, bad, secret), false);
});

test("Notion wakeups recognize only supported inbox parent/entity types", () => {
  const source = randomUUID(), database = randomUUID(), page = randomUUID();
  const event = { type:"page.created", entity:{type:"page",id:page},data:{parent:{type:"data_source",id:source}} };
  assert.deepEqual(webhookInboxHint(event), {source,page});
  assert.deepEqual(webhookInboxHint({...event,type:"page.properties_updated",data:{parent:{type:"database",id:database}}}), {database,page});
  assert.deepEqual(webhookInboxHint({type:"data_source.content_updated",entity:{type:"data_source",id:source}}), {source});
  assert.equal(webhookInboxHint({...event,type:"page.content_updated"}), undefined);
  assert.equal(webhookInboxHint({...event,data:{parent:{type:"page",id:source}}}), undefined);
  assert.equal(webhookInboxHint({...event,entity:{type:"page",id:"bad"}}), undefined);
});
