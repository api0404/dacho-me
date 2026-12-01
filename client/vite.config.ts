import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";

const copyStablePublicAssets = () => {
  let outputDirectory = "dist";
  return {
    name: "dacho-stable-public-assets",
    configResolved(config: { build: { outDir: string } }) {
      outputDirectory = config.build.outDir;
    },
    // Only process assets after Rollup has successfully written the bundle.
    writeBundle() {
      const clientRoot = fileURLToPath(new URL(".", import.meta.url));
      const output = resolve(clientRoot, outputDirectory);
      mkdirSync(output, { recursive: true });
      const version = createHash("sha256");
      for (const file of ["index.html", "manifest.json", "offline.html", "sw.js"])
        version.update(readFileSync(resolve(output, file)));
      version.update(readFileSync(resolve(clientRoot, "favicon-sun.png")));
      const build = version.digest("hex").slice(0, 16);
      writeFileSync(resolve(output, "sw.js"), readFileSync(resolve(clientRoot, "public/sw.js"), "utf8").replace("__DACHO_BUILD__", build));
      copyFileSync(
        resolve(clientRoot, "favicon-sun.png"),
        resolve(output, "favicon-sun.png"),
      );
      copyFileSync(
        resolve(clientRoot, "sun.png"),
        resolve(output, "sun.png"),
      );
    },
  };
};

export default defineConfig({
  plugins: [vue(), copyStablePublicAssets()],
  define: {
    "import.meta.env.DACHO_WORKER_VERSION": JSON.stringify(createHash("sha256")
      .update(["sw.js", "offline.html", "assets/offline-v1.js", "manifest.json"].map(file =>
        readFileSync(fileURLToPath(new URL("./public/" + file, import.meta.url)), "utf8")).join("\n")).digest("hex").slice(0, 16)),
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: true,
    rollupOptions: {
      output: {
        onlyExplicitManualChunks: true,
        manualChunks(id) {
          if (/\/src\/shared\/(?:InlineNotice|PageHeader|PageTabs|SectionHeading)\.vue(?:\?|$)/.test(id))
            return "workspace-ui";
        },
      },
    },
  },
  server: {
    proxy: {
      "/api": "http://127.0.0.1:8787",
      "/auth": "http://127.0.0.1:8787",
      "/mcp": "http://127.0.0.1:8787",
      "/oauth": "http://127.0.0.1:8787",
      "/.well-known/oauth-": "http://127.0.0.1:8787",
    },
  },
});
