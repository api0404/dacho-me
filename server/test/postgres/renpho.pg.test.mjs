import test from "node:test";
import assert from "node:assert/strict";
import { disposablePostgres } from "../../scripts/fixtures/disposable-postgres.mjs";
import { seedAccount } from "./accounts.mjs";
test("RENPHO imports owned historical measurements once and keeps deletion receipts",async t=>{
  const fixture=await disposablePostgres();t.after(()=>fixture.close());
  const {pool}=fixture;
  await seedAccount(pool,"renpho-owner",{weight:true});
  await seedAccount(pool,"renpho-other",{weight:true});
  await fixture.startApp();
  const {saveRenphoReadings}=await import("../../dist/src/domains/weight/renpho-ingest.js");
  const reading={id:"42",at:"2026-01-01T23:30:00Z",kg:78.2,metrics:{bodyfat:13.5,muscle:54}};
  const client=await pool.connect();try{
    await client.query("BEGIN");
    await client.query('UPDATE identity."user" SET calendar_timezone=$2 WHERE id=$1',["renpho-owner","Europe/Vienna"]);
    assert.deepEqual(await saveRenphoReadings(client,"renpho-owner","123",[reading]),{weights:1,composition:1,duplicates:0});
    assert.deepEqual(await saveRenphoReadings(client,"renpho-owner","123",[reading]),{weights:0,composition:0,duplicates:1});
    const rows=(await client.query("SELECT user_id,day::text,kg,source FROM body.weight_entries")).rows;
    assert.deepEqual(rows,[{user_id:"renpho-owner",day:"2026-01-02",kg:78.2,source:"RENPHO"}]);
    assert.equal((await client.query("SELECT count(*)::int AS n FROM body.measurement_values WHERE user_id='renpho-owner'")).rows[0].n,2);
    await client.query("DELETE FROM body.weight_entries WHERE user_id='renpho-owner'");
    await client.query("DELETE FROM body.measurement_sessions WHERE user_id='renpho-owner'");
    assert.equal((await saveRenphoReadings(client,"renpho-owner","123",[reading])).duplicates,1);
    assert.equal((await client.query("SELECT count(*)::int AS n FROM body.weight_entries")).rows[0].n,0);
    await client.query("ROLLBACK");
  }finally{client.release();}
});
