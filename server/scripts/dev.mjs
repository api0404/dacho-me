import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const cwd = fileURLToPath(new URL("../", import.meta.url));
const outDir = process.env.DACHO_BUILD_DIR || "dist";
execFileSync(process.execPath, ["scripts/build.mjs"], {
  cwd,
  stdio: "inherit",
});
if (process.argv.includes("--seed")) {
  const { seedDevAccount } = await import("./seed-dev.mjs");
  await seedDevAccount(outDir, process.argv.includes("--synced"));
}
const compiler = spawn(
  process.execPath,
  ["node_modules/typescript/bin/tsc", "--watch", "--preserveWatchOutput", "--outDir", outDir],
  { cwd, stdio: "inherit" },
);
const server = spawn(
  process.execPath,
  ["--watch", "--enable-source-maps", outDir + "/server.js"],
  { cwd, stdio: "inherit" },
);
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => {
    compiler.kill(signal);
    server.kill(signal);
  });
server.once("exit", () => compiler.kill());
compiler.once("exit", () => server.kill());
