import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
const build=process.env.DACHO_TEST_BUILD_DIR||"../dist";
const {validateWidgetSource}=await import(build+"/src/domains/widgets/studio.js");
test("syntax checks never execute device code",()=>{
  const script="await Promise.resolve(); throw Error('not executed');";
  assert.equal(validateWidgetSource(script).digest,createHash("sha256").update(script).digest("hex"));
  assert.throws(()=>validateWidgetSource("const = broken"),/syntax/i);
  assert.throws(()=>validateWidgetSource("a".repeat(32001)),/Invalid source/);
});
test("development loader SHA-256 matches UTF-8 server digest",async()=>{
  const source=await readFile(new URL("../templates/widgets/Development.js",import.meta.url),"utf8");
  const block=source.slice(source.indexOf("function sha256("),source.indexOf("async function fetchDevelopment("));
  const hash=vm.runInNewContext(block+"; sha256");
  for(const sample of ["","abc","Grüße — 🍎","x".repeat(32000)]) assert.equal(hash(sample),createHash("sha256").update(sample).digest("hex"));
  const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
  assert.doesNotThrow(()=>new AsyncFunction(source));
});
