import assert from "node:assert/strict";
import { test } from "node:test";
import { disposablePostgres } from "../../scripts/fixtures/disposable-postgres.mjs";
import { seedAccount, signIn, host } from "./accounts.mjs";

test("Notion projection preview preserves tenant scope, module grants, dates and private fields", async t => {
  const fixture = await disposablePostgres();
  t.after(() => fixture.close());
  const {pool} = fixture;
  const app = await fixture.startApp();
  const email = await seedAccount(pool,"notion-owner",{nutrition:true,weight:true,boostcamp:true});
  await seedAccount(pool,"notion-neighbor",{nutrition:true,weight:true});
  await pool.query(`INSERT INTO body.weight_entries(user_id,id,day,recorded_at,updated_at,kg,notes,revision)
    VALUES ('notion-owner','same','2026-01-03',now(),now(),78,'private note','v1'),
           ('notion-neighbor','same','2026-01-03',now(),now(),99,'other tenant','v2')`);
  const {projectionRows} = await import("../../dist/src/domains/notion/projections.js");
  const rows=await projectionRows("notion-owner","weight","2026-01-01","2026-01-31");
  assert.equal(rows.length,1);
  assert.equal(rows[0].fields.Kilograms,78);
  assert.equal(rows[0].fields["Measured at"],null);
  assert.equal(rows[0].fields.Day,"2026-01-03");
  assert.ok(!JSON.stringify(rows).includes("private note"));
  assert.equal((await projectionRows("notion-owner","weight","2026-02-01","2026-02-28")).length,0);
  await assert.rejects(projectionRows("notion-neighbor","training_sets","2026-01-01","2026-01-31"),/source module/);
  const denied=await app.inject({method:"GET",url:"/notion-adapter",headers:{host}});
  assert.equal(denied.statusCode,401);
  const owner=(await signIn(app,email)).headers;
  const status=await app.inject({method:"GET",url:"/notion-adapter",headers:owner});
  assert.equal(status.statusCode,200);
  assert.equal(status.json().connected,false);
  assert.ok(!JSON.stringify(status.json()).includes("token_sealed"));
  await pool.query("UPDATE identity.user_modules SET weight=false WHERE user_id='notion-owner'");
  await assert.rejects(projectionRows("notion-owner","weight","2026-01-01","2026-01-31"),/source module/);

  await t.test("R7 Training and Movement projections preserve native identifiers, load semantics and missing observations",async()=>{
    const user="notion-owner", when="2026-01-03T11:00:00Z";
    const {saveWorkouts}=await import("../../dist/src/domains/training/ingest.js");
    const {inTransaction,postgresPool}=await import("../../dist/src/shared/postgres.js");
    await inTransaction(postgresPool(),client=>saveWorkouts(client,user,[{
      key:"fixture-workout",source_id:"fixture",completed:when,day:"Upper",title:"Synthetic workout",program:"Program",
      fully_mapped:true,duration_seconds:720,sets:[{exercise:"Dumbbell press",exercise_id:"press",source_name:"",
        set_id:"fixture-set",number:1,weight:21.25,reps:7,rir:0,note:"private synthetic note",seconds:null,exercise_order:1}]
    }]));
    const [session]=await projectionRows(user,"training_sessions","2026-01-03","2026-01-03");
    const [set]=await projectionRows(user,"training_sets","2026-01-03","2026-01-03");
    assert.equal(session.key,"workout:fixture");
    assert.equal(session.fields["Duration seconds"],720);
    assert.equal(set.fields["Session ID"],session.key);
    assert.equal(set.fields.Load,21.25);
    assert.equal(set.fields["Load mode"],"dumbbell");
    assert.equal(set.fields.RIR,0);
    assert.doesNotMatch(JSON.stringify(set),/private synthetic note/);
    await pool.query("INSERT INTO activity.settings(user_id,timezone) VALUES($1,'UTC')",[user]);
    await pool.query(`
      INSERT INTO activity.hourly_observations (user_id,day,start_at,steps,captured_at,high_water_at)
      VALUES ($1,'2026-01-03',$2,0,$2::timestamptz+interval '2 hours',$2::timestamptz+interval '2 hours')
    `,[user,when]);
    const days=await projectionRows(user,"movement","2026-01-03","2026-01-03");
    assert.equal(days.length,1);
    assert.equal(days[0].fields.Timezone,"UTC");
    assert.equal(days[0].fields.Steps,0);
    assert.equal(days[0].fields["Observed hours"],1);
    assert.equal(days[0].fields["Expected hours"],24);
    const hourly=await projectionRows(user,"movement_hourly","2026-01-03","2026-01-03");
    assert.equal(hourly.length,24);
    assert.equal(hourly.find(row=>row.fields.Start===when.replace("Z",".000Z"))?.fields.Steps,0);
    assert.equal(hourly.filter(row=>row.fields.Steps===null).length,23);
    await assert.rejects(projectionRows(user,"movement_hourly","2026-01-01","2026-05-01"),/90 inclusive days/);
    await assert.rejects(projectionRows("notion-neighbor","training_plan","2026-01-01","2026-01-01"),/source module/);
    assert.deepEqual(await projectionRows(user,"movement","2026-01-04","2026-01-04"),[]);
    await assert.rejects(projectionRows("notion-neighbor","movement","2026-01-03","2026-01-03"),error=>error.status===403);
  });
});


