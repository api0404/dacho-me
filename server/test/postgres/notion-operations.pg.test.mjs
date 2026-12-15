import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { test } from "node:test";
import { disposablePostgres } from "../../scripts/fixtures/disposable-postgres.mjs";
import { host, seedAccount, signIn } from "./accounts.mjs";

test("Notion routes and scheduler enforce opt-in, backoff, isolation and replay after a lost acknowledgement", async t => {
  const keys = ["DACHO_NOTION_ADAPTER_ENABLED","DACHO_NOTION_COMMANDS_ENABLED","DACHO_NOTION_WEBHOOK_TOKEN","DACHO_NOTION_WEBHOOK_SOURCE_ID","DACHO_NOTION_PUBLIC_PAGES_SOURCE_ID","DACHO_NOTION_PUBLIC_PAGES_PUBLISH_SOURCE_ID"];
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
  let loseAck = false, rejectAck;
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
      const results = [...pages.values()].filter(page => page.parent.data_source_id === id && !page.in_trash)
        .filter(page => { assert.equal(body.filter.property,"Submitted"); return page.properties.Submitted.checkbox; });
      return respond({ object:"list",results,has_more:false,next_cursor:null });
    }
    if (group === "data_sources") return respond(sources.get(id));
    if (path === "/pages" && init.method === "POST") {
      const page = { object:"page",id:randomUUID(),parent:body.parent,properties:body.properties,in_trash:false };
      pages.set(page.id,page);
      return respond(page);
    }
    if (group === "pages" && pages.has(id)) {
      const page = pages.get(id);
      if (init.method === "PATCH") {
        if (body.properties?.Submitted && rejectAck?.id === id)
          return respond({code:rejectAck.code,message:"sensitive upstream message"},rejectAck.options);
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
  for(const endpoint of ["/preview","/provision","/sync","/automatic","/range","/repair","/cleanup"]) assert.equal((await post(endpoint,config)).statusCode,404);
  assert.equal((await post("/commands",{enabled:true,consent:true})).statusCode,403);
  const reading=await app.inject({method:"POST",url:"/weight/measurements",headers:owner,
    payload:{day:"2026-01-05",kg:75,booking:randomUUID()}});
  assert.equal(reading.statusCode,200,reading.body);

  process.env.DACHO_NOTION_COMMANDS_ENABLED="true";
  const enabled=await post("/commands",{enabled:true,consent:true});
  assert.equal(enabled.statusCode,200,enabled.body);
  const inbox=(await pool.query("SELECT command_source_id FROM core.notion_connections")).rows[0].command_source_id;
  const cmd = (action,input,requestId=randomUUID())=>({action,requestId,input});
  const weight = (day,kg)=>cmd("log_body_measurements",{items:[{type:"weight",requestId:randomUUID(),day,kg}]});
  const submitted=weight("2026-01-06",76);
  const row={ object:"page",id:randomUUID(),parent:{data_source_id:inbox},properties:{
    Submitted:{checkbox:true},Arguments:{rich_text:[{plain_text:JSON.stringify(submitted)}]},Result:{rich_text:[]},
    Status:{type:"select",select:null},Kind:{type:"select",select:null},Replay:{type:"checkbox",checkbox:false},Attempts:{type:"number",number:null}
  }};
  pages.set(row.id,row);
  loseAck=true;
  assert.equal((await post("/commands/poll")).statusCode,200);
  assert.equal(row.properties.Submitted.checkbox,true);
  assert.equal((await pool.query("SELECT 1 FROM body.weight_entries WHERE user_id='notion-owner'")).rowCount,2);
  loseAck=false;
  assert.equal((await post("/commands/poll")).statusCode,200);
  assert.deepEqual(JSON.parse(row.properties.Result.rich_text.map(segment=>segment.text.content).join("")).status,"success");
  assert.equal(row.properties.Submitted.checkbox,false);
  const diagnostics=await app.inject({method:"GET",url:path+"/diagnostics",headers:owner});
  assert.equal(diagnostics.statusCode,200,diagnostics.body);
  assert.equal(diagnostics.json().summary.attempts,2);
  assert.equal(diagnostics.json().summary.replays,1);
  assert.equal(diagnostics.json().summary.success,1);
  assert.equal(diagnostics.json().summary.errors,1);
  assert.equal(row.properties.Status.select.name,"Success");
  assert.equal(row.properties.Kind.select.name,"Write");
  assert.equal(row.properties.Replay.checkbox,true);
  assert.equal(row.properties.Attempts.number,2);
  assert.equal((await app.inject({method:"GET",url:path+"/diagnostics",headers:other})).statusCode,409);
  assert.equal((await pool.query("SELECT 1 FROM body.weight_entries WHERE user_id='notion-owner'")).rowCount,2);

  const { executeNotionCommand } = await import("../../dist/src/domains/notion/commands.js");
  const pageCommand = cmd("create_public_page", {page:{name:"Notion draft",bio:"",links:[],featured:[]}});
  const discovery = () => executeNotionCommand("notion-owner",cmd("describe_tools",{}));
  const readPolicy = async () => (await get(owner)).json().permissions;
  const savePolicy = async (scopes, headers=owner) => {
    const policy = await readPolicy();
    return post("/permissions",{sourceId:policy.sourceId,expectedRevision:policy.revision,scopes,consent:true},headers);
  };
  const initialPolicy = await readPolicy();
  assert.ok(!initialPolicy.selected.includes("pages:write"));
  assert.ok(!(await discovery()).data.tools.some(tool=>tool.name==="create_public_page"));
  await assert.rejects(executeNotionCommand("notion-owner",pageCommand),/Unsupported tool/);
  assert.equal((await savePolicy([...initialPolicy.selected,"journal:read"])).statusCode,403);
  assert.equal((await savePolicy([...initialPolicy.selected,"pages:read","pages:write"],other)).statusCode,409);
  const draftScopes=[...initialPolicy.selected,"pages:read","pages:write"];
  assert.equal((await savePolicy(draftScopes)).statusCode,200);
  assert.ok((await discovery()).data.tools.some(tool=>tool.name==="create_public_page"));
  await assert.rejects(executeNotionCommand("notion-other",pageCommand),/Unsupported tool/);
  const draftReceipt = await executeNotionCommand("notion-owner",pageCommand);
  const draftPage = draftReceipt.data.page;
  assert.equal(draftPage.published,false);
  assert.deepEqual(await executeNotionCommand("notion-owner",pageCommand),draftReceipt);
  const blockCommand = cmd("edit_page_blocks",{pageId:draftPage.id,expectedRevision:draftPage.revision,operations:[{kind:"add",block:{id:"section",kind:"text",text:"From Notion"}}]});
  const blockReceipt = await executeNotionCommand("notion-owner",blockCommand);
  assert.equal(blockReceipt.data.page.blocks[0].text,"From Notion");
  assert.deepEqual(await executeNotionCommand("notion-owner",blockCommand),blockReceipt);
  const publication = cmd("publish_public_page",{pageId:draftPage.id,expectedRevision:blockReceipt.data.page.revision,slug:"notion-fixture",confirm:true});
  await assert.rejects(executeNotionCommand("notion-owner",publication),/Unsupported tool/);
  assert.equal((await savePolicy([...draftScopes,"pages:publish"])).statusCode,200);
  const livePage = (await executeNotionCommand("notion-owner",publication)).data.page;
  assert.equal(livePage.url,"https://dacho.me/notion-fixture");
  const unpublished = await executeNotionCommand("notion-owner",cmd("unpublish_public_page",{pageId:livePage.id,expectedRevision:livePage.revision,confirm:true}));
  assert.equal(unpublished.data.page.url,null);
  assert.equal((await savePolicy(initialPolicy.selected)).statusCode,200);
  await assert.rejects(executeNotionCommand("notion-owner",pageCommand),/Unsupported tool/);
  assert.equal((await savePolicy(draftScopes)).statusCode,200);
  await assert.rejects(executeNotionCommand("notion-owner",pageCommand),/different details/);
  assert.equal((await savePolicy(initialPolicy.selected)).statusCode,200);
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
  assert.equal((await post("/commands/poll")).statusCode,200);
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
  assert.equal((await post("/commands/poll")).statusCode,200);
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

  // Automatic cleanup is opt-in and only trashes verified acknowledged rows.
  assert.equal((await post("/diagnostics/retention",{enabled:true,readDays:1,writeDays:1,errorDays:1})).statusCode,400);
  const receiptsBefore=(await pool.query("SELECT count(*)::int AS n FROM core.write_receipts WHERE user_id='notion-owner'")).rows[0].n;
  await pool.query("UPDATE core.notion_command_attempts SET acknowledged_at=now()-interval '2 days' WHERE page_id=ANY($1::text[]) AND acknowledged_at IS NOT NULL",[[row.id,foodRow.id]]);
  foodRow.properties.Arguments.rich_text[0].plain_text+=" ";
  assert.equal((await post("/diagnostics/retention",{enabled:true,confirm:true,readDays:1,writeDays:1,errorDays:1})).statusCode,200);
  assert.equal((await post("/commands/poll")).statusCode,200);
  assert.equal(row.in_trash,true);
  assert.notEqual(foodRow.in_trash,true);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM core.write_receipts WHERE user_id='notion-owner'")).rows[0].n,receiptsBefore);
  assert.equal((await post("/diagnostics/retention",{enabled:false})).statusCode,200);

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
  await t.test("a signed page wakeup reads only the command page before fallback", async () => {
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
      assert.equal(JSON.parse(directPage.properties.Result.rich_text.map(segment=>segment.text.content).join("")).status,"success");
      assert.ok(!calls.slice(before).some(([method,path])=>method==="POST"&&path===`/data_sources/${inbox}/query`));
    } finally {
      await stop();
    }
  });
  await t.test("a failed row does not block the batch or postpone the scheduled retry", async t => {
    const warn = t.mock.method(console, "warn", () => {});
    const makePage = () => {
      const page = {object:"page",id:randomUUID(),parent:{data_source_id:inbox},properties:{
        Name:{type:"title",title:[]}, Submitted:{type:"checkbox",checkbox:true},
        Arguments:{type:"rich_text",rich_text:[{plain_text:JSON.stringify(cmd("describe_tools",{}))}]},
        Result:{type:"rich_text",rich_text:[]}
      }};
      pages.set(page.id,page);
      return page;
    };
    const failed = makePage(), healthy = makePage();
    const submitted = page => page.properties.Submitted.checkbox;
    const state = async () => (await pool.query(`
      SELECT command_error,command_next_at,
        command_next_at>now() AND command_next_at<now()+interval '25 seconds' AS retry_soon,
        retry_not_before>now()+interval '100 seconds' AS limited
      FROM core.notion_connections`)).rows[0];
    rejectAck = {id:failed.id,code:"conflict_error",options:{status:409}};
    try {
      await pool.query("UPDATE core.notion_connections SET command_next_at=now()");
      const stop = startNotionScheduler();
      let scheduled;
      try {
        // The initial due timestamp is not the scheduled retry. Wait for the
        // poll to persist its future deadline after acknowledging healthy rows.
        for(let i=0; i<400 && (submitted(healthy) || !(await state()).retry_soon); i++)
          await new Promise(resolve=>setTimeout(resolve,30));
        assert.equal(submitted(healthy),false);
        assert.equal(submitted(failed),true);
        scheduled = await state();
        assert.equal(scheduled.command_error,null);
        assert.equal(scheduled.retry_soon,true);
        const next = makePage();
        assert.equal((await notify({...event,entity:{id:next.id,type:"page"}})).statusCode,204);
        for(let i=0; i<200 && submitted(next); i++) await new Promise(resolve=>setTimeout(resolve,30));
        assert.equal(submitted(next),false);
      } finally {
        await stop();
      }
      assert.equal((await state()).command_next_at.getTime(),scheduled.command_next_at.getTime());

      const failure = warn.mock.calls.map(call=>JSON.parse(call.arguments[0])).find(event=>event.stage==="write-result");
      assert.equal(failure.reason,"conflict_error");
      assert.equal(failure.upstreamStatus,409);
      assert.match(failure.trace,/^[0-9a-f]{12}$/);
      assert.doesNotMatch(JSON.stringify(failure),/sensitive upstream message|synthetic-notion-adapter-key|describe_tools/);

      const limited = makePage();
      rejectAck = {id:failed.id,code:"rate_limited",options:{status:429,headers:{"Retry-After":"120"}}};
      assert.equal((await post("/commands/poll")).statusCode,503);
      assert.equal(submitted(limited),true);
      assert.equal((await state()).limited,true);
      const before = calls.length;
      assert.equal((await post("/commands/poll")).statusCode,503);
      assert.equal(calls.length,before);
      await pool.query("UPDATE core.notion_connections SET retry_not_before=NULL");
      rejectAck = undefined;
      assert.equal((await post("/commands/poll")).statusCode,200);
      assert.equal(submitted(failed),false);
      assert.equal(submitted(limited),false);
    } finally {
      rejectAck = undefined;
    }
  });
  delete process.env.DACHO_NOTION_WEBHOOK_TOKEN;
  delete process.env.DACHO_NOTION_WEBHOOK_SOURCE_ID;

  await pool.query("UPDATE identity.\"user\" SET banned=true WHERE id='notion-owner'");
  await pool.query("UPDATE core.notion_connections SET command_next_at=now()");
  const beforeBan=calls.length;
  await startNotionScheduler()();
  await startNotionScheduler()();
  assert.equal(calls.length,beforeBan);
  assert.equal((await pool.query("SELECT 1 FROM core.notion_connections WHERE command_enabled")).rowCount,0);
  await pool.query("UPDATE identity.\"user\" SET banned=false WHERE id='notion-owner'");
  const disconnected=await app.inject({method:"DELETE",url:path+"/connect",headers:owner});
  assert.equal(disconnected.statusCode,200,disconnected.body);
  // Projection routes are retired, but the prior release needs these tables on rollback.
  const rollbackTables = await pool.query(`
    SELECT to_regclass('core.notion_projections')::text AS projections,
           to_regclass('core.notion_objects')::text AS objects
  `);
  assert.deepEqual(rollbackTables.rows[0], {
    projections: "core.notion_projections", objects: "core.notion_objects",
  });
  assert.equal((await pool.query("SELECT 1 FROM body.weight_entries WHERE user_id='notion-owner'")).rowCount,4);
});
