import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { disposablePostgres } from "../../scripts/fixtures/disposable-postgres.mjs";
import { seedAccount, signIn } from "./accounts.mjs";
import { oauth, rpc } from "./oauth.mjs";

test("analytics catalog, paired weight data and MCP/Notion permission parity", async t => {
  const fixture = await disposablePostgres(); t.after(()=>fixture.close());
  const app=await fixture.startApp(), {pool}=fixture;
  const user="analytics-user", other="analytics-other";
  const owner=(await signIn(app,await seedAccount(pool,user,{weight:true}))).headers;
  await seedAccount(pool,other,{weight:true});
  const source=randomUUID();
  await pool.query("INSERT INTO core.notion_connections(user_id,token_sealed,parent_id,command_source_id,command_database_id,command_enabled,command_scopes,command_permission_source_id,command_permission_revision) VALUES($1,$2,$3,$4,$5,true,$6,$4,$7)",[user,"fixture-token",randomUUID(),source,randomUUID(),["body:read"],randomUUID()]);
  for(const [id,day,kg] of [["a","2026-01-01",75],["b","2026-01-02",76],["c","2026-01-03",77],["d","2026-01-04",78]])
    await pool.query("INSERT INTO body.weight_entries(user_id,id,day,recorded_at,updated_at,kg,revision) VALUES($1,$2,$3,now(),now(),$4,$5)",[user,id,day,kg,randomUUID()]);
  await pool.query("INSERT INTO body.weight_entries(user_id,id,day,recorded_at,updated_at,kg,revision) VALUES($1,'foreign','2026-01-01',now(),now(),500,$2)",[other,randomUUID()]);
  const {access_token:token}=await oauth(app).connect(owner,"body:read");
  const {executeNotionCommand}=await import("../../dist/src/domains/notion/commands.js");
  const invoke=(action,input)=>executeNotionCommand(user,{action,requestId:randomUUID(),input});
  const call=async(name,args)=>{
    const response=await rpc(app,token,"tools/call",{name,arguments:args});
    assert.equal(response.statusCode,200,response.body);
    const result=response.json().result;
    assert.ok(!result.isError && result.structuredContent,JSON.stringify(result));
    return result.structuredContent;
  };
  const catalog=await call("describe_metrics",{});
  assert.ok(catalog.items.some(m=>m.id==="body.weight"));
  assert.ok(!catalog.items.some(m=>m.id==="nutrition.calories"));
  const args={range:{start:"2026-01-01",end:"2026-01-04"},x:{metric:"body.weight"},y:{metric:"body.weight",lagDays:1},includePairs:true};
  const result=await call("correlate_metrics",args);
  assert.equal(result.pairedSamples,3);
  assert.ok(Math.abs(result.statistics.pearson.coefficient-1)<1e-12);
  assert.equal(result.pairs.items[0].x,76);
  assert.deepEqual((await invoke("correlate_metrics",args)).data,result);
  await assert.rejects(invoke("query_metrics",{range:args.range,metrics:[{metric:"nutrition.calories"}]}),/unavailable|authorized/);
  const legacy=await call("get_timeseries",{start:"2026-01-01",end:"2026-01-04",metrics:["weight"]});
  assert.deepEqual(legacy.series[0].points.map(p=>p.value),[75,76,77,78]);
});

test("prior-seven-day nutrition and explicit Journal references align with comparable training sessions", async t => {
  const fixture = await disposablePostgres(); t.after(()=>fixture.close());
  const app=await fixture.startApp(), {pool}=fixture;
  const user="analytics-cross-domain";
  const email=await seedAccount(pool,user,{boostcamp:true,nutrition:true});
  await pool.query("UPDATE identity.user_modules SET journal=true WHERE user_id=$1",[user]);
  const owner=(await signIn(app,email)).headers;
  const metric=randomUUID();
  await pool.query("INSERT INTO journal.metrics(user_id,id,name,minimum,maximum,step,revision) VALUES($1,$2,'Workout energy',0,10,1,$3)",[user,metric,randomUUID()]);
  await pool.query("INSERT INTO training.exercise_variants(user_id,series,name,aliases,mode) VALUES($1,'bench','Bench press',ARRAY['Bench press'],'barbell')",[user]);
  for(let day=1;day<=23;day++){
    const date="2026-01-"+String(day).padStart(2,"0");
    await pool.query("INSERT INTO nutrition.days(user_id,day,completeness) VALUES($1,$2,'Vollständig')",[user,date]);
    await pool.query("INSERT INTO nutrition.entries(user_id,id,day,name,kcal,protein,carbs,fat,revision) VALUES($1,$2,$3,'Fixture', $4,100,200,50,$5)",[user,"food-"+day,date,2000+100*day,randomUUID()]);
  }
  for(const [i,day] of [8,15,22].entries()){
    const date="2026-01-"+String(day).padStart(2,"0"), session="workout:"+i;
    await pool.query("INSERT INTO training.sessions(user_id,id,day,title) VALUES($1,$2,$3,'Workout')",[user,session,date]);
    await pool.query("INSERT INTO training.sets(user_id,id,source_page_id,session_id,series,load,reps,set_type) VALUES($1,$2,$2,$3,'bench',$4,1,'working')",[user,"set:"+i,session,60+10*i]);
    const entry=randomUUID();
    await pool.query("INSERT INTO journal.entries(user_id,id,effective_day,timezone,revision) VALUES($1,$2,$3,'Europe/Vienna',$4)",[user,entry,date,randomUUID()]);
    await pool.query("INSERT INTO journal.values(user_id,entry_id,metric_id,value) VALUES($1,$2,$3,$4)",[user,entry,metric,4+i]);
    await pool.query("INSERT INTO journal.references(user_id,entry_id,kind,target,timezone) VALUES($1,$2,'workout',$3,'Europe/Vienna'),($1,$2,'calendar_day',$4,'Europe/Vienna')",[user,entry,session,date]);
  }
  const {access_token:token}=await oauth(app).connect(owner,"nutrition:read training:read journal:read");
  const call=async(name,args)=>{
    const response=await rpc(app,token,"tools/call",{name,arguments:args});
    assert.equal(response.statusCode,200,response.body);
    const result=response.json().result;
    assert.ok(!result.isError && result.structuredContent,JSON.stringify(result));
    return result.structuredContent;
  };
  const common={range:{start:"2026-01-08",end:"2026-01-22"},grain:"training_session",includePairs:true};
  const y={metric:"training.estimated_1rm",filters:{exerciseVariantId:"bench"}};
  const nutrition=await call("correlate_metrics",{...common,x:{metric:"nutrition.calories",aggregation:"avg",window:{days:7,excludeCurrent:true}},y});
  assert.equal(nutrition.pairedSamples,3);
  assert.deepEqual(nutrition.pairs.items.map(p=>[p.x,p.y]),[[2400,60],[3100,70],[3800,80]]);
  const journal=await call("correlate_metrics",{...common,x:{metric:"journal.metric."+metric},y});
  assert.equal(journal.pairedSamples,3);
  assert.deepEqual(journal.pairs.items.map(p=>[p.x,p.y]),[[4,60],[5,70],[6,80]]);
  // An entry referencing multiple workouts is ambiguous, not two independent observations.
  const entry=(await pool.query("SELECT entry_id FROM journal.values WHERE user_id=$1 AND value=4",[user])).rows[0].entry_id;
  await pool.query("INSERT INTO journal.references(user_id,entry_id,kind,target,timezone) VALUES($1,$2,'workout','workout:1','Europe/Vienna')",[user,entry]);
  const corrected=await call("correlate_metrics",{...common,x:{metric:"journal.metric."+metric},y});
  assert.equal(corrected.pairedSamples,2);
});

test("digital active time at a place uses interval intersection, device union and both scopes", async t => {
  const fixture=await disposablePostgres(); t.after(()=>fixture.close());
  const app=await fixture.startApp(), {pool}=fixture;
  const user="analytics-place-digital";
  const email=await seedAccount(pool,user,{places:true});
  await pool.query("UPDATE identity.user_modules SET digital_activity=true WHERE user_id=$1",[user]);
  const owner=(await signIn(app,email)).headers;
  await pool.query("INSERT INTO places.settings(user_id,timezone) VALUES($1,'Europe/Vienna')",[user]);
  await pool.query("INSERT INTO places.devices(id,user_id,name,credential_hash,tracker,created_at) VALUES('analytics-phone',$1,'Phone','fixture','PH',now())",[user]);
  await pool.query("INSERT INTO places.zones(id,user_id,name,category,lat,lon,radius,color,icon,notes,enabled,sync,commute,waypoint_stamp,waypoint_name) VALUES('analytics-zone',$1,'Fixture home','Home',48,14,150,'#aaaaaa','home','',true,false,false,42,'Home [Fixture]')",[user]);
  for(const [stamp,transition] of [["2026-01-03T10:00:00Z","enter"],["2026-01-03T10:40:00Z","leave"]])
    await pool.query("INSERT INTO places.events(user_id,device_id,fingerprint,kind,stamp,received,lat,lon,accuracy,region,waypoint_stamp,transition) VALUES($1,'analytics-phone',$2,'transition',$3,$3,48,14,10,'Home [Fixture]',42,$2)",[user,transition,stamp]);
  // One confirming fix between the transitions.
  await pool.query("INSERT INTO places.events(user_id,device_id,fingerprint,kind,stamp,received,lat,lon,accuracy) VALUES($1,'analytics-phone','fix','location','2026-01-03T10:10:00Z','2026-01-03T10:10:00Z',48,14,10)",[user]);
  for(const [i,from,to] of [[0,"10:10","10:30"],[1,"10:20","10:50"]]){
    const id=randomUUID(), hour="2026-01-03T10:00:00Z", start="2026-01-03T"+from+":00Z",end="2026-01-03T"+to+":00Z";
    await pool.query("INSERT INTO digital_activity.devices(user_id,id,label,token_hash) VALUES($1,$2,$3,$4)",[user,id,"Device "+i,"fixture-"+id]);
    for(const stream of ["window","afk"]){
      await pool.query("INSERT INTO digital_activity.partitions(user_id,device_id,stream,hour_start,revision,payload_hash,observed_through) VALUES($1,$2,$3,$4,1,'fixture',$5)",[user,id,stream,hour,end]);
      await pool.query("INSERT INTO digital_activity.intervals(user_id,device_id,stream,hour_start,ordinal,start_at,end_at,app,afk) VALUES($1,$2,$3,$4,0,$5,$6,$7,$8)",[user,id,stream,hour,start,end,stream==="window"?"fixture-app":null,stream==="afk"?"not-afk":null]);
    }
  }
  const both=(await oauth(app).connect(owner,"digital:summary places:summary")).access_token;
  const digitalOnly=(await oauth(app).connect(owner,"digital:summary")).access_token;
  const call=async(token,name,args)=>{
    const response=await rpc(app,token,"tools/call",{name,arguments:args});
    assert.equal(response.statusCode,200,response.body);
    return response.json().result;
  };
  const input={range:{start:"2026-01-03",end:"2026-01-04"},metrics:[{metric:"digital.active_at_place_minutes",filters:{category:"Home"}},{metric:"digital.active_minutes"},{metric:"places.dwell_minutes",filters:{category:"Home"}}]};
  const result=await call(both,"query_metrics",input);
  assert.ok(!result.isError && result.structuredContent,JSON.stringify(result));
  assert.deepEqual(result.structuredContent.items.map(r=>r.points.map(p=>p.value)),[[30,40,40],[null,null,null]]);
  const hidden=await call(digitalOnly,"describe_metrics",{});
  assert.ok(!hidden.structuredContent.items.some(m=>m.id==="digital.active_at_place_minutes"));
  const denied=await call(digitalOnly,"query_metrics",{range:input.range,metrics:[input.metrics[0]]});
  assert.equal(denied.isError,true);

  // Summary grants do not silently acquire detailed history.
  const summaryTools=(await rpc(app,both,"tools/list")).json().result.tools.map(t=>t.name);
  assert.ok(!summaryTools.includes("get_places_timeline"));
  assert.ok(!summaryTools.includes("get_digital_activity_timeline"));
  const detailed=(await oauth(app).connect(owner,"digital:detail places:detail")).access_token;
  const placeOnly=(await oauth(app).connect(owner,"places:detail")).access_token;
  const day={from:"2026-01-03",to:"2026-01-03"};
  const visits=await call(detailed,"list_place_visits",day);
  assert.ok(!visits.isError,JSON.stringify(visits));
  assert.equal(visits.structuredContent.items[0].zone,"Fixture home");
  assert.equal(visits.structuredContent.items[0].durationMilliseconds,40*60_000);
  assert.ok(!("deviceId" in visits.structuredContent.items[0]));
  const timeline=await call(detailed,"get_digital_activity_timeline",{...day,state:"active"});
  assert.ok(!timeline.isError,JSON.stringify(timeline));
  assert.equal(timeline.structuredContent.items.length,1);
  assert.equal(timeline.structuredContent.items[0].durationMilliseconds,40*60_000);
  assert.ok(!("device" in timeline.structuredContent.items[0]));
  const focus=await call(detailed,"get_digital_focus_blocks",{day:day.from});
  assert.equal(focus.structuredContent.items[0].uniqueActiveMilliseconds,40*60_000);
  const joined=await call(detailed,"get_digital_activity_by_visit",{day:day.from});
  assert.ok(!joined.isError,JSON.stringify(joined));
  assert.equal(joined.structuredContent.items[0].uniqueActiveMilliseconds,30*60_000);
  assert.equal(joined.structuredContent.items[0].deviceActiveMilliseconds,40*60_000);
  const deniedJoin=await call(placeOnly,"get_digital_activity_by_visit",{day:day.from});
  assert.equal(deniedJoin.isError,true);
  const source=randomUUID();
  await pool.query("INSERT INTO core.notion_connections(user_id,token_sealed,parent_id,command_source_id,command_database_id,command_enabled,command_scopes,command_permission_source_id,command_permission_revision) VALUES($1,$2,$3,$4,$5,true,$6,$4,$7)",[user,"fixture-token",randomUUID(),source,randomUUID(),["places:detail","digital:detail"],randomUUID()]);
  const {executeNotionCommand}=await import("../../dist/src/domains/notion/commands.js");
  const receipt=await executeNotionCommand(user,{action:"get_digital_activity_by_visit",requestId:randomUUID(),input:{day:day.from}});
  assert.deepEqual(receipt.data,joined.structuredContent);
  await pool.query("UPDATE core.notion_connections SET command_scopes=ARRAY['places:summary','digital:summary'] WHERE user_id=$1",[user]);
  await assert.rejects(executeNotionCommand(user,{action:"get_digital_activity_by_visit",requestId:randomUUID(),input:{day:day.from}}),/Unsupported tool or required module or explicit sensitive read consent is not enabled/);
});
