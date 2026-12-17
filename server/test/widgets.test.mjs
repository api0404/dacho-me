import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
process.env.BETTER_AUTH_SECRET ??= randomBytes(32).toString("hex");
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
