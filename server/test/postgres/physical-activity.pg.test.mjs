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
const snapshot=(accountId="a")=>model.snapshotSchema.parse({accountId,tickets:[],seasons:[{season:2025,days:["1","2"].map(id=>({id,date:"2026-01-03",resortId:"r",duration:3600,resort:{name:"Fixture"},verticalMeters:1000})),graphs:["1","2"].map(id=>({detail:{skiingDayId:id,minY:1000,maxY:2000,skiingDay:{id},graphData:[{x:3240,y:1000,time:"09:00"},{x:3270,y:0,time:"09:05"}]}}))}]});
test("Skiline import is account scoped, reconciles exact profiles and preserves graph on summary-only update",async()=>{
  await seedAccount(f.pool,"ski-owner",{boostcamp:true});await seedAccount(f.pool,"ski-other",{boostcamp:true});
  assert.equal((await saveSnapshot("ski-owner",snapshot())).added,2);
  const items=(await store.listSessions("ski-owner")).items;
  assert.equal(items.length,1);assert.equal(items[0].sourceCount,2);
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
