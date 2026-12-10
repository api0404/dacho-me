import assert from "node:assert/strict";
import { test } from "node:test";
import { notionId, notionProperties, sameProperties, NotionClient } from "../dist/src/domains/notion/remote.js";

test("Notion properties preserve zero, null and date precision",()=>{
  const properties=notionProperties("weight","dacho:test:key","Weight",{Day:"2026-01-03",Kilograms:78,"Body fat percent":0,"Measured at":null});
  assert.deepEqual(properties.Day,{date:{start:"2026-01-03"}});
  assert.deepEqual(properties["Measured at"],{date:null});
  assert.deepEqual(properties["Body fat percent"],{number:0});
  assert.equal(sameProperties(properties,properties),true);
  assert.equal(sameProperties({...properties,Kilograms:{number:79}},properties),false);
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
