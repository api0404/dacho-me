import { spawn } from "node:child_process";
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";
import { performance } from "node:perf_hooks";
import { preview } from "vite";
import { browserJobs, runJobs, shardJobs, workerCount } from "./browser-jobs.mjs";

const directory = new URL("./", import.meta.url);
const available = readdirSync(directory).filter(name => /-(?:smoke|browser)\.mjs$/.test(name));
const allEngines = process.argv.includes("--all-engines");
const shard = process.argv.find(arg => arg.startsWith("--shard="))?.slice("--shard=".length);
const selected = process.argv.slice(2).filter(arg => arg !== "--all-engines" && !arg.startsWith("--shard="));
const unknown = selected.filter(name => !available.includes(name));
if (unknown.length) throw new Error("Unknown browser tests: " + unknown.join(", "));
const scripts = selected.length ? [...new Set(selected)] : available;
const jobs = shardJobs(browserJobs(scripts, allEngines), shard);
const workers = workerCount(process.env.BROWSER_WORKERS ?? (process.env.CI ? "auto" : "1"));
const server = process.env.FRONTEND_TEST_URL ? undefined : await preview({
  preview: { host: "127.0.0.1", port: 0, proxy: {} },
});
const url = process.env.FRONTEND_TEST_URL || "http://127.0.0.1:" + server.httpServer.address().port;
const started = performance.now();

async function run(job) {
  const start = performance.now();
  console.log("Running " + job.name);
  const env = { ...process.env, FRONTEND_TEST_URL: url };
  if (allEngines) {
    // All-engine mode has explicit engine/mode choices, independent of the shell.
    delete env.PWA_ENGINE;
    delete env.PWA_STANDALONE;
    delete env.GRID_PART;
  }
  Object.assign(env, job.env);
  if (allEngines && job.script === "pwa-smoke.mjs" && env.PWA_SCREENSHOT) {
    env.PWA_SCREENSHOT += "-" + (env.PWA_ENGINE ?? "chromium") + "-" +
      (env.PWA_STANDALONE === "false" ? "browser" : "standalone");
  }
  const outcome = await new Promise(resolve => {
    const child = spawn(process.execPath, [fileURLToPath(new URL(job.script, directory))], {
      stdio: ["ignore", "pipe", "pipe"], env,
    });
    let error;
    for (const [stream, output] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
      createInterface({ input: stream }).on("line", line => output.write("[" + job.name + "] " + line + "\n"));
    }
    child.once("error", cause => { error = cause; });
    child.once("close", (code, signal) => resolve({ ok: code === 0 && !error, code, signal, error }));
  });
  const seconds = (performance.now() - start) / 1000;
  console.log((outcome.ok ? "PASS " : "FAIL ") + job.name + " (" + seconds.toFixed(1) + "s)" +
    (outcome.ok ? "" : " exit=" + outcome.code + " signal=" + outcome.signal + (outcome.error ? " " + outcome.error.message : "")));
  return { ...outcome, seconds };
}

let results;
try {
  console.log("Running " + jobs.length + " browser jobs with " + Math.min(workers, jobs.length) + " workers.");
  results = await runJobs(jobs, workers, run);
} finally {
  if (server) await server.close();
}
const failed = results.flatMap((result, index) => result.ok ? [] : [jobs[index].name + (result.error ? ": " + result.error.message : "")]);
console.log("Browser job wall time: " + ((performance.now() - started) / 1000).toFixed(1) + "s");
if (failed.length) {
  console.error("Browser tests failed: " + failed.join(", "));
  process.exitCode = 1;
} else {
  console.log("Passed all " + jobs.length + " Playwright jobs.");
}
