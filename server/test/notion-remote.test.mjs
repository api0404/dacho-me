import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
process.env.BETTER_AUTH_SECRET = "notion-remote-test-secret-synthetic";
const { notionId, NotionClient } = await import("../dist/src/domains/notion/remote.js");

test("Notion IDs reject URLs and normalize UUIDs",()=>{
  const id=randomUUID();assert.equal(notionId(id.replaceAll("-","")),id);assert.throws(()=>notionId("https://evil.example/"));
});
test("Notion client never exposes upstream error payloads",async()=>{
  const client=new NotionClient("synthetic-token",async(url,init)=>{
    assert.equal(url,"https://api.notion.com/v1/pages");
    assert.equal(init.redirect,"error");
    return new Response(JSON.stringify({message:"private data"}),{status:429});
  });
  await assert.rejects(client.request("POST","/pages",{}),error=>error.status===503&&!error.message.includes("private data"));
});

const { ensureNotionGuide, guideBlocks, guideTitle } = await import("../dist/src/domains/notion/guide.js");

test("Notion setup guide creates once, preserves existing documentation and provides command instructions", async () => {
  const parent = randomUUID(), id = randomUUID(), calls = [];
  let exists = false;
  const remote = { request: async (method, path, body) => {
    calls.push([method,path]);
    if (method === "GET" && path === "/pages/" + parent) return {object:"page",id:parent};
    if (method === "GET" && path.startsWith("/blocks/" + parent + "/children?")) return {
      results: exists ? [{type:"child_page",id,child_page:{title:guideTitle}}] : [],
      has_more:false
    };
    if (method === "GET" && path === "/pages/" + id) return {object:"page",id,parent:{page_id:parent}};
    assert.equal(method,"POST");
    assert.equal(path,"/pages");
    assert.deepEqual(body.parent,{type:"page_id",page_id:parent});
    assert.equal(body.properties.title.title[0].text.content,guideTitle);
    assert.deepEqual(body.children,guideBlocks());
    assert.ok(body.children.some(block=>block.type==="paragraph"&&block.paragraph.rich_text[0].text.content.includes("describe_tools")));
    assert.ok(!body.children.some(block=>block.type==="code"&&block.code.language==="sql"));
    exists = true;
    return {object:"page",id,parent:{page_id:parent}};
  }};
  assert.deepEqual(await ensureNotionGuide(remote,parent),{pageId:id,created:true});
  assert.deepEqual(await ensureNotionGuide(remote,parent),{pageId:id,created:false});
  assert.equal(calls.filter(([method])=>method==="POST").length,1);
  assert.equal(calls.filter(([method])=>method==="PATCH").length,0);
});
test("Notion setup guide refuses ambiguous or moved existing pages", async () => {
  const parent=randomUUID(),id=randomUUID(),other=randomUUID();
  const remote = {request: async (method,path) => {
    assert.equal(method,"GET");
    if(path === "/pages/"+parent)return {object:"page",id:parent};
    if(path.startsWith("/blocks/"))return {has_more:false,results:[{type:"child_page",id,child_page:{title:guideTitle}},{type:"child_page",id:other,child_page:{title:guideTitle}}]};
    assert.fail("Unexpected request");
  }};
  await assert.rejects(ensureNotionGuide(remote,parent),/Multiple LLM guides/);
  const moved = {request: async (method,path) => {
    assert.equal(method,"GET");
    if(path === "/pages/"+parent)return {object:"page",id:parent};
    if(path.startsWith("/blocks/"))return {has_more:false,results:[{type:"child_page",id,child_page:{title:guideTitle}}]};
    return {object:"page",id,parent:{page_id:other}};
  }};
  await assert.rejects(ensureNotionGuide(moved,parent),/no longer under the authorized parent/);
});
