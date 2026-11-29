import assert from "node:assert/strict";
import test from "node:test";
import { isHeic, jpegNameFor } from "../dist/src/domains/media/heic.js";

test("HEIC signature validation accepts HEIC and HEIF compatible brands", () => {
  for (const brand of ["heic", "heix", "mif1", "msf1"]) {
    const bytes = Buffer.concat([
      Buffer.from([0, 0, 0, 24]),
      Buffer.from("ftyp"),
      Buffer.from(brand),
      Buffer.alloc(12),
    ]);
    assert.equal(isHeic(bytes), true);
  }
  assert.equal(isHeic(Buffer.from("not an image")), false);
});

test("converted filenames are safe JPEG names", () => {
  assert.equal(jpegNameFor("Camera Photo.HEIC"), "Camera Photo.jpg");
  assert.equal(jpegNameFor("portrait.heif"), "portrait.jpg");
  assert.equal(jpegNameFor("../"), "photo.jpg");
});
