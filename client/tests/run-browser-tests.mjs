import { spawn } from "node:child_process";
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { preview } from "vite";

const directory = new URL("./", import.meta.url);
const scripts = readdirSync(directory).filter(name => /-(?:smoke|browser)\.mjs$|^notion-onboarding\.mjs$/.test(name));
const server = process.env.FRONTEND_TEST_URL ? undefined : await preview({
  preview: { host: "127.0.0.1", port: 0, proxy: {} },
});
const url = process.env.FRONTEND_TEST_URL || `http://127.0.0.1:${server.httpServer.address().port}`;
const failed = [];
try {
  for (const script of scripts) {
    console.log(`\nRunning ${script}`);
    // Leave the event loop free to serve the build while each Playwright process runs.
    const result = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [fileURLToPath(new URL(script, directory))], {
        stdio: "inherit",
        env: { ...process.env, FRONTEND_TEST_URL: url },
      });
      child.once("error", reject);
      child.once("exit", resolve);
    });
    if (result !== 0) failed.push(script);
  }
} finally {
  if (server) await server.close();
}
if (failed.length) {
  console.error(`Browser tests failed: ${failed.join(", ")}`);
  process.exitCode = 1;
} else {
  console.log(`Passed all ${scripts.length} Playwright scripts.`);
}
