import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
const build = process.env.DACHO_TEST_BUILD_DIR || "../dist";
const { registerShortcutDownload, shortcutDownloadPath, shortcutDownloadExpires } = await import(build + "/src/domains/activity/shortcut-download.js");
test("temporary signed Shortcut download has attachment/no-store headers and expires", async t => {
  const app = Fastify();
  t.after(() => app.close());
  await app.register(registerShortcutDownload);
  t.mock.method(Date, "now", () => shortcutDownloadExpires - 1);
  const response = await app.inject(shortcutDownloadPath);
  assert.equal(response.statusCode, 200);
  assert.equal(response.rawPayload.subarray(0, 4).toString(), "AEA1");
  assert.equal(response.headers["cache-control"], "no-store");
  assert.match(response.headers["content-disposition"], /attachment.*Sync Activity.shortcut/);
  t.mock.method(Date, "now", () => shortcutDownloadExpires);
  assert.equal((await app.inject(shortcutDownloadPath)).statusCode, 410);
});
