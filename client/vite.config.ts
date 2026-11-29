import { copyFileSync, mkdirSync } from "node:fs";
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
    closeBundle() {
      const clientRoot = fileURLToPath(new URL(".", import.meta.url));
      const output = resolve(clientRoot, outputDirectory);
      mkdirSync(output, { recursive: true });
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
