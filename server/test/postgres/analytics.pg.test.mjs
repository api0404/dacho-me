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
