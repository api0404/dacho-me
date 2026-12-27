import assert from "node:assert/strict";
import test from "node:test";
import { collectionExpiry, linkExpiry, markupFor } from "../src/features/library/presentation.ts";

const hour = 3600000, day = 24 * hour;

test("shared markup escapes file names", () => {
  const file = { name: `<b>"A" & 'B'</b>`, url: "https://f.example.test/1?a=1&b=2", mime: "text/plain" };
  assert.equal(
    markupFor([file], "html"),
    `<a href="https://f.example.test/1?a=1&amp;b=2">&lt;b&gt;&quot;A&quot; &amp; &#39;B&#39;&lt;/b&gt;</a>`,
  );
});

test("collections show the lifetime they were created with", () => {
  const choice = (duration) => collectionExpiry({ createdAt: 1000, expiresAt: duration && 1000 + duration });
  assert.deepEqual([null, hour, day, 2 * day, 7 * day, 30 * day].map(choice), ["permanent", "1h", "1d", "2d", "7d", "30d"]);
});

test("links show the time they have left", () => {
  const choice = (remaining) => linkExpiry({ expiresAt: 1000 + remaining }, 1000);
  assert.deepEqual([0, hour, day, 7 * day, 7 * day + 1].map(choice), ["expired", "1h", "1d", "7d", "30d"]);
  assert.equal(linkExpiry({ expiresAt: null }, 1000), "permanent");
});
