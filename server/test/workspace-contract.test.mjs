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
  assert.deepEqual([...homeLayout.element.shape.type.options].sort(),widgetRegistry.map(w=>w.type).sort());
  assert.equal(homeLayout.safeParse(widgetRegistry.map(w=>card(w))).success,true);
  for(const widget of widgetRegistry){
    const original=card(widget);
    const additional=card(widget,widget.type+"-fixture");
    assert.equal(homeLayout.safeParse([original,additional]).success,widget.repeatable===true,widget.type);
    assert.equal(homeLayout.safeParse([original,original]).success,false,widget.type+" duplicate ID");
    assert.equal(homeLayout.safeParse([{...original,id:"noncanonical-fixture"}]).success,widget.repeatable===true,widget.type+" custom ID");
  }
});
