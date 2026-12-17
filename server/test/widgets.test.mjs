import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const build=process.env.DACHO_TEST_BUILD_DIR||"../dist";
const {parseWidgetBearer}=await import(build+"/src/domains/widgets/tokens.js");
const {bindingsSchema,bindingsCovered,project}=await import(build+"/src/domains/widgets/bindings.js");
test("only dedicated bearer tokens are parsed",()=>{
  const token="dw1_"+"a".repeat(64);
  assert.equal(parseWidgetBearer("Bearer "+token),token);
  for(const value of [undefined,token,"Bearer other","Bearer "+token+" extra"])assert.throws(()=>parseWidgetBearer(value));
});
const binding={key:"weight",source:"get_body",args:{includeRaw:false},select:{latest:"/dailyWeight/0"}};
test("binding grants pin parameters, projection and identity; ordering of object keys is immaterial",()=>{
  assert.equal(bindingsCovered([binding],[binding]),true);
  assert.equal(bindingsCovered([],[binding]),true);
  assert.equal(bindingsCovered([{...binding,args:{includeRaw:true}}],[binding]),false);
  assert.equal(bindingsCovered([{...binding,select:{latest:"/otherMeasurements"}}],[binding]),false);
  assert.equal(bindingsCovered([{...binding,key:"different"}],[binding]),false);
  assert.equal(bindingsSchema.safeParse([binding,binding]).success,false);
  assert.equal(bindingsSchema.safeParse([{...binding,select:{x:"/constructor/prototype"}}]).success,false);
});
test("projection returns only configured paths, preserves zero and does not traverse prototypes",()=>{
  const data={dailyWeight:[{kg:0}],secret:"private"};
  assert.deepEqual(project(data,{weight:"/dailyWeight/0/kg",missing:"/notThere",bad:"/constructor/name"}),{weight:0,missing:null,bad:null});
});

test("gateway, token and studio modules initialize independently of import order",()=>{
  const bootstrap=fileURLToPath(new URL("./bootstrap.mjs",import.meta.url));
  for(const entry of ["bindings","tokens","studio","mcp-tools","devices","device-routes"]){
    const url=new URL(build+"/src/domains/widgets/"+entry+".js",import.meta.url).href;
    const script="await import("+JSON.stringify(url)+");";
    const result=spawnSync(process.execPath,["--import",bootstrap,"--input-type=module","--eval",script],{
      encoding:"utf8",timeout:20000,env:{...process.env,BETTER_AUTH_SECRET:""}
    });
    assert.equal(result.status,0,entry+": "+(result.error??result.stderr));
  }
});
