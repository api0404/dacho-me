import assert from "node:assert/strict";
import test from "node:test";
const build = process.env.DACHO_TEST_BUILD_DIR || "../dist";
const { normalizeProfileSlug } = await import(`${build}/src/domains/identity/profile-slugs.js`);
test("Home, Goals and More are application routes and cannot be claimed as public profiles", () => {
  assert.equal(normalizeProfileSlug("home"), null);
  assert.equal(normalizeProfileSlug("goals"), null);
  assert.equal(normalizeProfileSlug("MORE"), null);
  assert.equal(normalizeProfileSlug("a-real-profile"), "a-real-profile");
});
