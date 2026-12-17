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

test("shared stylesheet composes self-contained stable and starter scripts",async()=>{
  const {widgetStylesheet,composeWidgetSource,bundledWidget}=await import(build+"/src/domains/widgets/studio.js");
  const ui=await widgetStylesheet();
  assert.equal(ui.digest,createHash("sha256").update(ui.source).digest("hex"));
  const body=ui.marker+"\nWidgetUI.state('Test','Example');";
  const composed=await composeWidgetSource(body);
  assert.ok(composed.startsWith(ui.source));
  assert.equal(await composeWidgetSource(composed),composed);
  assert.equal(await composeWidgetSource("Script.complete();"),"Script.complete();");
  for(const name of ["nutrition","custom-example"]) {
    const script=await bundledWidget(name);
    assert.ok(script.startsWith(ui.source));
    assert.equal(validateWidgetSource(script).valid,true);
  }
});
test("shared progress prefers native Scriptable API and clamps percentages",async()=>{
  const {widgetStylesheet}=await import(build+"/src/domains/widgets/studio.js");
  const {source}=await widgetStylesheet();
  class Color {static dynamic(a,b){return [a,b];}}
  class Size {constructor(width,height){Object.assign(this,{width,height});}}
  const ui=vm.runInNewContext(source+"\nWidgetUI",{Color,Size});
  const seen=[];
  const stack={addProgress:(value,options)=>{seen.push({value,options});return {};}};
  const indicator=ui.progress(stack,120,100,200,5);
  assert.equal(seen[0].value,100);
  assert.equal(seen[0].options.style,"linear");
  assert.equal(indicator.size.width,200);
  ui.progress(stack,null,100,200);
  assert.equal(seen[1].value,0);
});

test("all built-in widget downloads compose shared styles and valid scripts",async()=>{
  const {bundledWidget,validateWidgetSource}=await import(build+"/src/domains/widgets/studio.js");
  const {builtInWidgets}=await import(build+"/src/domains/widgets/catalog.js");
  assert.deepEqual(builtInWidgets,["nutrition","gym-occupancy","next-workout","body-weight"]);
  for(const id of builtInWidgets) {
    const source=await bundledWidget(id);
    assert.ok(source.includes("const WidgetUI ="));
    assert.ok(source.includes("Script.complete()"));
    assert.equal(validateWidgetSource(source).valid,true);
  }
});
