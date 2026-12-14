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
