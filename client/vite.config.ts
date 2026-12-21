import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";
import productionOrigins from "../server/config/origins.json";

type Png = { width: number; height: number; data: Buffer };
const { PNG } = createRequire(import.meta.url)("pngjs") as { PNG: {
  new (options: { width: number; height: number }): Png;
  sync: { read(input: Buffer): Png; write(image: Png): Buffer };
} };
function smallFavicon(source: Buffer) {
  const input = PNG.sync.read(source);
  const size = 128, factor = Math.max(input.width, input.height) / size;
  const width = Math.max(1, Math.round(input.width / factor)), height = Math.max(1, Math.round(input.height / factor));
  const output = new PNG({ width: size, height: size });
  const offsetX = Math.floor((size - width) / 2), offsetY = Math.floor((size - height) / 2);
  // Area-average premultiplied RGBA to retain antialiased edges.
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const x0 = Math.floor(x * input.width / width), x1 = Math.min(input.width, Math.max(x0 + 1, Math.floor((x + 1) * input.width / width)));
    const y0 = Math.floor(y * input.height / height), y1 = Math.min(input.height, Math.max(y0 + 1, Math.floor((y + 1) * input.height / height)));
    let red = 0, green = 0, blue = 0, alpha = 0;
    for (let sy = y0; sy < y1; sy++) for (let sx = x0; sx < x1; sx++) {
      const i = (sy * input.width + sx) * 4, a = input.data[i + 3]!;
      red += input.data[i]! * a; green += input.data[i + 1]! * a; blue += input.data[i + 2]! * a; alpha += a;
    }
    const o = ((y + offsetY) * size + x + offsetX) * 4;
    output.data[o] = alpha ? Math.round(red / alpha) : 0;
    output.data[o + 1] = alpha ? Math.round(green / alpha) : 0;
    output.data[o + 2] = alpha ? Math.round(blue / alpha) : 0;
    output.data[o + 3] = Math.round(alpha / ((x1 - x0) * (y1 - y0)));
  }
  return PNG.sync.write(output);
}

const copyStablePublicAssets = () => {
  let outputDirectory = "dist";
  return {
    name: "dacho-stable-public-assets",
    configResolved(config: { build: { outDir: string } }) {
      outputDirectory = config.build.outDir;
    },
    configureServer(server: import("vite").ViteDevServer) {
      let favicon: Buffer | undefined;
      server.middlewares.use("/favicon-sun.png", (_request, response) => {
        favicon ??= smallFavicon(readFileSync(fileURLToPath(new URL("./sun.png", import.meta.url))));
        response.setHeader("Content-Type", "image/png");
        response.end(favicon);
      });
    },
    // Only process assets after Rollup has successfully written the bundle.
    writeBundle() {
      const clientRoot = fileURLToPath(new URL(".", import.meta.url));
      const output = resolve(clientRoot, outputDirectory);
      mkdirSync(output, { recursive: true });
      const version = createHash("sha256");
      for (const file of ["index.html", "manifest.json", "offline.html", "sw.js"])
        version.update(readFileSync(resolve(output, file)));
      const favicon = smallFavicon(readFileSync(resolve(clientRoot, "sun.png")));
      version.update(favicon);
      const build = version.digest("hex").slice(0, 16);
      writeFileSync(resolve(output, "sw.js"), readFileSync(resolve(clientRoot, "public/sw.js"), "utf8").replace("__DACHO_BUILD__", build));
      writeFileSync(resolve(output, "favicon-sun.png"), favicon);
      copyFileSync(
        resolve(clientRoot, "sun.png"),
        resolve(output, "sun.png"),
      );
    },
  };
};

const backend = process.env.DACHO_DEV_API_ORIGIN ?? "http://127.0.0.1:8787";
const backendProxy = { target: backend, changeOrigin: false };

export default defineConfig(({ mode }) => ({
  plugins: [vue(), copyStablePublicAssets()],
  define: {
    "import.meta.env.DACHO_APP_ORIGIN": JSON.stringify(
      mode === "development" ? "" : process.env.DACHO_APP_ORIGIN ?? productionOrigins.app,
    ),
    "import.meta.env.DACHO_PUBLIC_ORIGIN": JSON.stringify(
      mode === "development" ? "" : process.env.DACHO_PUBLIC_ORIGIN ?? productionOrigins.public,
    ),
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
      "/api/": { ...backendProxy, rewrite: path => path.slice(4) },
      "/auth/": backendProxy,
      "^/mcp(?:\\?|$)": backendProxy,
      "/oauth/": backendProxy,
      "/.well-known/oauth-": backendProxy,
      "/raw/": { ...backendProxy, rewrite: path => path.replace(/^\/raw\//, "/media/") },
      "/collection/": { ...backendProxy, rewrite: path => path.replace(/^\/collection\//, "/bundle/") },
      "/view/": backendProxy,
      "/download/": backendProxy,
      "/thumb/": backendProxy,
      "^/s(?:/|\\?|$)": backendProxy,
    },
  },
}));
