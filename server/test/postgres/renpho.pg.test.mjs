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

  await t.test("empty sync succeeds and a later malformed response keeps its summary", async t => {
    const { connectRenpho, renphoStatus, startRenphoScheduler } = await import("../../dist/src/integrations/jobs/renpho.js");
    const { encryptRenpho } = await import("../../dist/src/integrations/providers/renpho.js");
    let history = [];
    t.mock.method(globalThis, "fetch", async url => {
      const endpoint = new URL(url).pathname;
      const body = endpoint.endsWith("/login") ? { login: { id: "123", token: "synthetic" } }
        : endpoint.endsWith("/device/count") ? { scale: [{ tableName: "measurements_info_3", userIds: ["123"] }] }
        : history;
      return Response.json({ code: 200, data: encryptRenpho(body) });
    });
    await connectRenpho("renpho-owner", { email: "owner@example.invalid", password: "synthetic", confirmOwner: true });
    await startRenphoScheduler()();
    const empty = await renphoStatus("renpho-owner");
    assert.equal(empty.state, "connected");
    assert.ok(empty.lastSuccess);
    assert.equal(empty.lastErrorMessage, null);
    assert.deepEqual(empty.summary, { weights: 0, composition: 0, duplicates: 0, received: 0 });

    history = { unexpected: [] };
    await pool.query("UPDATE integrations.connections SET next_run=now(),last_attempt=now()-interval '2 minutes' WHERE provider='renpho'");
    await startRenphoScheduler()();
    const failed = await renphoStatus("renpho-owner");
    assert.equal(failed.lastError, "invalid_response");
    assert.match(failed.lastErrorMessage, /unreadable measurement history/);
    assert.deepEqual(failed.lastSuccess, empty.lastSuccess);
    assert.deepEqual(failed.summary, empty.summary);
  });
});
