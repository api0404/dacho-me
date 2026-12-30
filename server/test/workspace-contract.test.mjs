import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const build=process.env.DACHO_TEST_BUILD_DIR||"../dist";
const {homeLayout}=await import(build+"/src/domains/identity/workspace.js");
// Load the actual client registry rather than maintain another list of widget IDs.
const source=await readFile(new URL("../../client/src/features/home/widgetRegistry.ts",import.meta.url),"utf8");
const {outputText}=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}});
const {widgetRegistry}=await import("data:text/javascript;base64,"+Buffer.from(outputText).toString("base64"));
const card=(widget,id=widget.type)=>({id,type:widget.type,label:widget.label,width:widget.width,visible:widget.enabled===true});

test("client Home registry and shared server/MCP layout contract accept the same widget identities",()=>{
  // Merged into another card by the client; saved layouts and open older apps still send it.
  const retired=["weight-velocity"];
  assert.deepEqual([...homeLayout.element.shape.type.options].sort(),[...widgetRegistry.map(w=>w.type),...retired].sort());
  for(const type of retired)assert.equal(homeLayout.safeParse([card({type,label:type,width:"half"})]).success,true,type);
  assert.equal(homeLayout.safeParse(widgetRegistry.map(w=>card(w))).success,true);
  for(const widget of widgetRegistry){
    const original=card(widget);
    const additional=card(widget,widget.type+"-fixture");
    assert.equal(homeLayout.safeParse([original,additional]).success,widget.repeatable===true,widget.type);
    assert.equal(homeLayout.safeParse([original,original]).success,false,widget.type+" duplicate ID");
    assert.equal(homeLayout.safeParse([{...original,id:"noncanonical-fixture"}]).success,widget.repeatable===true,widget.type+" custom ID");
  }
});

test("Quick add accepts a number of foods or a fixed list and rejects anything else",()=>{
  const widget=widgetRegistry.find(w=>w.type==="quick-food"),id="421c198e-f614-8148-b080-e8e29df69e68";
  const accepts=quickFood=>homeLayout.safeParse([{...card(widget),quickFood}]).success;
  assert.equal(accepts({source:"most-logged",count:12}),true);
  assert.equal(accepts({source:"fixed",count:5,foodIds:[id]}),true);
  assert.equal(accepts({source:"most-logged",count:0}),false);
  assert.equal(accepts({source:"most-logged",count:13}),false);
  assert.equal(accepts({source:"fixed",foodIds:[id,id]}),false);
  assert.equal(accepts({source:"fixed",foodIds:["dates"]}),false);
  assert.equal(accepts({source:"other"}),false);
  assert.equal(accepts({source:"fixed",note:"x"}),false);
});
