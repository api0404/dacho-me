import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
process.env.BETTER_AUTH_SECRET="synthetic-notion-retirement-test-key";
const {inspectRetired}=await import("../scripts/cleanup-notion-projections.mjs");
function fixture(){
  const row={kind:"weight",namespace:randomUUID(),database_id:randomUUID(),source_id:randomUUID(),parent_id:randomUUID(),command_database_id:randomUUID(),command_source_id:randomUUID(),command_namespace:randomUUID()};
  const database={object:"database",id:row.database_id,parent:{page_id:row.parent_id},title:[{plain_text:"dacho.me — Weight ("+row.namespace.slice(0,8)+")"}],data_sources:[{id:row.source_id}],in_trash:false};
  const page={object:"page",id:randomUUID(),parent:{data_source_id:row.source_id},properties:{"Record key":{rich_text:[{plain_text:"dacho:"+row.namespace+":example"}]}}};
  const pages=[page],calls=[];
  const client={assertProperties:async(source,id,fields)=>{assert.equal(source,row.source_id);assert.equal(id,row.database_id);assert.equal(fields["Record key"],"rich_text");},
    request:async(method,path,body)=>{
      calls.push({method,path,body});
      if(method==="GET")return structuredClone(database);
      if(method==="POST"){assert.equal(path,"/data_sources/"+row.source_id+"/query");assert.ok(!body.filter);return {results:structuredClone(pages),has_more:false};}
      assert.equal(path,"/databases/"+row.database_id);assert.deepEqual(body,{in_trash:true});database.in_trash=true;return structuredClone(database);
    }};
  return {row,database,pages,calls,client};
}
test("retirement dry run does not mutate remote data; apply is repeatable",async()=>{
  const {client,row,calls}=fixture();
  assert.deepEqual(await inspectRetired(client,row),{status:"would-trash",rows:1});
  assert.equal(calls.filter(c=>c.method==="PATCH").length,0);
  assert.deepEqual(await inspectRetired(client,row,true),{status:"trashed",rows:1});
  assert.equal((await inspectRetired(client,row,true)).status,"already-trashed");
  assert.equal(calls.filter(c=>c.method==="PATCH").length,1);
});
test("retirement rejects command inbox, moved database, unrelated rows and incomplete provisioning",async()=>{
  for(const kind of ["inbox","moved","unrelated","pending","extra-source"]){
    const {client,row,database,pages,calls}=fixture();
    if(kind==="inbox")row.command_source_id=row.source_id;
    if(kind==="moved")database.parent.page_id=randomUUID();
    if(kind==="unrelated")pages[0].properties["Record key"].rich_text[0].plain_text="unrelated";
    if(kind==="pending")row.source_id=null;
    if(kind==="extra-source")database.data_sources.push({id:randomUUID()});
    await assert.rejects(inspectRetired(client,row,true));
    assert.equal(calls.filter(c=>c.method==="PATCH").length,0);
  }
});
