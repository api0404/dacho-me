import { execFileSync, spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { setTimeout } from "node:timers/promises";
import { parseEnv } from "node:util";
import { demoEmail, demoPassword, devDatabase, startDevPostgres, syncedDatabase } from "../server/scripts/dev-database.mjs";

const root = new URL("../", import.meta.url);
const cwd = fileURLToPath(root);
const browser = new URL("http://localhost:5173");
const backend = new URL("http://127.0.0.1:8787");
const synced = process.argv.includes("--synced");
const windows = process.platform === "win32";
const children = [];
const stopped = new AbortController();
const adapterSettings = new Set([
  "DACHO_NOTION_OAUTH_CLIENT_ID",
  "DACHO_NOTION_OAUTH_CLIENT_SECRET",
  "DACHO_NOTION_OAUTH_REDIRECT_URI",
  "DACHO_NOTION_OAUTH_WEBHOOK_SETUP",
  "DACHO_NOTION_OAUTH_WEBHOOK_TOKEN",
  "DACHO_NOTION_WEBHOOK_SETUP",
  "DACHO_NOTION_WEBHOOK_TOKEN",
  "DACHO_NOTION_WEBHOOK_SOURCE_ID",
  "DACHO_NOTION_SENSITIVE_READ_SOURCE_ID",
  "DACHO_NOTION_JOURNAL_SOURCE_ID",
  "DACHO_NOTION_PUBLIC_PAGES_SOURCE_ID",
  "DACHO_NOTION_PUBLIC_PAGES_PUBLISH_SOURCE_ID",
  "GYMPOD_PUBLIC_FACILITY_GROUP",
]);

async function adapterEnvironment(directory) {
  const contents = await readFile(new URL("adapters.env", directory), "utf8")
    .catch(error => {
      if (error.code === "ENOENT") return "";
      throw error;
    });
  return {
    ...Object.fromEntries(Object.entries(parseEnv(contents)).filter(([key]) => adapterSettings.has(key))),
    DACHO_NOTION_ADAPTER_ENABLED: "true",
    DACHO_NOTION_COMMANDS_ENABLED: "true",
  };
}

function stop() {
  stopped.abort();
  for (const child of children) {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) continue;
    if (windows) spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    else {
      try {
        process.kill(-child.pid, "SIGTERM");
      } catch (error) {
        if (error.code !== "ESRCH") throw error;
      }
    }
  }
}

function start(label, directory, args, env) {
  const child = spawn(process.execPath, args, {
    cwd: fileURLToPath(new URL(directory, root)),
    env,
    stdio: "inherit",
    detached: !windows,
  });
  children.push(child);
  const failed = error => {
    if (stopped.signal.aborted) return;
    console.error(`${label}: ${error}`);
    process.exitCode = 1;
    stop();
  };
  child.once("error", failed);
  child.once("exit", (code, signal) => failed(`exited (${signal ?? code}).`));
}

async function waitForApi(url) {
  const deadline = Date.now() + 120_000;
  while (!stopped.signal.aborted && Date.now() < deadline) {
    try {
      const response = await fetch(url, {
        signal: AbortSignal.any([stopped.signal, AbortSignal.timeout(1_000)]),
      });
      if (response.ok && (await response.json()).ok === true) return;
    } catch {
      // The initial compile or Vite may still be starting.
    }
    await setTimeout(500, undefined, { signal: stopped.signal });
  }
  if (!stopped.signal.aborted) throw new Error(`${url} did not become ready. Check the startup logs.`);
}

async function main() {
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (major < 22 || (major === 22 && minor < 14)) throw new Error("Use Node.js 22.14 or newer.");
  try {
    await Promise.all([
      access(new URL("client/node_modules/vite/bin/vite.js", root)),
      access(new URL("server/node_modules/typescript/bin/tsc", root)),
    ]);
  } catch {
    throw new Error("Install dependencies with npm --prefix client ci and npm --prefix server ci.");
  }
  startDevPostgres();

  const data = new URL(synced ? "local-data/dev-sync/" : "local-data/dev/", root);
  await mkdir(data, { recursive: true });
  const secretFile = new URL("auth.key", data);
  await writeFile(secretFile, randomBytes(32).toString("hex"), { flag: "wx", mode: 0o600 })
    .catch(error => { if (error.code !== "EEXIST") throw error; });
  // Carry platform settings into the children without inheriting deployment config.
  const platform = /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|TMP|TEMP|TMPDIR)$/i;
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => platform.test(key))),
    NODE_ENV: "development",
    DACHO_LOCAL_ORIGIN: browser.origin,
    DACHO_BUILD_DIR: "dist-dev",
    PORT: backend.port,
    DACHO_DEV_API_ORIGIN: backend.origin,
    DATABASE_URL: synced ? syncedDatabase : devDatabase,
    BETTER_AUTH_SECRET: await readFile(secretFile, "utf8"),
    EMAIL_TRANSPORT: "test",
    UPLOAD_DIR: fileURLToPath(new URL("uploads", data)),
    DACHO_SPA_INDEX: fileURLToPath(new URL("client/index.html", root)),
  };
  const adapters = await adapterEnvironment(data);
  execFileSync(process.execPath, ["server/scripts/postgres-migrations.mjs"], { cwd, env, stdio: "inherit" });

  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, stop);
  start("API", "server/", ["scripts/dev.mjs", "--seed", ...(synced ? ["--synced"] : [])], { ...env, ...adapters });
  await waitForApi(new URL("/health", backend));
  if (stopped.signal.aborted) return;
  start("Vite", "client/", ["node_modules/vite/bin/vite.js", "--host", browser.hostname, "--port", browser.port, "--strictPort"], env);
  await waitForApi(new URL("/api/health", browser));
  if (!stopped.signal.aborted) {
    console.log(`\nLocal workspace: ${browser.origin}/home\nSign in: ${demoEmail} / ${demoPassword}\n`);
  }
}

try {
  await main();
} catch (error) {
  if (!stopped.signal.aborted) {
    console.error(error.message);
    process.exitCode = 1;
    stop();
  }
}
