import assert from "node:assert/strict";
import test from "node:test";
import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
process.env.BETTER_AUTH_SECRET ??= randomBytes(32).toString("hex");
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

test("studio permissions are separate, explicit and administrator-only",async()=>{
  const {scopeEnabled}=await import(build+"/src/domains/integrations/oauth.js");
  const {connectionPermissions,defaultNotionScopes}=await import(build+"/src/domains/notion/permissions.js");
  const {noModules}=await import(build+"/src/domains/identity/modules.js");
  const grants={...noModules,nutrition:true};
  assert.equal(scopeEnabled(grants,"widgets:studio",false,false),false);
  assert.equal(scopeEnabled(grants,"widgets:publish",true,false),false);
  assert.equal(scopeEnabled(grants,"widgets:studio",false,true),true);
  assert.ok(!defaultNotionScopes.includes("widgets:studio"));
  assert.ok(!defaultNotionScopes.includes("widgets:publish"));
  const connection={command_source_id:"source",command_permission_source_id:"source",command_scopes:["widgets:studio"],command_permission_revision:"revision"};
  assert.deepEqual(connectionPermissions(connection,grants,false,true).effective,["widgets:studio"]);
  assert.deepEqual(connectionPermissions(connection,grants,false,false).effective,[]);
});

test("widget identifiers cannot address arbitrary paths or shadow bundled entries",async()=>{
  const {widgetName,createWidgetInput}=await import(build+"/src/domains/widgets/studio.js");
  assert.ok(widgetName.safeParse("nutrition").success);
  assert.ok(widgetName.safeParse("custom-next-workout").success);
  for(const widget of ["../nutrition","custom-/file","custom-","custom-a--b","custom-A","nutrition.js"]) assert.equal(widgetName.safeParse(widget).success,false);
  assert.equal(createWidgetInput.safeParse({widget:"nutrition",name:"Duplicate"}).success,false);
});
