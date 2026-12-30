import { availableParallelism } from "node:os";

export function workerCount(value, cpus = availableParallelism()) {
  if (value === undefined || value === "" || value === "auto") return Math.min(4, Math.max(2, cpus - 1));
  if (!/^[1-4]$/.test(value)) throw new Error("BROWSER_WORKERS must be auto or an integer from 1 to 4.");
  return Number(value);
}

export function browserJobs(scripts, allEngines = false) {
  const jobs = scripts.map(script => ({ script, name: script, env: {} }));
  if (!allEngines) return jobs;
  if (!scripts.includes("pwa-smoke.mjs")) throw new Error("All-engine validation requires pwa-smoke.mjs.");
  for (const [mode, standalone] of [["standalone", "true"], ["browser", "false"]]) {
    jobs.push({
      script: "pwa-smoke.mjs",
      name: "pwa-smoke.mjs (webkit " + mode + ")",
      env: { PWA_ENGINE: "webkit", PWA_STANDALONE: standalone },
    });
  }
  // The slowest script checks many pages at many widths. Its halves run side by side.
  const grid = jobs.findIndex(job => job.script === "grid-smoke.mjs");
  if (grid >= 0)
    jobs.splice(grid, 1, ...["layout", "phones"].map(part => ({
      script: "grid-smoke.mjs", name: "grid-smoke.mjs (" + part + ")", env: { GRID_PART: part },
    })));
  // Start the known long-running scripts early to reduce the tail of the queue.
  return jobs.sort((a, b) => expectedSeconds(b) - expectedSeconds(a));
}

// Rough times on a GitHub runner. They only decide the order and the shard.
const seconds = {
  "training-smoke.mjs": 28, "pwa-smoke.mjs": 20, "frontend-smoke.mjs": 16, "quick-food-browser.mjs": 15,
  "nutrition-smoke.mjs": 14, "fitness-media-browser.mjs": 11, "places-smoke.mjs": 10, "goals-browser.mjs": 10,
  "weight-smoke.mjs": 8, "journal-browser.mjs": 7, "public-site-browser.mjs": 7,
};
const expectedSeconds = job => job.env.PWA_ENGINE === "webkit" ? 35 :
  job.env.GRID_PART ? 27 : seconds[job.script] ?? 4;

/**
 * The jobs of one group. WebKit has its own, because installing it takes long;
 * "1/2" and "2/2" share the rest. Together the groups contain every job once.
 */
export function shardJobs(jobs, shard) {
  if (!shard) return jobs;
  const webkit = jobs.filter(job => job.env.PWA_ENGINE === "webkit");
  if (shard === "webkit") return webkit;
  const match = /^([1-9])\/([1-9])$/.exec(shard);
  const [index, count] = match ? [Number(match[1]) - 1, Number(match[2])] : [];
  if (!match || index >= count) throw new Error("--shard must be webkit or look like 1/2.");
  const shards = Array.from({ length: count }, () => ({ jobs: [], seconds: 0 }));
  for (const job of jobs.filter(job => !webkit.includes(job))) {
    const lightest = shards.reduce((least, item) => item.seconds < least.seconds ? item : least);
    lightest.jobs.push(job);
    lightest.seconds += expectedSeconds(job);
  }
  return shards[index].jobs;
}

export async function runJobs(jobs, limit, run) {
  const results = new Array(jobs.length);
  let next = 0;
  async function worker() {
    while (next < jobs.length) {
      const index = next++;
      try { results[index] = await run(jobs[index]); }
      catch (error) { results[index] = { ok: false, error }; }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, jobs.length) }, worker));
  return results;
}
