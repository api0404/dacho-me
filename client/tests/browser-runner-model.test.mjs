import assert from "node:assert/strict";
import test from "node:test";
import { browserJobs, runJobs, shardJobs, workerCount } from "./browser-jobs.mjs";

test("browser worker count is bounded and can be overridden", () => {
  assert.equal(workerCount("auto", 2), 2);
  assert.equal(workerCount("auto", 4), 3);
  assert.equal(workerCount("auto", 32), 4);
  assert.equal(workerCount("1", 32), 1);
  assert.throws(() => workerCount("5"), /BROWSER_WORKERS/);
  assert.throws(() => workerCount("invalid"), /BROWSER_WORKERS/);
});

test("all-engine mode retains every Chromium script and both distinct WebKit jobs", () => {
  const scripts = ["grid-smoke.mjs", "pwa-smoke.mjs", "training-smoke.mjs"];
  const jobs = browserJobs(scripts, true);
  assert.deepEqual([...new Set(jobs.filter(job => !job.env.PWA_ENGINE).map(job => job.script))].sort(), [...scripts].sort());
  assert.deepEqual(jobs.filter(job => job.script === "grid-smoke.mjs").map(job => job.env.GRID_PART), ["layout", "phones"]);
  assert.deepEqual(jobs.filter(job => job.env.PWA_ENGINE === "webkit").map(job => job.env.PWA_STANDALONE).sort(), ["false", "true"]);
  assert.equal(new Set(jobs.map(job => job.name)).size, jobs.length);
  assert.equal(browserJobs(scripts, false).length, scripts.length);
  assert.throws(() => browserJobs(["grid-smoke.mjs"], true), /requires pwa/);
});

test("shards cover every job exactly once and share the long ones", () => {
  const scripts = ["grid-smoke.mjs", "pwa-smoke.mjs", ...Array.from({ length: 20 }, (_, index) => index + "-browser.mjs")];
  const jobs = browserJobs(scripts, true);
  const shards = ["webkit", "1/2", "2/2"].map(shard => shardJobs(jobs, shard));
  assert.deepEqual(shards.flat().map(job => job.name).sort(), jobs.map(job => job.name).sort());
  assert.deepEqual(shards.map(shard => shard.filter(job => job.env.PWA_ENGINE === "webkit").length), [2, 0, 0]);
  assert.deepEqual(shards.slice(1).map(shard => shard.filter(job => job.env.GRID_PART).length), [1, 1]);
  assert.deepEqual(shardJobs(jobs), jobs);
  for (const shard of ["0/2", "3/2", "1", "a/b"]) assert.throws(() => shardJobs(jobs, shard), /--shard/);
});

test("queue caps concurrency, preserves all outcomes and continues after errors", async () => {
  const jobs = Array.from({ length: 7 }, (_, id) => ({ id }));
  let active = 0, maximum = 0;
  const seen = [];
  const results = await runJobs(jobs, 3, async job => {
    seen.push(job.id);
    maximum = Math.max(maximum, ++active);
    await new Promise(resolve => setImmediate(resolve));
    active--;
    if (job.id === 1) throw new Error("synthetic failure");
    return { ok: job.id !== 4, id: job.id };
  });
  assert.equal(maximum, 3);
  assert.equal(active, 0);
  assert.deepEqual(seen.sort((a, b) => a - b), jobs.map(job => job.id));
  assert.deepEqual(results.map(result => result.ok), [true, false, true, true, false, true, true]);
  assert.match(results[1].error.message, /synthetic failure/);
  assert.equal(results[6].id, 6);
});
