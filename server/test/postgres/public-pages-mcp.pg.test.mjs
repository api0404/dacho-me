import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { disposablePostgres } from "../../scripts/fixtures/disposable-postgres.mjs";
import { seedAccount, signIn } from "./accounts.mjs";
import { oauth, sdkClient } from "./oauth.mjs";

test("Public Pages MCP: private drafts, receipts, owner boundaries and explicit publication", async t => {
  const fixture = await disposablePostgres();
  t.after(() => fixture.close());
  const app = await fixture.startApp();
  const browserHeaders = new Map();
  const connect = async (id, scope) => {
    const email = await seedAccount(fixture.pool, id);
    const { headers } = await signIn(app, email);
    browserHeaders.set(id,headers);
    const { access_token } = await oauth(app).connect(headers, scope);
    const client = await sdkClient(app, access_token);
    t.after(() => client.close());
    return client;
  };
  const owner = await connect("page-owner", "pages:read pages:write pages:publish");
  const other = await connect("page-neighbor", "pages:read pages:write");
  const call = (client, name, args) => client.callTool({ name, arguments: args });
  const result = async (client, name, args) => {
    const response = await call(client, name, args);
    assert.ok(!response.isError, JSON.stringify(response));
    return response.structuredContent;
  };
  const request = { requestId: randomUUID(), page: { name: "Example", bio: "", links: [], featured: [] } };
  const { page: draft } = await result(owner, "create_public_page", request);
  assert.equal(draft.published, false);
  assert.equal(draft.url, null);
  assert.equal(draft.indexable, false);
  assert.deepEqual((await result(owner, "create_public_page", request)).page, draft);
  assert.equal((await result(owner, "list_public_pages", {})).total, 1);
  assert.equal((await call(other, "get_public_page", { pageId: draft.id })).isError, true);
  assert.ok(!(await other.listTools()).tools.some(tool => tool.name === "publish_public_page"));
  const { page: edited } = await result(owner, "update_public_page", {
    requestId: randomUUID(), pageId: draft.id, expectedRevision: draft.revision, changes: { bio: "Updated" },
  });
  assert.equal(edited.published, false);
  const publish = { requestId: randomUUID(), pageId: draft.id, expectedRevision: edited.revision, slug: "fixture-page", confirm: true };
  const { page: live } = await result(owner, "publish_public_page", publish);
  assert.equal(live.url, "https://dacho.me/fixture-page");
  assert.equal((await call(owner, "update_public_page", { requestId: randomUUID(), pageId: draft.id, expectedRevision: live.revision, changes: { bio: "Unapproved" } })).isError, true);
  assert.equal((await call(owner, "update_public_page", { requestId: randomUUID(), pageId: draft.id, expectedRevision: edited.revision, changes: { bio: "Stale" }, confirmLive: true })).isError, true);
  const publicView = () => app.inject({method:"GET",url:"/profile?slug=fixture-page",headers:{host:"dacho.me"}});
  assert.equal((await publicView()).json().bio,"Updated");
  const ownerHeaders = browserHeaders.get("page-owner");
  const base = "/account/public-pages/" + draft.id;
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0WQAAAAASUVORK5CYII=";
  const uploaded = await app.inject({method:"POST",url:base+"/assets",headers:ownerHeaders,payload:{image:png}});
  assert.equal(uploaded.statusCode,201,uploaded.body);
  const assetId = uploaded.json().id;
  const assetUrl = "/profile/asset?slug=fixture-page&id="+assetId;
  assert.equal((await app.inject({method:"GET",url:assetUrl,headers:{host:"dacho.me"}})).statusCode,404);
  assert.equal((await app.inject({method:"GET",url:base+"/assets/"+assetId,headers:browserHeaders.get("page-neighbor")})).statusCode,404);
  const {page: working} = await result(owner,"update_public_page",{requestId:randomUUID(),pageId:draft.id,expectedRevision:live.revision,saveAsDraft:true,changes:{
    pageType:"project",layoutWidth:"wide",bio:"Private working bio",blocks:[
      {id:"overview",kind:"text",title:"Overview",text:"## Safe heading\n<script>alert(1)</script>"},
      {id:"image",kind:"image",assetId,alt:"Example image"},
      {id:"hidden",kind:"text",hidden:true,text:"Do not publish this text"}
    ]
  }});
  assert.equal(working.hasUnpublishedChanges,true);
  assert.equal((await publicView()).json().bio,"Updated");
  assert.equal((await app.inject({method:"GET",url:assetUrl,headers:{host:"dacho.me"}})).statusCode,404);
  assert.equal((await app.inject({method:"PUT",url:base,headers:ownerHeaders,payload:{expectedRevision:live.revision,name:"Stale",bio:"",links:[],featured:[]}})).statusCode,409);
  const blockEdit = {requestId:randomUUID(),pageId:draft.id,expectedRevision:working.revision,operations:[{kind:"add",block:{id:"code",kind:"code",language:"json",code:"{}"}},{kind:"move",blockId:"code",index:0}]};
  const {page: revised} = await result(owner,"edit_page_blocks",blockEdit);
  assert.equal(revised.blocks[0].id,"code");
  assert.deepEqual((await result(owner,"edit_page_blocks",blockEdit)).page,revised);
  assert.equal((await publicView()).json().pageType,"profile");
  const {page: published} = await result(owner,"publish_public_page",{requestId:randomUUID(),pageId:draft.id,expectedRevision:revised.revision,slug:"fixture-page",confirm:true});
  assert.equal(published.hasUnpublishedChanges,false);
  const shown = (await publicView()).json();
  assert.equal(shown.pageType,"project");
  assert.equal(shown.bio,"Private working bio");
  assert.match(shown.renderedHtml,/&lt;script&gt;/);
  assert.doesNotMatch(shown.renderedHtml,/<script>|Do not publish this text/);
  assert.ok(!shown.blocks.some(b=>b.id==="hidden"));
  assert.equal((await app.inject({method:"GET",url:assetUrl,headers:{host:"dacho.me"}})).statusCode,200);
  const {page: hidden} = await result(owner, "unpublish_public_page", { requestId: randomUUID(), pageId: draft.id, expectedRevision: published.revision, confirm: true });
  assert.equal((await app.inject({method:"GET",url:assetUrl,headers:{host:"dacho.me"}})).statusCode,404);
  assert.equal(hidden.url, null);
  assert.equal(hidden.bio, "Private working bio");
  const row = await fixture.pool.query("SELECT slug FROM identity.public_pages WHERE id=$1", [draft.id]);
  assert.equal(row.rows[0].slug, null);
});
