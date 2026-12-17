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

test("all four starter scripts use the same gateway and stylesheet",async()=>{
  const {bundledWidget}=await import(build+"/src/domains/widgets/studio.js");
  for(const id of ["nutrition","gym-occupancy","next-workout","body-weight"]){
    const source=await bundledWidget(id);
    assert.ok(source.includes("/api/widgets/v1/data/"));
    assert.ok(source.includes("const WidgetUI ="));
    assert.equal(validateWidgetSource(source).valid,true);
  }
});

test("universal loader selects the parameter and uses one in-memory device credential",async()=>{
  const source=await readFile(new URL("../templates/widgets/Loader.js",import.meta.url),"utf8");
  const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
  assert.doesNotThrow(()=>new AsyncFunction(source));
  const key="dacho.widgets.device.v2",token="dw2_"+"a".repeat(64);
  const store=new Map([[key,token],["dacho.widgets.device.consent.v2","enabled"]]);
  const calls=[],seen=[];
  const script='seen.push(Keychain.get("dacho.widgets.body-weight.v1")); Script.complete();';
  class Request {
    constructor(url){this.url=url;}
    async loadString(){
      calls.push({url:this.url,authorization:this.headers.Authorization});
      this.response={statusCode:200};
      return JSON.stringify({channel:"stable",source:script,digest:createHash("sha256").update(script).digest("hex")});
    }
  }
  const context={Request,seen,config:{runsInWidget:true},args:{widgetParameter:"body-weight"},
    Keychain:{contains:name=>store.has(name),get:name=>store.get(name),set:(name,value)=>store.set(name,value),remove:name=>store.delete(name)},
    Script:{complete(){}}
  };
  await vm.runInNewContext("(async()=>{"+source+"})()",context);
  assert.deepEqual(calls,[{url:"https://app.dacho.me/api/widgets/v2/script/body-weight",authorization:"Bearer "+token}]);
  assert.deepEqual(seen,[token]);
  assert.deepEqual([...store.keys()],[key,"dacho.widgets.device.consent.v2"]);
});

test("universal loader reports a denied script grant without asking to pair again",async()=>{
  const source=await readFile(new URL("../templates/widgets/Loader.js",import.meta.url),"utf8");
  const token="dw2_"+"a".repeat(64),messages=[],actions=[],logs=[];
  class Request {
    async loadString(){this.response={statusCode:403};return '{"error":"denied"}';}
  }
  class Alert {
    addAction(value){actions.push(value);}
    addCancelAction(value){actions.push(value);}
    async presentAlert(){messages.push(this.message);return -1;}
  }
  await vm.runInNewContext("(async()=>{"+source+"})()",{
    Request,Alert,config:{runsInWidget:false},args:{widgetParameter:"nutrition"},
    Keychain:{contains:()=>true,get:()=>token},
    Script:{complete(){}},console:{log:value=>logs.push(value)}
  });
  assert.deepEqual(actions,["Close"]);
  assert.deepEqual(messages,["Download widget: Account or widget grant denied (HTTP 403)"]);
  assert.deepEqual(logs,messages);
});

test("universal loader sends JSON pairing headers through the native property setter",async()=>{
  const source=await readFile(new URL("../templates/widgets/Loader.js",import.meta.url),"utf8");
  const calls=[];
  class Request {
    constructor(url){this.url=url;this.method="GET";this.nativeHeaders={};}
    // Reading the bridged property returns a copy, not a mutable native object.
    get headers(){return {...this.nativeHeaders};}
    set headers(value){this.nativeHeaders={...value};}
    async loadString(){
      calls.push({url:this.url,method:this.method,headers:this.nativeHeaders,body:this.body});
      this.response={statusCode:this.method==="POST"&&this.nativeHeaders["Content-Type"]!=="application/json"?415:200};
      return "{}";
    }
  }
  const block=source.slice(source.indexOf("class LoaderError"),source.indexOf("async function pair()"));
  const request=vm.runInNewContext('const ORIGIN="https://app.dacho.me";'+block+"; request",{Request});
  const code="a".repeat(20),token="dw2_"+"b".repeat(64);
  await request("v2/pair",null,{code});
  await request("v2/device",token);
  assert.deepEqual(calls,[
    {url:"https://app.dacho.me/api/widgets/v2/pair",method:"POST",headers:{Accept:"application/json","Cache-Control":"no-cache","Content-Type":"application/json"},body:JSON.stringify({code})},
    {url:"https://app.dacho.me/api/widgets/v2/device",method:"GET",headers:{Accept:"application/json","Cache-Control":"no-cache",Authorization:"Bearer "+token},body:undefined}
  ]);
});

test("shared widget typography formats dates, numbers and PWA navigation consistently",async()=>{
  const {widgetStylesheet}=await import(build+"/src/domains/widgets/studio.js");
  const {source}=await widgetStylesheet();
  class Color {static dynamic(a,b){return [a,b];}}
  const ui=vm.runInNewContext(source+"\nWidgetUI",{Color});
  assert.equal(ui.number(2507),"2,507");
  assert.equal(ui.number(78.2,1),"78.2");
  assert.equal(ui.number(null),"—");
  assert.equal(ui.day("2026-12-16"),"16 Dec");
  assert.equal(ui.day("2026-02-30"),"—");
  assert.equal(ui.navigationURL("https://app.dacho.me/training#occupancy"),"webapp://app.dacho.me/training#occupancy");
  assert.equal(ui.navigationURL("https://app.dacho.me/weight",false),"https://app.dacho.me/weight");
  assert.equal(ui.navigationURL("https://app.dacho.me.example.invalid/"),"https://app.dacho.me.example.invalid/");
});
