import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const serverRoot = new URL("../", import.meta.url);
const outputName = process.env.DACHO_BUILD_DIR || "dist";
if (!/^(?:dist(?:-[A-Za-z0-9_-]+)?|\.?[A-Za-z0-9_-]+-dist)$/.test(outputName)) {
  throw new Error("DACHO_BUILD_DIR must name a generated build directory.");
}
const output = new URL(`${outputName}/`, serverRoot);
// Only the generated build directory is removed.
await rm(output, { recursive: true, force: true });
execFileSync(
  process.execPath,
  [
    fileURLToPath(new URL("node_modules/typescript/bin/tsc", serverRoot)),
    "-p",
    "tsconfig.json",
    "--outDir",
    outputName,
  ],
  { cwd: serverRoot, stdio: "inherit" },
);
await mkdir(new URL("templates/", output), { recursive: true });
await cp(new URL("templates/", serverRoot), new URL("templates/", output), {
  recursive: true,
});
await cp(new URL("migrations/", serverRoot), new URL("migrations/", output), { recursive: true });
await mkdir(new URL("scripts/", output), { recursive: true });
for (const script of ["postgres-migrations.mjs", "release-migrations.mjs", "import-bls.mjs", "prepare-bls.py"]) {
  await cp(new URL("scripts/" + script, serverRoot), new URL("scripts/" + script, output));
}
await writeFile(new URL("scripts/release-migration-protocol", output), "4\n");
const workerFiles = [
  "boostcamp_site.py", "renpho_site.py", "boostcamp-requirements.txt", "syncworkouts/__init__.py", "syncworkouts/boostcamp.py",
  "syncworkouts/models.py", "syncworkouts/normalize.py", "syncworkouts/plan.py",
  "syncworkouts/transport.py", "syncworkouts/program_audit.py", "syncworkouts/program_sync.py",
];
for (const file of workerFiles) {
  const target = new URL("worker/" + file, output);
  await mkdir(new URL("./", target), { recursive: true });
  await cp(new URL("../worker/" + file, serverRoot), target);
}


// Fast release checks package the build before the full suite installs packages.
// A runner without Poppler takes the full check first and packages it there.
if (process.env.GITHUB_ACTIONS === "true" && process.env.DACHO_SKIP_BUILD_POPPLER !== "true" &&
    ["pdfinfo", "pdftotext"].every(tool => spawnSync(tool, ["-v"], { stdio: "ignore" }).status === 0)) {
  execFileSync("bash", [
    fileURLToPath(new URL("../infra/release/package-poppler.sh", serverRoot)),
    fileURLToPath(new URL("poppler/", output)),
  ], { cwd: serverRoot, stdio: "inherit" });
}
