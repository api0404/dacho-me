import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "../node_modules/fastify/fastify.js";

const build = process.env.DACHO_TEST_BUILD_DIR || "../dist";
const { registerShortcutDownload } = await import(build + "/src/domains/activity/shortcut-download.js");

test("the prepared sleep Shortcuts are signed files without private data", async () => {
  const app = Fastify();
  await app.register(registerShortcutDownload);
  for (const event of ["closed", "opened", "alarm"]) {
    const response = await app.inject("/activity-shortcuts/sleep/" + event);
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers["content-type"], "application/x-apple-shortcut");
    assert.match(response.headers["content-disposition"], new RegExp('"Sleep ' + event + '\\.shortcut"'));
    assert.equal(response.rawPayload.subarray(0, 4).toString(), "AEA1");
    assert.ok(!/dacho/.test(response.rawPayload.toString("latin1")));
  }
  assert.equal((await app.inject("/activity-shortcuts/sleep/..%2FSync-Activity")).statusCode, 404);
  await app.close();
});
