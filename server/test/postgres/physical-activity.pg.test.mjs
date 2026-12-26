import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {before,after,test} from "node:test";
import {disposablePostgres} from "../../scripts/fixtures/disposable-postgres.mjs";
import {seedAccount} from "./accounts.mjs";
let f,store,ingest,model,manual;
const saveSnapshot=(user,value)=>{return withTransaction(f.pool,client=>ingest.saveSnapshot(client,user,value));};
async function withTransaction(pool,action){const client=await pool.connect();try{await client.query("BEGIN");const result=await action(client);await client.query("COMMIT");return result;}catch(error){await client.query("ROLLBACK");throw error;}finally{client.release();}}
before(async()=>{
  f=await disposablePostgres();
  store=await import("../../dist/src/domains/physical-activity/store.js");
  ingest=await import("../../dist/src/domains/physical-activity/skiline-ingest.js");
  model=await import("../../dist/src/integrations/providers/skiline-model.js");
  manual=await import("../../dist/src/domains/physical-activity/model.js");
});
after(()=>f?.close());
const snapshot=(accountId="a")=>model.snapshotSchema.parse({accountId,tickets:[],seasons:[{season:2025,days:["1","2"].map(id=>({id,date:"2026-01-03",resortId:"r",duration:3600,resort:{name:"Fixture",timeZoneId:"Europe/Vienna"},verticalMeters:1000})),graphs:["1","2"].map(id=>({detail:{skiingDayId:id,minY:1000,maxY:2000,skiingDay:{id},graphData:[{x:3240,y:1000,time:"09:00"},{x:3270,y:0,time:"09:05"}]}}))}]});
test("Skiline import is account scoped, reconciles exact profiles and preserves graph on summary-only update",async()=>{
  await seedAccount(f.pool,"ski-owner",{boostcamp:true});await seedAccount(f.pool,"ski-other",{boostcamp:true});
  assert.equal((await saveSnapshot("ski-owner",snapshot())).added,2);
  const items=(await store.listSessions("ski-owner")).items;
  assert.equal(items.length,1);assert.equal(items[0].sourceCount,2);
  assert.equal(items[0].intervalSource,"skiline_graph");
  assert.equal(items[0].startedAt.toISOString(),"2026-01-03T08:00:00.000Z");
  assert.equal(items[0].completedAt.toISOString(),"2026-01-03T08:05:00.000Z");
  assert.equal(items[0].durationSeconds,3600);
  const id=items[0].id;
  assert.equal((await saveSnapshot("ski-owner",snapshot())).unchanged,2);
  const partial=snapshot();partial.seasons[0].graphs=[];
  await saveSnapshot("ski-owner",partial);
  assert.equal((await store.skiDetail("ski-owner",id)).records.length,2);
  assert.ok((await store.skiDetail("ski-owner",id)).records.every(r=>r.graph));
  await assert.rejects(store.skiDetail("ski-other",id),/not found/i);
  await assert.rejects(saveSnapshot("ski-owner",snapshot("different")),/another Skiline account/);
  const input=manual.manualInput.parse({requestId:randomUUID(),sport:"Bouldering",day:"2026-01-04",durationSeconds:7200,rpe:6});
  assert.deepEqual(await store.saveManual("ski-owner",input),await store.saveManual("ski-owner",input));
  assert.equal((await store.listSessions("ski-other")).items.length,0);
});

test("Skiline discovery reconciles profiles received across separate batches",async()=>{
  await seedAccount(f.pool,"ski-batches",{boostcamp:true});
  const first=snapshot();
  first.seasons[0].graphs=first.seasons[0].graphs.slice(0,1);
  await saveSnapshot("ski-batches",first);
  assert.equal((await store.listSessions("ski-batches")).items.length,2);
  const later=snapshot();
  later.seasons[0].graphs=later.seasons[0].graphs.slice(1);
  await saveSnapshot("ski-batches",later);
  const items=(await store.listSessions("ski-batches")).items;
  assert.equal(items.length,1);
  assert.equal(items[0].sourceCount,2);
  assert.equal((await f.pool.query("SELECT count(*)::int AS n FROM skiline.days WHERE user_id='ski-batches'")).rows[0].n,2);
  const result=await saveSnapshot("ski-batches",snapshot());
  assert.equal(result.unchanged,2);
});


test("Places activity candidates are rule-driven and reject open, duplicate and out-of-range visits",async()=>{
  const {activityCandidates}=await import("../../dist/src/domains/physical-activity/place-suggestions.js");
  const start=Date.parse("2026-12-14T17:00:00Z"),end=start+7200000,now=end+600000;
  const zone={id:"zone-1",name:"Sports hall",enabled:true};
  const rule={zoneId:zone.id,sport:"Volleyball",minimumMinutes:30,maximumMinutes:240,enabled:true,activeFrom:new Date(start-1000)};
  const visit={zoneId:zone.id,deviceId:"device",start,end,open:false,method:"confirmed",reconstructed:[]};
  const run=(rules=[rule],visits=[visit],existing=[],decisions=[],current=null)=>activityCandidates(rules,[zone],visits,current,existing,decisions,"Europe/Vienna",now);
  const [candidate]=run();assert.equal(candidate.durationSeconds,7200);assert.equal(candidate.day,"2026-12-14");assert.equal(candidate.sport,"Volleyball");
  assert.equal(run([{...rule,sport:"Table tennis"}])[0].sport,"Table tennis");
  assert.equal(run([{...rule,sport:"Any custom sport"}])[0].sport,"Any custom sport");
  assert.equal(run([{...rule,enabled:false}]).length,0);
  assert.equal(run([{...rule,minimumMinutes:150}]).length,0);
  assert.equal(run([{...rule,activeFrom:new Date(start+1)}]).length,0);
  assert.equal(run([rule],[{...visit,open:true}]).length,0);
  assert.equal(run([rule],[visit],[],[],{...visit,open:true}).length,0);
  assert.equal(run([rule],[visit],[{sport:"Volleyball",day:candidate.day,startedAt:null,completedAt:null}]).length,0);
  assert.equal(run([rule],[{...visit,start:start+1000}],[],[{zoneId:zone.id,startedAt:new Date(start),completedAt:new Date(end)}]).length,0);
});


test("Personal ski annotations do not overwrite imported metrics and survive refresh",async()=>{
  await seedAccount(f.pool,"ski-annotations",{boostcamp:true});await seedAccount(f.pool,"ski-annotations-other",{boostcamp:true});
  await saveSnapshot("ski-annotations",snapshot());
  const [before]=(await store.listSessions("ski-annotations")).items;
  const input=manual.annotationInput.parse({requestId:randomUUID(),rpe:7,notes:"Tiring afternoon"});
  await assert.rejects(store.updateActivityAnnotations("ski-annotations-other",before.id,input),/not found/i);
  await store.updateActivityAnnotations("ski-annotations",before.id,input);
  const updated=snapshot();updated.seasons[0].days.forEach(day=>day.duration=5400);
  await saveSnapshot("ski-annotations",updated);
  const after=await store.getSession("ski-annotations",before.id);
  assert.equal(after.rpe,7);assert.equal(after.notes,"Tiring afternoon");assert.equal(after.durationSeconds,5400);assert.equal(after.origin,"skiline");assert.equal(after.sourceCount,2);
  assert.equal((await store.skiDetail("ski-annotations",before.id)).records.length,2);
  await store.updateActivityAnnotations("ski-annotations",before.id,{requestId:randomUUID(),rpe:null,notes:""});
  assert.equal((await store.getSession("ski-annotations",before.id)).rpe,null);
  assert.equal(manual.annotationInput.safeParse({...input,rpe:11}).success,false);
  assert.equal(manual.annotationInput.safeParse({...input,durationSeconds:60}).success,false);
});

test("Ski interval overrides are account scoped, independent of provider duration and resettable",async()=>{
  await seedAccount(f.pool,"ski-time",{boostcamp:true});
  await seedAccount(f.pool,"ski-time-other",{boostcamp:true});
  await saveSnapshot("ski-time",snapshot());
  const [before]=(await store.listSessions("ski-time")).items;
  const input=manual.annotationInput.parse({requestId:randomUUID(),rpe:7,notes:"Time correction",interval:{start:"08:30",end:"15:20",timezone:"Europe/Vienna"}});
  await assert.rejects(store.updateActivityAnnotations("ski-time-other",before.id,input),/not found/i);
  await store.updateActivityAnnotations("ski-time",before.id,input);
  const corrected=await store.getSession("ski-time",before.id);
  assert.equal(corrected.intervalSource,"manual");
  assert.equal(corrected.startedAt.toISOString(),"2026-01-03T07:30:00.000Z");
  assert.equal(corrected.completedAt.toISOString(),"2026-01-03T14:20:00.000Z");
  assert.equal(corrected.durationSeconds,3600);
  const updated=snapshot();updated.seasons[0].days.forEach(day=>day.duration=5400);
  await saveSnapshot("ski-time",updated);
  const synced=await store.getSession("ski-time",before.id);
  assert.equal(synced.startedAt.toISOString(),corrected.startedAt.toISOString());
  assert.equal(synced.completedAt.toISOString(),corrected.completedAt.toISOString());
  assert.equal(synced.durationSeconds,5400);
  assert.equal(synced.intervalSource,"manual");
  const timeline=await store.timelineSessions("ski-time","2026-01-03","2026-01-03",new Date("2026-01-03"),new Date("2026-01-04"),false,true);
  assert.equal(timeline[0].intervalSource,"manual");
  await assert.rejects(store.updateActivityAnnotations("ski-time",before.id,{...input,requestId:randomUUID(),interval:{...input.interval,start:"16:00"}}),/ordered interval/i);
  await store.updateActivityAnnotations("ski-time",before.id,{requestId:randomUUID(),rpe:7,notes:"Time correction"});
  assert.equal((await store.getSession("ski-time",before.id)).intervalSource,"manual");
  await store.updateActivityAnnotations("ski-time",before.id,{requestId:randomUUID(),rpe:7,notes:"Time correction",interval:null});
  const restored=await store.getSession("ski-time",before.id);
  assert.equal(restored.intervalSource,"skiline_graph");
  assert.equal(restored.startedAt.toISOString(),before.startedAt.toISOString());
  assert.equal(restored.durationSeconds,5400);
});

test("Graph interval inference rejects unknown zones and invalid or unordered clocks",async()=>{
  const graph=snapshot().seasons[0].graphs[0].detail;
  const read=async(g,zone)=> (await f.pool.query("SELECT * FROM skiline.graph_interval($1,'2026-01-03',$2)",[JSON.stringify(g),zone])).rows;
  assert.equal((await read(graph,"Europe/Vienna")).length,1);
  assert.equal((await read(graph,"Invalid/Zone")).length,0);
  assert.equal((await read(graph,null)).length,0);
  assert.equal((await read({...graph,graphData:graph.graphData.slice(0,1)},"Europe/Vienna")).length,0);
  assert.equal((await read({...graph,graphData:[...graph.graphData].reverse()},"Europe/Vienna")).length,0);
  assert.equal((await read({...graph,graphData:[{...graph.graphData[0],time:"08:00"},graph.graphData[1]]},"Europe/Vienna")).length,0);
});

test("Late reconciliation retains a manual interval on the surviving canonical ski session",async()=>{
  await seedAccount(f.pool,"ski-time-merge",{boostcamp:true});
  const first=snapshot(); first.seasons[0].graphs=first.seasons[0].graphs.slice(0,1);
  await saveSnapshot("ski-time-merge",first);
  const items=(await store.listSessions("ski-time-merge")).items;
  const incomplete=items.find(item=>!item.intervalSource);
  await store.updateActivityAnnotations("ski-time-merge",incomplete.id,{requestId:randomUUID(),rpe:null,notes:"",interval:{start:"08:30",end:"15:20",timezone:"Europe/Vienna"}});
  await saveSnapshot("ski-time-merge",snapshot());
  const [merged,...others]=(await store.listSessions("ski-time-merge")).items;
  assert.equal(others.length,0);
  assert.equal(merged.intervalSource,"manual");
  assert.equal(merged.startedAt.toISOString(),"2026-01-03T07:30:00.000Z");
});

test("Conflicting manual intervals are not automatically reconciled",async()=>{
  await seedAccount(f.pool,"ski-time-conflict",{boostcamp:true});
  const first=snapshot(); first.seasons[0].graphs=first.seasons[0].graphs.slice(0,1);
  await saveSnapshot("ski-time-conflict",first);
  const items=(await store.listSessions("ski-time-conflict")).items;
  for (const [i,item] of items.entries())
    await store.updateActivityAnnotations("ski-time-conflict",item.id,{requestId:randomUUID(),rpe:null,notes:"",interval:{start:i?"09:00":"08:30",end:"15:20",timezone:"Europe/Vienna"}});
  await saveSnapshot("ski-time-conflict",snapshot());
  const remaining=(await store.listSessions("ski-time-conflict")).items;
  assert.equal(remaining.length,2);
  assert.ok(remaining.every(item=>item.reviewRequired&&item.intervalSource==="manual"));
});
