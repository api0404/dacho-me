import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { test } from "node:test";
import { disposablePostgres } from "../../scripts/fixtures/disposable-postgres.mjs";
import { host, seedAccount, signIn } from "./accounts.mjs";

test("Notion routes and scheduler enforce opt-in, backoff, isolation and replay after a lost acknowledgement", async t => {
  const keys = ["DACHO_NOTION_ADAPTER_ENABLED","DACHO_NOTION_COMMANDS_ENABLED","DACHO_NOTION_WEBHOOK_TOKEN","DACHO_NOTION_WEBHOOK_SOURCE_ID"];
  const prior = keys.map(key => process.env[key]);
  t.after(() => {
    for (const [index, key] of keys.entries()) {
      if (prior[index] === undefined) delete process.env[key];
      else process.env[key] = prior[index];
    }
  });
  const fixture = await disposablePostgres();
  t.after(() => fixture.close());
  const { pool } = fixture;
  const app = await fixture.startApp();
  const { startNotionScheduler } = await import("../../dist/src/domains/notion/routes.js");
  const owner = (await signIn(app, await seedAccount(pool, "notion-owner", { weight:true, places:true, nutrition:true }))).headers;
  const other = (await signIn(app, await seedAccount(pool, "notion-other", { weight:true }))).headers;

  const parent = randomUUID();
  const token = "synthetic-notion-adapter-key";
  const databases = new Map(), sources = new Map(), pages = new Map(), calls = [];
  let throttleCreate = false, loseAck = false, blockedProjection;
  const respond = (data, options) => Response.json(data, options);
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const { pathname, host: upstream } = new URL(url);
    assert.equal(upstream, "api.notion.com");
    assert.equal(init.redirect, "error");
    assert.equal(init.headers["Notion-Version"], "2025-09-03");
    assert.equal(init.headers.Authorization, "Bearer " + token);
    const path = pathname.slice(3), body = init.body ? JSON.parse(init.body) : undefined;
    calls.push([init.method, path, body]);
    if (path === "/pages/" + parent) return respond({ object:"page", id:parent });
    if (path === "/databases" && init.method === "POST") {
      assert.deepEqual(body.parent,{ type:"page_id",page_id:parent });
      const id=randomUUID(), source=randomUUID();
      const database={ object:"database", id, title:body.title, parent:body.parent, data_sources:[{id:source}] };
      databases.set(id,database);
      sources.set(source,{ object:"data_source",id:source,parent:{type:"database_id",database_id:id},
        properties:Object.fromEntries(Object.entries(body.initial_data_source.properties)
          .map(([name,value])=>[name,{type:Object.keys(value)[0]}])) });
      return respond(database);
    }
    const [group, id, operation] = path.slice(1).split("/");
    if (group === "databases") return respond(databases.get(id));
    if (group === "data_sources" && operation === "query") {
      if (body.filter.property !== "Submitted" && blockedProjection) await blockedProjection();
      const results = [...pages.values()].filter(page => page.parent.data_source_id === id && !page.in_trash)
        .filter(page => body.filter.property === "Submitted" ? page.properties.Submitted.checkbox :
          page.properties["Record key"].rich_text[0].text.content.startsWith(body.filter.rich_text.starts_with));
      return respond({ object:"list",results,has_more:false,next_cursor:null });
    }
    if (group === "data_sources") return respond(sources.get(id));
    if (path === "/pages" && init.method === "POST") {
      if (throttleCreate) return respond({ message:"private upstream payload" }, { status:429,headers:{"Retry-After":"120"} });
      const page = { object:"page",id:randomUUID(),parent:body.parent,properties:body.properties,in_trash:false };
      pages.set(page.id,page);
      return respond(page);
    }
    if (group === "pages" && pages.has(id)) {
      const page = pages.get(id);
      if (init.method === "PATCH") {
        if (loseAck && body.properties?.Submitted) throw new Error("lost acknowledgement");
        if (body.properties) Object.assign(page.properties,body.properties);
        if (body.in_trash) page.in_trash=true;
      }
      return respond(page);
    }
    throw new Error("Unexpected fake Notion request " + path);
  });
  const connect={ token,parentId:parent,consent:true };
  const path="/notion-adapter";
  const post=(part,payload={},headers=owner)=>app.inject({method:"POST",url:path+part,headers,payload});
  const get=(headers)=>app.inject({method:"GET",url:path,headers});
  const config={ kind:"weight",from:"2026-01-01",to:"2026-01-31",consent:true };

  delete process.env.DACHO_NOTION_ADAPTER_ENABLED;
  delete process.env.DACHO_NOTION_COMMANDS_ENABLED;
  assert.equal((await get({host})).statusCode,401);
  assert.equal((await get({...owner,host:"dacho.me"})).statusCode,404);
  assert.equal((await post("/connect",connect)).statusCode,503);
  process.env.DACHO_NOTION_ADAPTER_ENABLED="true";
  assert.equal((await post("/connect",connect,{...owner,origin:"https://example.test"})).statusCode,403);
  assert.equal((await post("/connect",{...connect,consent:false})).statusCode,400);
  assert.equal(calls.length,0);
  assert.equal((await post("/connect",connect)).statusCode,200);
  assert.equal((await get(other)).json().connected,false);
  assert.doesNotMatch((await get(owner)).body,/synthetic-notion-adapter-key|token_sealed/);
  const sealed=(await pool.query("SELECT token_sealed FROM core.notion_connections")).rows[0].token_sealed;
  assert.notEqual(sealed,token);
  assert.equal((await post("/sync",config,other)).statusCode,409);
  assert.equal((await post("/provision",{...config,kind:"places_daily"})).statusCode,400);
  assert.equal((await post("/commands",{enabled:true,consent:true})).statusCode,403);
  const added=await post("/provision",config);
  assert.equal(added.statusCode,200,added.body);
  const reading=await app.inject({method:"POST",url:"/weight/measurements",headers:owner,
    payload:{day:"2026-01-05",kg:75,booking:randomUUID()}});
  assert.equal(reading.statusCode,200,reading.body);

  throttleCreate=true;
  const throttled=await post("/sync",config);
  assert.equal(throttled.statusCode,503,throttled.body);
  assert.doesNotMatch(throttled.body,/private upstream payload/);
  assert.equal((await pool.query("SELECT 1 FROM core.notion_objects")).rowCount,0);
  assert.equal((await pool.query("SELECT 1 FROM core.notion_connections WHERE retry_not_before>now()+interval '100 seconds'")).rowCount,1);
  const afterThrottle=calls.length;
  assert.equal((await post("/sync",config)).statusCode,503);
  assert.equal(calls.length,afterThrottle);
  await pool.query("UPDATE core.notion_connections SET retry_not_before=NULL");
  throttleCreate=false;
  assert.equal((await post("/automatic",{...config,enabled:true})).statusCode,200);
  await startNotionScheduler()();
  const writes=calls.filter(([method,url])=>method==="POST"&&url==="/pages").length;
  assert.equal(writes,2);
  assert.equal((await pool.query("SELECT 1 FROM core.notion_projections WHERE last_success IS NOT NULL AND next_sync_at>now()")).rowCount,1);
  await startNotionScheduler()();
  assert.equal(calls.filter(([method,url])=>method==="POST"&&url==="/pages").length,writes);

  process.env.DACHO_NOTION_COMMANDS_ENABLED="true";
  const enabled=await post("/commands",{enabled:true,consent:true});
  assert.equal(enabled.statusCode,200,enabled.body);
  const inbox=(await pool.query("SELECT command_source_id FROM core.notion_connections")).rows[0].command_source_id;
  const cmd = (action,input,requestId=randomUUID())=>({action,requestId,input});
  const weight = (day,kg)=>cmd("log_body_measurements",{items:[{type:"weight",requestId:randomUUID(),day,kg}]});
  const submitted=weight("2026-01-06",76);
  const row={ object:"page",id:randomUUID(),parent:{data_source_id:inbox},properties:{
    Submitted:{checkbox:true},Arguments:{rich_text:[{plain_text:JSON.stringify(submitted)}]},Result:{rich_text:[]}
  }};
  pages.set(row.id,row);
  loseAck=true;
  assert.equal((await post("/commands/poll")).statusCode,502);
  assert.equal(row.properties.Submitted.checkbox,true);
  assert.equal((await pool.query("SELECT 1 FROM body.weight_entries WHERE user_id='notion-owner'")).rowCount,2);
  loseAck=false;
  assert.equal((await post("/commands/poll")).statusCode,200);
  assert.deepEqual(JSON.parse(row.properties.Result.rich_text[0].text.content).status,"success");
  assert.equal(row.properties.Submitted.checkbox,false);
  assert.equal((await pool.query("SELECT 1 FROM body.weight_entries WHERE user_id='notion-owner'")).rowCount,2);

  const { executeNotionCommand } = await import("../../dist/src/domains/notion/commands.js");
  const food = {name:"Fixture coffee",unit:"ml",source:"estimate",macros:{kcal:2,protein:0.1,carbs:0.2,fat:0},amountPerPiece:100};
  const create = cmd("save_nutrition_food",{change:{action:"create",requestId:randomUUID(),profile:food}});
  await assert.rejects(executeNotionCommand("notion-other",create),/module/);
  const created = await executeNotionCommand("notion-owner",create);
  assert.ok(created.data.food.id);
  assert.deepEqual(await executeNotionCommand("notion-owner",create),created);
  await assert.rejects(executeNotionCommand("notion-owner",{...create,input:{change:{...create.input.change,profile:{...food,name:"Different"}}}}),/different details/);
  assert.equal((await pool.query("SELECT 1 FROM nutrition.foods WHERE user_id='notion-owner'")).rowCount,1);
  const createAndLog=cmd("log_nutrition",{day:"2026-01-06",items:[{requestId:randomUUID(),newFood:{...food,name:"Fixture crema"},quantity:{value:200,unit:"ml",estimated:true}}]});
  const foodRow={ object:"page",id:randomUUID(),parent:{data_source_id:inbox},properties:{
    Submitted:{checkbox:true},Arguments:{rich_text:[{plain_text:JSON.stringify(createAndLog)}]},Result:{rich_text:[]}
  }};
  pages.set(foodRow.id,foodRow);
  loseAck=true;
  assert.equal((await post("/commands/poll")).statusCode,502);
  assert.equal(foodRow.properties.Submitted.checkbox,true);
  loseAck=false;
  assert.equal((await post("/commands/poll")).statusCode,200);
  const booked=JSON.parse(foodRow.properties.Result.rich_text.map(segment=>segment.text.content).join(""));
  assert.equal(booked.status,"success");
  assert.equal(booked.data.results[0].ok,true);
  assert.equal(foodRow.properties.Submitted.checkbox,false);
  const {status: _bookedStatus, ...bookedReceipt}=booked;
  assert.deepEqual(await executeNotionCommand("notion-owner",createAndLog),bookedReceipt);
  assert.ok(booked.data.results[0].entry.revision);
  assert.equal(booked.data.balances[0].totals.kcal,4);
  const entries=(await pool.query("SELECT food_id,quantity FROM nutrition.entries WHERE user_id='notion-owner'")).rows;
  assert.equal(entries.length,1);
  assert.equal(entries[0].food_id,booked.data.results[0].entry.foodId);
  assert.equal(Number(entries[0].quantity),200);
  const longNotes = "Start " + ("\u0001😀".repeat(240)) + " end";
  const log = cmd("log_nutrition",{day:"2026-01-06",items:[{requestId:randomUUID(),foodId:created.data.food.id,quantity:{value:100,unit:"ml"},notes:longNotes}]});
  const longRow = {object:"page",id:randomUUID(),parent:{data_source_id:inbox},properties:{
    Submitted:{checkbox:true},Arguments:{rich_text:[{plain_text:JSON.stringify(log)}]},Result:{rich_text:[]}
  }};
  pages.set(longRow.id,longRow);
  loseAck=true;
  assert.equal((await post("/commands/poll")).statusCode,502);
  assert.equal(longRow.properties.Submitted.checkbox,true);
  loseAck=false;
  assert.equal((await post("/commands/poll")).statusCode,200);
  assert.equal(longRow.properties.Submitted.checkbox,false);
  const fragments=longRow.properties.Result.rich_text.map(segment=>segment.text.content);
  assert.ok(fragments.length>1);
  assert.ok(fragments.every(value=>value.length<=2000 && !/[\uD800-\uDBFF]$/.test(value)));
  const {status: longStatus, ...logResult}=JSON.parse(fragments.join(""));
  assert.equal(longStatus,"success");
  assert.equal(logResult.data.results[0].entry.notes,longNotes);
  assert.equal(logResult.data.balances[0].totals.kcal,6);
  assert.equal(logResult.data.balances[0].count,2);
  assert.deepEqual(await executeNotionCommand("notion-owner",log),logResult);
  assert.equal((await pool.query("SELECT 1 FROM nutrition.entries WHERE booking_id=$1",[log.input.items[0].requestId])).rowCount,1);

  const invalid=cmd("log_nutrition",{day:"2026-01-06",items:[{requestId:randomUUID(),newFood:{...food,name:"Rollback fixture"},quantity:{value:100,unit:"ml"},consumedAt:"2026-01-07T08:00:00+01:00"}]});
  const rejected=await executeNotionCommand("notion-owner",invalid);
  assert.equal(rejected.data.results[0].ok,false);
  assert.match(rejected.data.results[0].error,/consumedAt/);
  assert.equal((await pool.query("SELECT 1 FROM nutrition.foods WHERE user_id='notion-owner'")).rowCount,2);

  // A signed event wakes only the configured inbox without an authenticated browser.
  const webhookToken = "synthetic-webhook-verification-token";
  process.env.DACHO_NOTION_WEBHOOK_TOKEN = webhookToken;
  process.env.DACHO_NOTION_WEBHOOK_SOURCE_ID = inbox;
  const event = {id:randomUUID(),type:"page.created",entity:{type:"page",id:randomUUID()},data:{parent:{type:"data_source",id:inbox}}};
  const notify = (value, valid = true) => {
    const payload = JSON.stringify(value);
    const signature = "sha256=" + createHmac("sha256", valid ? webhookToken : "wrong-token").update(payload).digest("hex");
    return app.inject({method:"POST",url:"/webhooks/notion",headers:{host,"content-type":"application/json","x-notion-signature":signature},payload});
  };
  const pending = async () => (await pool.query("SELECT command_webhook_pending FROM core.notion_connections")).rows[0].command_webhook_pending;
  await pool.query("UPDATE core.notion_connections SET command_next_at=now()+interval '10 minutes'");
  assert.equal((await notify(event,false)).statusCode,401);
  assert.equal(await pending(),false);
  assert.equal((await notify({...event,data:{parent:{type:"data_source",id:randomUUID()}}})).statusCode,204);
  assert.equal(await pending(),false);
  assert.equal((await notify(event)).statusCode,204);
  assert.equal(await pending(),true);
  assert.equal((await notify(event)).statusCode,204);
  const webhookRow={object:"page",id:randomUUID(),parent:{data_source_id:inbox},properties:{
    Submitted:{checkbox:true},Arguments:{rich_text:[{plain_text:JSON.stringify(weight("2026-01-08",77))}]},Result:{rich_text:[]}
  }};
  pages.set(webhookRow.id,webhookRow);
  await startNotionScheduler()();
  assert.equal(webhookRow.properties.Submitted.checkbox,false);
  assert.equal(await pending(),false);
  assert.equal((await pool.query("SELECT 1 FROM core.notion_connections WHERE command_next_at>now()+interval '9 minutes'")).rowCount,1);
  await t.test("a signed page wakeup bypasses a stalled projection and scans only on fallback", async () => {
    let entered, resume;
    const projectionStarted = new Promise(resolve => { entered=resolve; });
    const resumeProjection = new Promise(resolve => { resume=resolve; });
    blockedProjection = () => { entered(); return resumeProjection; };
    await pool.query("UPDATE core.notion_projections SET next_sync_at=now()");
    await pool.query("UPDATE core.notion_connections SET command_next_at=now()+interval '8 minutes'");
    const stop = startNotionScheduler();
    async function waitFor(check) {
      for (let i=0; i<350; i++) {
        if (await check()) return;
        await new Promise(resolve => setTimeout(resolve, 40));
      }
      assert.fail("Scheduler did not finish in time");
    }
    try {
      await projectionStarted;
      await waitFor(async () => (await pool.query("SELECT command_next_at>now()+interval '9 minutes' AS ready FROM core.notion_connections")).rows[0].ready);
      const directPage = {object:"page",id:randomUUID(),parent:{data_source_id:inbox},properties:{
        Name:{type:"title",title:[]}, Submitted:{type:"checkbox",checkbox:true},
        Arguments:{type:"rich_text",rich_text:[{plain_text:JSON.stringify(weight("2026-01-09",78))}]},
        Result:{type:"rich_text",rich_text:[]}
      }};
      pages.set(directPage.id,directPage);
      const before = calls.length;
      assert.equal((await notify({...event,entity:{id:directPage.id,type:"page"}})).statusCode,204);
      await waitFor(() => directPage.properties.Submitted.checkbox === false);
      assert.equal(JSON.parse(directPage.properties.Result.rich_text[0].text.content).status,"success");
      assert.ok(!calls.slice(before).some(([method,path])=>method==="POST"&&path===`/data_sources/${inbox}/query`));
    } finally {
      resume();
      await stop();
      blockedProjection = undefined;
    }
  });
  delete process.env.DACHO_NOTION_WEBHOOK_TOKEN;
  delete process.env.DACHO_NOTION_WEBHOOK_SOURCE_ID;

  await pool.query("UPDATE identity.\"user\" SET banned=true WHERE id='notion-owner'");
  await pool.query("UPDATE core.notion_connections SET command_next_at=now()");
  await pool.query("UPDATE core.notion_projections SET next_sync_at=now()");
  const beforeBan=calls.length;
  await startNotionScheduler()();
  await startNotionScheduler()();
  assert.equal(calls.length,beforeBan);
  assert.equal((await pool.query("SELECT 1 FROM core.notion_connections WHERE command_enabled")).rowCount,0);
  assert.equal((await pool.query("SELECT 1 FROM core.notion_projections WHERE automatic")).rowCount,0);
  await pool.query("UPDATE identity.\"user\" SET banned=false WHERE id='notion-owner'");
  const { today, shift } = await import("../../dist/src/shared/calendar.js");
  const to = today(), from = shift(to,-6);
  const batchConfig = {kind:"body",from,to,consent:true,automatic:true,rollingDays:7};
  assert.equal((await post("/provision",{...batchConfig,rollingDays:8})).statusCode,400);
  const batchAdded = await post("/provision",batchConfig);
  assert.equal(batchAdded.statusCode,200,batchAdded.body);
  const scheduled = (await pool.query("SELECT automatic,rolling_days,next_sync_at>now() AS queued FROM core.notion_projections WHERE kind='body'")).rows[0];
  assert.deepEqual(scheduled,{automatic:true,rolling_days:7,queued:true});
  const disconnected=await app.inject({method:"DELETE",url:path+"/connect",headers:owner});
  assert.equal(disconnected.statusCode,200,disconnected.body);
  assert.equal((await pool.query("SELECT 1 FROM core.notion_objects")).rowCount,0);
  assert.equal((await pool.query("SELECT 1 FROM body.weight_entries WHERE user_id='notion-owner'")).rowCount,4);
});
