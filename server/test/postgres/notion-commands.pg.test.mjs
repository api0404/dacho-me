import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { disposablePostgres } from "../../scripts/fixtures/disposable-postgres.mjs";
import { seedAccount, signIn } from "./accounts.mjs";
import { oauth, rpc } from "./oauth.mjs";

test("Notion and native MCP share tracker registrations, canonical writes and transport receipts", async t => {
  const fixture = await disposablePostgres(); t.after(()=>fixture.close());
  const app = await fixture.startApp(), {pool} = fixture;
  const user="notion-writer", other="notion-reader";
  const owner=(await signIn(app,await seedAccount(pool,user,{weight:true,nutrition:true}))).headers;
  await seedAccount(pool,other,{nutrition:true});
  // Exercise the real transport authorization with provisioned fixture inboxes.
  for (const id of [user, other]) {
    const source = randomUUID();
    await pool.query("INSERT INTO core.notion_connections(user_id,token_sealed,parent_id,command_source_id,command_database_id,command_enabled,command_scopes,command_permission_source_id,command_permission_revision) VALUES($1,$2,$3,$4,$5,true,$6,$4,$7)",[id,"fixture-token",randomUUID(),source,randomUUID(),["nutrition:read","nutrition:write","body:read","body:write","goals:read","goals:write"],randomUUID()]);
  }
  const {executeNotionCommand:execute}=await import("../../dist/src/domains/notion/commands.js");
  const {boundedInboxResult}=await import("../../dist/src/domains/notion/inbox-tools.js");
  const {saveFood,findEntry}=await import("../../dist/src/domains/nutrition/data.js");
  const {access_token:token}=await oauth(app).connect(owner,"nutrition:read nutrition:write body:read body:write goals:read goals:write");
  const cmd=(action,input={},requestId=randomUUID())=>({action,requestId,input});
  const invoke=(action,input)=>execute(user,cmd(action,input));
  const call=async(name,args)=>{
    const response=await rpc(app,token,"tools/call",{name,arguments:args});
    assert.equal(response.statusCode,200,response.body);
    const result=response.json().result;
    assert.ok(!result.isError && result.structuredContent,JSON.stringify(result));
    return result.structuredContent;
  };

  const discovery=await invoke("describe_tools",{});
  const listed=await rpc(app,token,"tools/list");
  assert.equal(listed.statusCode,200,listed.body);
  assert.deepEqual(discovery.data.tools.map(tool=>tool.name).sort(),listed.json().result.tools.map(tool=>tool.name).filter(name=>name!=="get_assistant_guide").sort());
  assert.ok(discovery.data.tools.some(tool=>tool.name==="log_nutrition"&&!tool.readOnly));
  assert.ok(!discovery.data.tools.some(tool=>tool.name==="get_places_overview"));
  const schemas=await invoke("describe_tools",{names:["log_nutrition","get_nutrition"]});
  assert.ok(schemas.data.tools.find(tool=>tool.name==="log_nutrition").inputSchema.properties.items);
  await assert.rejects(execute(user,{action:"log_nutrition",requestId:randomUUID(),foodId:randomUUID(),quantity:100}),/envelope/);
  await assert.rejects(invoke("log_weight",{}),/Unsupported/);
  await assert.rejects(invoke("get_places_overview",{}),/consent/);
  await assert.rejects(invoke("search_nutrition_foods",{queries:"invalid"}),/Invalid tool input/);
  const searchInputs = { queries:["absent fixture"], unexpected:true };
  assert.deepEqual((await invoke("search_nutrition_foods",searchInputs)).data, await call("search_nutrition_foods",searchInputs));
  await pool.query('UPDATE identity."user" SET "emailVerified"=false WHERE id=$1',[other]);
  await assert.rejects(execute(other,cmd("describe_tools")),/verified account/);
  await pool.query('UPDATE identity."user" SET "emailVerified"=true WHERE id=$1',[other]);
  assert.throws(()=>boundedInboxResult({text:"x".repeat(80_001)}),/size limit/);

  await t.test("Nutrition receipts, item outcomes, historical targets and cross-transport replay",async()=>{
    const profile={name:"Synthetic food",brand:"",category:"",notes:"private fixture",unit:"g",macros:{kcal:200,protein:10,carbs:30,fat:6},source:"Etikett"};
    const food=await saveFood(user,profile);
    const search=cmd("search_nutrition_foods",{queries:["Synthetic food"]});
    const found=await execute(user,search);
    assert.match(JSON.stringify(found.data),/Synthetic food/);
    assert.doesNotMatch(JSON.stringify(found.data),/private fixture/);
    assert.deepEqual(await execute(user,search),found);
    await assert.rejects(execute(user,{...search,input:{queries:["different"]}}),/different details/);
    const day="2026-01-03";
    const item={requestId:randomUUID(),foodId:food.id,day,quantity:{value:25,unit:"g",estimated:true},consumedAt:"2026-01-03T18:25:00+01:00"};
    const log=cmd("log_nutrition",{items:[item]});
    const foreign=await execute(other,log);
    assert.equal(foreign.data.results[0].ok,false);
    assert.equal(foreign.data.results[0].status,404);
    const [saved,replay]=await Promise.all([execute(user,log),execute(user,log)]);
    assert.deepEqual(saved,replay);
    const entry=saved.data.results[0].entry;
    assert.equal(saved.data.results[0].ok,true);
    assert.equal(saved.data.balances[0].totals.kcal,50);
    assert.equal(saved.data.balances[0].targetSource,"current_reference");
    assert.deepEqual((await call("log_nutrition",log.input)).results[0],saved.data.results[0]);
    assert.deepEqual((await findEntry(user,entry.id)).loggedQuantity,{value:25,unit:"g",baseAmountPerUnit:1,estimated:true});
    await assert.rejects(execute(user,{...log,input:{items:[{...item,quantity:{value:26,unit:"g"}}]}}),/different details/);
    await saveFood(user,{...profile,name:"New catalog name",macros:{...profile.macros,kcal:900}},food.id,food.revision);
    assert.equal((await findEntry(user,entry.id)).macros.kcal,50);
    const correction=cmd("correct_nutrition_entries",{items:[{action:"update",requestId:randomUUID(),entryId:entry.id,revision:entry.revision,quantity:{value:50,unit:"g"}}]});
    const changed=await execute(user,correction);
    assert.equal(changed.data.results[0].entry.macros.kcal,100);
    assert.deepEqual(await execute(user,correction),changed);
    const stale=await invoke("correct_nutrition_entries",{items:[{...correction.input.items[0],requestId:randomUUID()}]});
    assert.equal(stale.data.results[0].status,409);
    const read=await invoke("get_nutrition",{start:day,end:day,includeEntries:true});
    assert.equal(read.data.days[0].totals.kcal,100);
    assert.equal(read.data.entries[0].id,entry.id);
    assert.equal("notes" in read.data.entries[0],false);
    await pool.query("INSERT INTO nutrition.target_history (user_id,effective_day,kcal,protein,carbs,fat) VALUES ($1,'2026-01-01',1500,100,163,50)",[user]);
    const batch=cmd("log_nutrition",{day,items:[
      {requestId:randomUUID(),foodId:food.id,quantity:{value:200,unit:"g"}},
      {requestId:randomUUID(),foodId:randomUUID(),quantity:{value:10,unit:"g"}}
    ]});
    const batched=await execute(user,batch);
    assert.deepEqual(batched.data.results.map(item=>item.ok),[true,false]);
    assert.equal(batched.data.balances[0].targetSource,"recorded");
    assert.equal(batched.data.balances[0].remaining.kcal,-400);
    assert.equal(batched.data.balances[0].count,2);
    assert.deepEqual(await execute(user,batch),batched);
    const added=batched.data.results[0].entry;
    const removed=await invoke("correct_nutrition_entries",{items:[{action:"delete",requestId:randomUUID(),entryId:added.id,revision:added.revision}]});
    assert.equal(removed.data.results[0].deleted,true);
    assert.equal(removed.data.balances[0].totals.kcal,100);
    assert.deepEqual(await execute(user,log),saved);
    await pool.query("UPDATE identity.user_modules SET nutrition=false WHERE user_id=$1",[user]);
    await assert.rejects(execute(user,log),/module/);
    await pool.query("UPDATE identity.user_modules SET nutrition=true WHERE user_id=$1",[user]);
  });

  await t.test("Explicit macro refresh preserves entry identity and measurement across REST, native MCP and Notion",async()=>{
    const profile={name:"Refresh fixture",unit:"g",brand:"",category:"",notes:"",source:"Etikett",macros:{kcal:200,protein:10,carbs:30,fat:6},amountPerPiece:50};
    const food=await saveFood(user,profile);
    const day="2026-02-04";
    const logged=(await invoke("log_nutrition",{day,items:[{requestId:randomUUID(),foodId:food.id,quantity:{value:2,unit:"piece",estimated:true},consumedAt:day+"T12:30:00+01:00",notes:"Keep original notes"}]})).data.results[0].entry;
    const second=(await invoke("log_nutrition",{day,items:[{requestId:randomUUID(),foodId:food.id,quantity:{value:50,unit:"g"}}]})).data.results[0].entry;
    const updated=await saveFood(user,{...profile,amountPerPiece:75,source:"Schätzung",macros:{kcal:140,protein:8,carbs:20,fat:3}},food.id,food.revision);
    assert.equal((await findEntry(user,logged.id)).macros.kcal,200);
    const schema=(await invoke("describe_tools",{names:["correct_nutrition_entries"]})).data.tools[0].inputSchema;
    assert.equal(schema.properties.items.items.oneOf[0].properties.refreshMacros.type,"boolean");
    const correction=cmd("correct_nutrition_entries",{items:[{action:"update",requestId:randomUUID(),entryId:logged.id,revision:logged.revision,refreshMacros:true}]});
    const denied=await execute(other,correction);
    assert.equal(denied.data.results[0].status,404);
    const saved=await execute(user,correction);
    assert.equal(saved.data.results[0].ok,true);
    const entry=saved.data.results[0].entry;
    assert.deepEqual(entry.macros,{kcal:140,protein:8,carbs:20,fat:3});
    assert.equal(entry.id,logged.id);assert.equal(entry.createdAt,logged.createdAt);
    assert.equal(entry.consumedAt,logged.consumedAt);assert.equal(entry.day,day);
    assert.equal(entry.quantity,100);assert.equal(entry.quantityStatus,"Geschätzt");
    assert.deepEqual(entry.loggedQuantity,logged.loggedQuantity);
    assert.notEqual(entry.revision,logged.revision);
    const stored=await findEntry(user,logged.id);
    assert.equal(stored.notes,"Keep original notes");
    assert.equal(stored.source,"Schätzung");
    assert.equal((await findEntry(user,second.id)).macros.kcal,100);
    assert.equal(saved.data.balances[0].totals.kcal,240);
    assert.equal(saved.data.balances[0].count,2);
    assert.deepEqual(await execute(user,correction),saved);
    const native=await call("correct_nutrition_entries",correction.input);
    assert.equal(native.results[0].entry.revision,entry.revision);
    assert.deepEqual(native.results[0].entry.macros,entry.macros);
    const stale=await invoke("correct_nutrition_entries",{items:[{...correction.input.items[0],requestId:randomUUID()}]});
    assert.equal(stale.data.results[0].status,409);
    const invalid=await app.inject({method:"PATCH",url:"/nutrition/entries/"+second.id,headers:owner,payload:{revision:second.revision,refreshMacros:"true"}});
    assert.equal(invalid.statusCode,400,invalid.body);
    const rest=await app.inject({method:"PATCH",url:"/nutrition/entries/"+second.id,headers:owner,payload:{revision:second.revision,refreshMacros:true}});
    assert.equal(rest.statusCode,200,rest.body);
    assert.equal(rest.json().macros.kcal,70);
    assert.equal(rest.json().id,second.id);
    const incompatible=await saveFood(user,{...profile,unit:"ml"},food.id,updated.revision);
    assert.ok(incompatible);
    const refused=await invoke("correct_nutrition_entries",{items:[{action:"update",requestId:randomUUID(),entryId:entry.id,revision:entry.revision,refreshMacros:true}]});
    assert.equal(refused.data.results[0].status,422);
    assert.equal((await findEntry(user,entry.id)).revision,entry.revision);
  });

  await t.test("Body and goal writes share native contracts and roll back failed transport receipts",async()=>{
    const key=randomUUID();
    await pool.query("CREATE FUNCTION core.fixture_reject_notion_receipt() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.request_id='"+key+"' THEN RAISE EXCEPTION 'fixture receipt failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER fixture_notion_receipt BEFORE UPDATE ON core.write_receipts FOR EACH ROW EXECUTE FUNCTION core.fixture_reject_notion_receipt();");
    const measure=cmd("log_body_measurements",{items:[{type:"measurements",requestId:randomUUID(),day:"2026-01-03",time:"09:30",values:{"Waist (cm)":0,"Chest (cm)":null}}]},key);
    await assert.rejects(execute(user,measure),/fixture receipt failure/);
    assert.equal((await pool.query("SELECT 1 FROM core.write_receipts WHERE request_id=$1",[key])).rowCount,0);
    assert.equal((await pool.query("SELECT 1 FROM body.measurement_sessions")).rowCount,0);
    await pool.query("DROP TRIGGER fixture_notion_receipt ON core.write_receipts");
    const measured=await execute(user,measure);
    assert.deepEqual(await execute(user,measure),measured);
    const record=measured.data.results[0].measurement;
    const edited=await invoke("correct_body_measurements",{items:[{type:"measurements",requestId:randomUUID(),id:record.id,revision:record.revision,time:null,values:{"Chest (cm)":95}}]});
    assert.equal(edited.data.results[0].ok,true);
    assert.deepEqual(edited.data.results[0].measurement.values.map(row=>[row.field,row.value]).sort(),[["Chest (cm)",95],["Waist (cm)",0]]);
    const weight=await invoke("log_body_measurements",{items:[{type:"weight",requestId:randomUUID(),day:"2026-01-03",kg:78}]});
    assert.equal(weight.data.results[0].measurement.kg,78);
    const noted=weight.data.results[0].measurement;
    const annotated=await invoke("correct_body_measurements",{items:[{type:"weight",requestId:randomUUID(),id:noted.id,revision:noted.revision,notes:"After a run"}]});
    assert.equal(annotated.data.results[0].ok,true);
    assert.equal("notes" in annotated.data.results[0].measurement,false,"private notes stay out of Notion");
    assert.equal((await pool.query("SELECT notes FROM body.weight_entries WHERE id=$1",[noted.id])).rows[0].notes,"After a run");
    const saved=await invoke("save_goal",{items:[{requestId:randomUUID(),name:"Synthetic weight goal",type:"body_weight",target:77,deadline:"2026-12-31"}]});
    const goal=saved.data.results[0].goal;
    assert.ok(goal.id&&goal.revision);
    const milestone=await invoke("save_milestone",{requestId:randomUUID(),name:"Fixture milestone",deadline:"2026-12-31",goals:[{id:goal.id,revision:goal.revision}]});
    assert.equal(milestone.data.results[0].ok,true);
    const target={type:"milestone",id:milestone.data.milestone.id};
    const preview=await invoke("remove_goal_or_milestone",{target});
    assert.equal(preview.data.preview,true);
    const removed=await invoke("remove_goal_or_milestone",{target:{...target,requestId:randomUUID(),confirmation:preview.data.confirmation}});
    assert.equal(removed.data.deleted,true);
    assert.equal((await pool.query("SELECT 1 FROM goals.goals WHERE user_id=$1 AND milestone_id IS NULL",[user])).rowCount,1);
  });
});

test("Digital category rule management shares canonical state and requires explicit write consent", async t => {
  const fixture = await disposablePostgres();
  t.after(() => fixture.close());
  const app = await fixture.startApp(), { pool } = fixture;
  const user = "digital-rule-writer", other = "digital-rule-reader";
  const { executeNotionCommand: execute } = await import("../../dist/src/domains/notion/commands.js");
  const { rules, saveRules } = await import("../../dist/src/domains/digital-activity/store.js");
  for (const id of [user, other]) {
    await seedAccount(pool, id, {});
    await pool.query("UPDATE identity.user_modules SET digital_activity=true WHERE user_id=$1", [id]);
    const source = randomUUID();
    await pool.query("INSERT INTO core.notion_connections(user_id,token_sealed,parent_id,command_source_id,command_database_id,command_enabled,command_scopes,command_permission_source_id,command_permission_revision) VALUES($1,$2,$3,$4,$5,true,$6,$4,$7)", [id,"fixture-token",randomUUID(),source,randomUUID(),id===user?["digital:summary","digital:settings"]:["digital:summary"],randomUUID()]);
  }
  const cmd = (action, input = {}, requestId = randomUUID()) => ({ action, requestId, input });
  const unrelated = { kind:"app", pattern:"rainbowsix", category:"Gaming" };
  const ai = { kind:"domain", pattern:"chatgpt.com", category:"AI Interaction" };
  await saveRules(user, [unrelated]);
  const request = cmd("upsert_digital_activity_rules", { rules:[ai] });
  await assert.rejects(execute(other, request), /consent/);
  const result = await execute(user, request);
  assert.deepEqual(result.data.rules, [ai]);
  assert.equal(result.data.total, 2);
  assert.deepEqual(await rules(user), [ai, unrelated]);
  assert.ok(result.data.categories.includes("AI Interaction"));
  assert.deepEqual(await execute(user, request), result);
  assert.deepEqual(await rules(other), []);
  await assert.rejects(execute(user, cmd("upsert_digital_activity_rules", {rules:[ai,ai]})), /Duplicate/);
  const headers = (await signIn(app, user+"@example.test")).headers;
  const { access_token: token } = await oauth(app).connect(headers, "digital:summary digital:settings");
  const nativeCall = async (name, args) => {
    const response = await rpc(app, token, "tools/call", {name,arguments:args});
    assert.equal(response.statusCode, 200, response.body);
    const value = response.json().result;
    assert.ok(!value.isError && value.structuredContent, JSON.stringify(value));
    return value.structuredContent;
  };
  assert.deepEqual(await nativeCall("list_digital_activity_rules", {}), {
    rules:[ai,unrelated],categories:result.data.categories,total:2,nextOffset:null,
  });
  const changed = {...ai,category:"AI"};
  assert.deepEqual((await nativeCall("upsert_digital_activity_rules",{rules:[changed]})).rules,[changed]);
  assert.deepEqual((await execute(user,cmd("list_digital_activity_rules"))).data.rules,[changed,unrelated]);
  // The account limit is above the batch limit, and rejected writes change nothing.
  const many = Array.from({length:1000},(_,i)=>({kind:"domain",pattern:`site-${i}.example.com`,category:i%2?"Odd":"Even"}));
  await saveRules(user, many.slice(0,950));
  await assert.rejects(execute(user,cmd("upsert_digital_activity_rules",{rules:many.slice(0,101)})));
  await assert.rejects(execute(user,cmd("upsert_digital_activity_rules",{rules:[...many.slice(950),unrelated]})),/limit of 1000/);
  assert.equal((await rules(user)).length,950);
  assert.equal((await nativeCall("upsert_digital_activity_rules",{rules:many.slice(950)})).total,1000);
  const last = await nativeCall("list_digital_activity_rules",{category:"Odd",offset:400});
  assert.equal(last.rules.length,100);
  assert.equal(last.total,500);
  assert.equal(last.nextOffset,null);
  assert.ok(last.categories.includes("Even"));
  const saved = await app.inject({method:"PUT",url:"/digital-activity/rules",headers,payload:many});
  assert.equal(saved.statusCode,200,saved.body);
  await saveRules(user,[changed,unrelated]);
  await pool.query("UPDATE core.notion_connections SET command_scopes=ARRAY['digital:summary'] WHERE user_id=$1",[user]);
  await assert.rejects(execute(user,request),/consent/);
});


test("Configuration tools require explicit consent, share device revisions and preserve other account/device state", async t => {
  const fixture = await disposablePostgres(); t.after(()=>fixture.close());
  const app = await fixture.startApp(), {pool} = fixture;
  const user="configuration-owner", other="configuration-other";
  const owner=(await signIn(app,await seedAccount(pool,user,{boostcamp:true,places:true}))).headers;
  await seedAccount(pool,other,{boostcamp:true,places:true});
  const scopes=["physical-activity:settings","places:settings","workspace:settings","occupancy:settings","account:settings","training:settings","integrations:read"];
  const { defaultNotionScopes, connectionPermissions }=await import("../../dist/src/domains/notion/permissions.js");
  for(const scope of scopes)assert.ok(!defaultNotionScopes.includes(scope));
  for (const id of [user,other]) {
    const source=randomUUID();
    await pool.query("INSERT INTO core.notion_connections(user_id,token_sealed,parent_id,command_source_id,command_database_id,command_enabled,command_scopes,command_permission_source_id,command_permission_revision) VALUES($1,$2,$3,$4,$5,true,$6,$4,$7)",[id,"fixture-token",randomUUID(),source,randomUUID(),id===user?scopes:[],randomUUID()]);
  }
  const { executeNotionCommand:execute }=await import("../../dist/src/domains/notion/commands.js");
  const { saveWorkspaceDevice, workspaceDevice, homeLayout }=await import("../../dist/src/domains/identity/workspace.js");
  const cmd=(action,input={})=>({action,requestId:randomUUID(),input});
  const { access_token:token }=await oauth(app).connect(owner,scopes.join(" "));
  const native=async(name,args={})=>{
    const response=await rpc(app,token,"tools/call",{name,arguments:args});
    assert.equal(response.statusCode,200,response.body);
    const value=response.json().result;
    assert.ok(!value.isError&&value.structuredContent,JSON.stringify(value));
    return value.structuredContent;
  };
  const ids=[randomUUID(),randomUUID()], card={id:"nutrition",type:"nutrition",label:"Nutrition",width:"full",visible:true};
  const phone=await saveWorkspaceDevice(user,ids[0],{expectedRevision:null,label:"Phone",kind:"mobile",layout:[card]});
  const desktop=await saveWorkspaceDevice(user,ids[1],{expectedRevision:null,label:"Desktop",kind:"desktop",layout:[{...card,width:"half"}]});
  await saveWorkspaceDevice(other,ids[0],{expectedRevision:null,label:"Other account",kind:"mobile",layout:[card]});
  assert.equal((await native("list_workspace_devices")).devices.length,2);
  assert.equal((await execute(user,cmd("get_home_layout",{deviceId:ids[0]}))).data.device.label,"Phone");
  await assert.rejects(execute(other,cmd("get_home_layout",{deviceId:ids[0]})),/consent/);
  const changed=await native("update_home_layout",{deviceId:ids[0],expectedRevision:phone.device.revision,layout:[{...card,visible:false}]});
  assert.equal(changed.device.layout[0].visible,false);
  assert.equal((await workspaceDevice(user,ids[1])).device.revision,desktop.device.revision);
  assert.equal((await workspaceDevice(other,ids[0])).device.layout[0].visible,true);
  await assert.rejects(saveWorkspaceDevice(user,ids[0],{expectedRevision:phone.device.revision,layout:[card]}),/changed/);
  assert.equal(homeLayout.safeParse([card,card]).success,false);
  const create=cmd("create_place_zone",{zone:{name:"Sports hall",category:"Sport fixture",lat:48.2,lon:14.5,radius:100,color:"#336699",icon:"training",notes:"",enabled:true,sync:false,commute:false}});
  await native("save_place_category",{name:"Sport fixture"});
  const zone=(await execute(user,create)).data.zone;
  assert.equal((await execute(user,create)).data.zone.id,zone.id);
  const rule={zoneId:zone.id,sport:"Volleyball",minimumMinutes:30,maximumMinutes:180,enabled:true};
  await native("upsert_place_activity_rule",{rule});
  assert.equal((await execute(user,cmd("list_place_activity_rules"))).data.rules[0].sport,"Volleyball");
  await native("delete_place_activity_rule",{zoneId:zone.id});
  assert.equal((await native("list_place_activity_rules")).rules.length,0);
  assert.equal((await native("set_occupancy_preferences",{unit:"percent"})).display.capacity,25);
  assert.equal((await execute(user,cmd("set_preferred_bedtime",{bedtime:"22:30"}))).data.bedtime,"22:30");
  assert.equal((await native("get_occupancy_preferences")).bedtime,"22:30");
  assert.ok((await native("list_integrations")).items.some(item=>item.provider==="skiline"));
  // Both feature grants are required in addition to the explicit tool scope.
  await pool.query("UPDATE identity.user_modules SET places=false WHERE user_id=$1",[user]);
  const denied=await rpc(app,token,"tools/call",{name:"list_place_activity_rules",arguments:{}});
  assert.equal(denied.json().result.isError,true);
  const legacy={command_source_id:"x",command_scopes:null,command_permission_source_id:null,command_permission_revision:null};
  assert.ok(!connectionPermissions(legacy,{places:true,boostcamp:true}).selected.includes("workspace:settings"));
});
