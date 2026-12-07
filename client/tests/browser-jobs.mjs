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
  // Start the known long-running scripts early to reduce the tail of the queue.
  const rank = job => job.env.PWA_ENGINE === "webkit" ? 0 :
    ({ "grid-smoke.mjs": 1, "frontend-smoke.mjs": 2, "pwa-smoke.mjs": 3,
       "nutrition-smoke.mjs": 4, "fitness-media-browser.mjs": 5 }[job.script] ?? 6);
  return jobs.sort((a, b) => rank(a) - rank(b));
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
