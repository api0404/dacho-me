import assert from "node:assert/strict";
import {before,after,test} from "node:test";
import {disposablePostgres} from "../../scripts/fixtures/disposable-postgres.mjs";
import {seedAccount} from "./accounts.mjs";
let f,runs,lifecycle,db;
before(async()=>{
  f=await disposablePostgres();
  runs=await import("../../dist/src/integrations/runtime/runs.js");
  lifecycle=await import("../../dist/src/integrations/runtime/lifecycle.js");
  db=await import("../../dist/src/shared/postgres.js");
  await seedAccount(f.pool,"lifecycle-owner",{boostcamp:true});
  await f.pool.query("INSERT INTO integrations.connections(user_id,provider,credential_secret) VALUES('lifecycle-owner','boostcamp','fixture'),('lifecycle-owner','skiline','fixture')");
  await f.pool.query("INSERT INTO integrations.connections(provider,credential_secret) VALUES('mysports','fixture')");
});
after(()=>f?.close());
const tx=action=>db.inTransaction(db.postgresPool(),action);
const claim=(provider,user,opts={})=>tx(client=>runs.claimConnectionRun(client,user,provider,{trigger:"manual",leaseMs:60000,...opts}));
const context=(user,runId)=>({user,runId,trigger:"manual"});
test("shared provider scope and exclusive claims",async()=>{
  assert.throws(()=>runs.connectionId(null,"boostcamp"),/scope/);
  assert.throws(()=>runs.connectionId("lifecycle-owner","mysports"),/scope/);
  const c=await claim("boostcamp","lifecycle-owner");
  assert.equal(c.kind,"claimed");
  assert.equal((await claim("boostcamp","lifecycle-owner")).kind,"busy");
  assert.equal((await claim("boostcamp","lifecycle-owner",{reuse:true})).runId,c.runId);
  await assert.rejects(tx(client=>lifecycle.assertConnectionIdle(client,c.row.id)),/running/);
  await f.pool.query("UPDATE integrations.connections SET lease_until=now()-interval '1 second' WHERE id=$1",[c.row.id]);
  const next=await claim("boostcamp","lifecycle-owner");
  assert.equal(next.kind,"claimed");
  let executed=false;
  await assert.rejects(lifecycle.executeClaimed({id:"boostcamp",async execute(){executed=true;return {state:"success",result:1};}},context("lifecycle-owner",c.runId),null),/expired/);
  assert.equal(executed,false);
  const result=await lifecycle.executeClaimed({id:"boostcamp",async execute(ctx){
    await ctx.write(client=>client.query("UPDATE integrations.connections SET credential_secret='rotated' WHERE id=$1",[c.row.id]));
    return {state:"success",connectionState:"connected",successful:true,commit:async client=>{
      await client.query("UPDATE integrations.connections SET provider_state='{\"imported\":true}' WHERE id=$1",[c.row.id]);return {count:1};
    }};
  }},context("lifecycle-owner",next.runId),null);
  assert.deepEqual(result,{count:1});
  const {rows:[row]}=await f.pool.query("SELECT credential_secret,provider_state,running_id FROM integrations.connections WHERE id=$1",[c.row.id]);
  assert.equal(row.credential_secret,"rotated");assert.equal(row.provider_state.imported,true);assert.equal(row.running_id,null);
  assert.equal((await f.pool.query("SELECT state FROM integrations.sync_runs WHERE connection_id=$1 AND id=$2",[c.row.id,c.runId])).rows[0].state,"interrupted");
});
test("failed atomic commit rolls back; partial success preserves prior writes",async()=>{
  const c=await claim("skiline","lifecycle-owner");
  await assert.rejects(lifecycle.executeClaimed({id:"skiline",async execute(){
    return {state:"success",commit:async client=>{
      await client.query("UPDATE integrations.connections SET provider_state='{\"rolledBack\":true}' WHERE id=$1",[c.row.id]);
      throw new Error("fixture");
    }};
  }},context("lifecycle-owner",c.runId),null),/fixture/);
  const {rows:[row]}=await f.pool.query("SELECT provider_state,running_id FROM integrations.connections WHERE id=$1",[c.row.id]);
  assert.deepEqual(row.provider_state,{});assert.equal(row.running_id,null);
  assert.equal((await f.pool.query("SELECT state FROM integrations.sync_runs WHERE connection_id=$1 AND id=$2",[c.row.id,c.runId])).rows[0].state,"failed");
  const shared=await claim("mysports",null);
  await lifecycle.executeClaimed({id:"mysports",async execute(ctx){
    await ctx.write(client=>client.query("UPDATE integrations.connections SET provider_state='{\"observed\":true}' WHERE id='mysports'"));
    return {state:"partial",error:"forecast_unavailable",result:{studioId:1}};
  }},context(null,shared.runId),null);
  assert.equal((await f.pool.query("SELECT provider_state FROM integrations.connections WHERE id='mysports'")).rows[0].provider_state.observed,true);
  assert.equal((await f.pool.query("SELECT state FROM integrations.sync_runs WHERE connection_id='mysports' AND id=$1",[shared.runId])).rows[0].state,"partial");
});
