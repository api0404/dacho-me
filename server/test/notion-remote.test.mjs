import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
process.env.BETTER_AUTH_SECRET = "notion-remote-test-secret-synthetic";
const { notionId, notionProperties, sameProperties, NotionClient } = await import("../dist/src/domains/notion/remote.js");

test("Notion properties preserve zero, null and date precision",()=>{
  const properties=notionProperties("weight","dacho:test:key","Weight",{Day:"2026-01-03",Kilograms:78,"Body fat percent":0,"Measured at":null});
  assert.deepEqual(properties.Day,{date:{start:"2026-01-03"}});
  assert.deepEqual(properties["Measured at"],{date:null});
  assert.deepEqual(properties["Body fat percent"],{number:0});
  assert.equal(sameProperties(properties,properties),true);
  assert.equal(sameProperties({...properties,Kilograms:{number:79}},properties),false);
  assert.equal(sameProperties({...properties,Day:{date:{start:"2026-01-03",end:"2026-01-04"}}},properties),false);
  assert.throws(()=>notionId("https://evil.example/"));
});
test("Notion client never exposes upstream error payloads",async()=>{
  const client=new NotionClient("synthetic-token",async(url,init)=>{
    assert.equal(url,"https://api.notion.com/v1/pages");
    assert.equal(init.redirect,"error");
    return new Response(JSON.stringify({message:"private data"}),{status:429});
  });
  await assert.rejects(client.request("POST","/pages",{}),error=>error.status===503&&!error.message.includes("private data"));
});

test("Notion query follows the pinned data-source pagination contract and detects duplicate identity", async () => {
  const source = randomUUID(), prefix = "dacho:synthetic:", calls = [];
  const page = (key,id=randomUUID()) => ({ object:"page",id,parent:{data_source_id:source},
    properties:{"Record key":{rich_text:[{plain_text:prefix+key}]}} });
  const first = page("old"), second = page("new");
  const client = new NotionClient("synthetic-token", async (url, init) => {
    assert.equal(url,"https://api.notion.com/v1/data_sources/"+source+"/query");
    assert.equal(init.headers["Notion-Version"],"2025-09-03");
    const body=JSON.parse(init.body);
    assert.deepEqual(body.filter,{property:"Record key",rich_text:{starts_with:prefix}});
    calls.push(body.start_cursor);
    return Response.json(calls.length===1 ? {results:[first],has_more:true,next_cursor:"cursor-2"}
      : {results:[second],has_more:false,next_cursor:null});
  });
  assert.deepEqual([...await client.list(source,prefix)].map(([key,row])=>[key,row.id]),
    [[prefix+"old",first.id],[prefix+"new",second.id]]);
  assert.deepEqual(calls,[undefined,"cursor-2"]);
  const duplicate = new NotionClient("synthetic-token", async () => Response.json({
    results:[first,page("different-key",first.id)],has_more:false,next_cursor:null
  }));
  await assert.rejects(duplicate.list(source,prefix), /Duplicate or invalid/);
});
