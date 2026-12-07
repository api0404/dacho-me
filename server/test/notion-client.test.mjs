import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { mockNotionClock } from "./notion-clock.mjs";

const build = process.env.DACHO_TEST_BUILD_DIR || "../dist";
const { Notion, NotionError } = await import(build + "/src/domains/integrations/notion/client.js");

test("Notion spaces requests across clients sharing a token but not across distinct tokens", async t => {
  const clock = await mockNotionClock(t);
  const started = clock.now();
  const calls = [];
  t.mock.method(globalThis, "fetch", async () => {
    calls.push(clock.now() - started);
    return Response.json({});
  });
  const token = randomUUID();
  await new Notion(token).source("first");
  await new Notion(token).source("second");
  await new Notion(randomUUID()).source("independent");
  await new Notion(token).source("third");
  assert.deepEqual(calls, [0, 355, 355, 710]);
  assert.deepEqual(clock.waits, [355, 355]);
});

test("Notion honors Retry-After and retries safe reads without replaying uncertain writes", async t => {
  const clock = await mockNotionClock(t);
  const started = clock.now();
  const calls = [];
  const statuses = [429, 200, 503, 200, 503];
  t.mock.method(globalThis, "fetch", async () => {
    calls.push(clock.now() - started);
    const status = statuses.shift();
    return Response.json({}, { status, headers: status === 429 ? { "retry-after": "2" } : {} });
  });
  const notion = new Notion(randomUUID());
  await notion.source("rate-limited");
  await notion.source("retry-read");
  await assert.rejects(() => notion.create("source", {}), error =>
    error instanceof NotionError && error.upstreamStatus === 503 && error.uncertain);
  assert.deepEqual(calls, [0, 2000, 2355, 2710, 3065]);
  assert.deepEqual(statuses, []);
});

test("Notion stops after four attempts and rejects long Retry-After delays", async t => {
  const clock = await mockNotionClock(t);
  let count = 0;
  let busy = false;
  t.mock.method(globalThis, "fetch", async () => {
    count++;
    return Response.json({}, busy ? { status: 429, headers: { "retry-after": "10" } } : { status: 503 });
  });
  await assert.rejects(() => new Notion(randomUUID()).source("unavailable"), error =>
    error instanceof NotionError && error.upstreamStatus === 503);
  assert.equal(count, 4);
  assert.ok(clock.waits.includes(700) && clock.waits.includes(1400));
  busy = true;
  const before = clock.now();
  await assert.rejects(() => new Notion(randomUUID()).source("busy"), error =>
    error instanceof NotionError && error.upstreamStatus === 429);
  assert.equal(count, 5);
  assert.equal(clock.now(), before);
});
