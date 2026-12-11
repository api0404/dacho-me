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
