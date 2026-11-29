import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const cwd = fileURLToPath(new URL("../", import.meta.url));
execFileSync(process.execPath, ["scripts/build.mjs"], {
  cwd,
  stdio: "inherit",
});
const compiler = spawn(
  process.execPath,
  ["node_modules/typescript/bin/tsc", "--watch", "--preserveWatchOutput"],
  { cwd, stdio: "inherit" },
);
const server = spawn(
  process.execPath,
  ["--watch", "--enable-source-maps", "dist/server.js"],
  { cwd, stdio: "inherit" },
);
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => {
    compiler.kill(signal);
    server.kill(signal);
  });
server.once("exit", () => compiler.kill());
compiler.once("exit", () => server.kill());
