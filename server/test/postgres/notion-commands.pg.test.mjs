import assert from "node:assert/strict";
import {test} from "node:test";
import {randomUUID} from "node:crypto";
import {disposablePostgres} from "../../scripts/fixtures/disposable-postgres.mjs";
import {seedAccount} from "./accounts.mjs";
test("Notion typed commands use canonical write receipts and reject changed intent or revoked grants",async t=>{
  const fixture=await disposablePostgres();t.after(()=>fixture.close());
  await fixture.startApp();
  const {pool}=fixture;
  await seedAccount(pool,"notion-writer",{weight:true,nutrition:true});
  await seedAccount(pool,"notion-reader",{weight:false});
  const {executeNotionCommand}=await import("../../dist/src/domains/notion/commands.js");
  const input={action:"log_weight",requestId:randomUUID(),day:"2026-01-03",kg:78};
  const first=await executeNotionCommand("notion-writer",input);
  assert.deepEqual(await executeNotionCommand("notion-writer",input),first);
  await assert.rejects(executeNotionCommand("notion-writer",{...input,kg:79}),/different details/);
  await assert.rejects(executeNotionCommand("notion-reader",input),/Body is not enabled/);
  await assert.rejects(executeNotionCommand("notion-writer",{action:"delete_weight",requestId:randomUUID(),id:first.id}),/unsupported/);
  const row=(await pool.query("SELECT id,kg,revision FROM body.weight_entries WHERE user_id='notion-writer'")).rows[0];
  assert.equal(row.kg,78);
  const correction={action:"correct_weight",requestId:randomUUID(),id:row.id,revision:row.revision,day:"2026-01-03",kg:79};
  await executeNotionCommand("notion-writer",correction);
  await assert.rejects(executeNotionCommand("notion-writer",{...correction,requestId:randomUUID(),kg:80}),/changed|revision/i);
  await pool.query("UPDATE identity.user_modules SET weight=false WHERE user_id='notion-writer'");
  await assert.rejects(executeNotionCommand("notion-writer",input),/Body is not enabled/);

  await t.test("R6 nutrition commands preserve snapshots, units, time and estimate status and enforce tenant revisions",async()=>{
    await pool.query("UPDATE identity.user_modules SET nutrition=true WHERE user_id='notion-reader'");
    const {saveFood,findEntry,setDayComplete,setGoals}=await import("../../dist/src/domains/nutrition/data.js");
    const {projectionRows}=await import("../../dist/src/domains/notion/projections.js");
    const profile={name:"Synthetic food",brand:"",category:"",notes:"",unit:"g",macros:{kcal:200,protein:10,carbs:30,fat:6},source:"Etikett"};
    const food=await saveFood("notion-writer",profile);
    const search={action:"search_nutrition_foods",requestId:randomUUID(),input:{queries:["Synthetic food"]}};
    const found=await executeNotionCommand("notion-writer",search);
    assert.equal(found.tool,"search_nutrition_foods"); assert.match(JSON.stringify(found.data),/Synthetic food/);
    assert.deepEqual(await executeNotionCommand("notion-writer",search),found);
    await assert.rejects(executeNotionCommand("notion-writer",{...search,input:{queries:["different"]}}),/different details/);
    const discovery=await executeNotionCommand("notion-writer",{action:"describe_tools",requestId:randomUUID(),input:{names:["get_nutrition"]}});
    assert.equal(discovery.data.tools[0].name,"get_nutrition");
    assert.ok(discovery.data.tools[0].inputSchema.properties.start);
    const allTools=await executeNotionCommand("notion-writer",{action:"describe_tools",requestId:randomUUID(),input:{}});
    assert.ok(allTools.data.tools.some(tool=>tool.name==="get_daily_brief"));
    assert.ok(!allTools.data.tools.some(tool=>tool.name==="start_boostcamp_sync"));
    assert.ok(!allTools.data.tools.some(tool=>tool.name==="get_digital_activity"));
    await assert.rejects(executeNotionCommand("notion-writer",{action:"get_timeseries",requestId:randomUUID(),input:{metrics:["weight"]}}),/Grant|module|scope/i);
    await assert.rejects(executeNotionCommand("notion-writer",{action:"search_nutrition_foods",requestId:randomUUID(),input:{queries:["Synthetic food"],unexpected:true}}),/Invalid tool input/);
    const { boundedInboxResult }=await import("../../dist/src/domains/notion/inbox-tools.js");
    assert.throws(()=>boundedInboxResult({text:"x".repeat(80_001)}),/size limit/);
    await assert.rejects(executeNotionCommand("notion-writer",{action:"get_places_overview",requestId:randomUUID(),input:{}}),/consent/);
    const log={action:"log_nutrition",requestId:randomUUID(),foodId:food.id,day:"2026-01-03",quantity:25,unit:"g",estimated:true,
      consumedAt:"2026-01-03T18:25:00+01:00"};
    await assert.rejects(executeNotionCommand("notion-reader",log),error=>error.status===404);
    await assert.rejects(executeNotionCommand("notion-writer",{...log,unit:"ml"}),/compatible with the food profile/);
    const saved=await Promise.all([executeNotionCommand("notion-writer",log),executeNotionCommand("notion-writer",log)]);
    assert.deepEqual(saved[0],saved[1]);
    const entryId=saved[0].id;
    const read=await executeNotionCommand("notion-writer",{action:"get_nutrition",requestId:randomUUID(),input:{start:log.day,end:log.day,includeEntries:true}});
    assert.equal(read.tool,"get_nutrition"); assert.equal(read.data.days[0].totals.kcal,50);
    assert.equal(read.data.entries[0].id,entryId); assert.equal("notes" in read.data.entries[0],false);
    const logged=await findEntry("notion-writer",entryId);
    assert.deepEqual(logged.loggedQuantity,{value:25,unit:"g",baseAmountPerUnit:1,estimated:true});
    const { bookingId: _booking, ...publicEntry } = logged;
    assert.deepEqual(saved[0].entry, publicEntry);
    assert.deepEqual(saved[0].balance, {
      day: log.day, count: 1, totals: {kcal:50,protein:2.5,carbs:7.5,fat:1.5},
      completeness: "Vollständig", confidence: "", partial: true,
      targets: {kcal:3250,protein:180,carbs:408,fat:100}, targetSource: "current_reference",
      remaining: {kcal:3200,protein:177.5,carbs:400.5,fat:98.5},
    });
    await assert.rejects(executeNotionCommand("notion-writer",{...log,quantity:26}),/different details/);
    await saveFood("notion-writer",{...profile,name:"New catalog name",macros:{...profile.macros,kcal:900}},food.id,food.revision);
    assert.equal((await findEntry("notion-writer",entryId)).macros.kcal,50);
    const correction={action:"correct_nutrition",requestId:randomUUID(),id:entryId,revision:logged.revision,quantity:50,estimated:false};
    await assert.rejects(executeNotionCommand("notion-reader",correction),error=>error.status===404);
    assert.equal((await executeNotionCommand("notion-writer",correction)).id,entryId);
    assert.equal((await executeNotionCommand("notion-writer",correction)).id,entryId);
    await assert.rejects(executeNotionCommand("notion-writer",{...correction,requestId:randomUUID()}),error=>error.status===409);
    const [projected]=await projectionRows("notion-writer","nutrition_entries","2026-01-03","2026-01-03");
    assert.equal(projected.key,entryId);
    assert.equal(projected.name,"Synthetic food");
    assert.equal(projected.fields.Calories,100);
    assert.equal(projected.fields.Estimated,false);
    assert.equal(projected.fields["Logged value"],50);
    assert.equal(projected.fields["Logged unit"],"g");
    assert.equal(projected.fields["Base amount per unit"],1);
    assert.equal(Date.parse(projected.fields["Consumed at"]),Date.parse(log.consumedAt));
    const requestId=randomUUID;
    const profile2={...profile,name:"Second food",amountPerPiece:50};
    const created2=await executeNotionCommand("notion-writer",{action:"create_food",requestId:requestId(),food:profile2});
    const second=await saveFood("notion-writer",{...profile2,name:"Second food",amountPerPiece:50},created2.foodId);
    const updated=await executeNotionCommand("notion-writer",{action:"update_food",requestId:requestId(),id:second.id,revision:second.revision,food:{...profile2,amountPerPiece:60}});
    assert.equal(updated.id,second.id);
    const batch={action:"log_nutrition_batch",requestId:requestId(),items:[{requestId:requestId(),foodId:second.id,day:log.day,quantity:2,unit:"piece"},
      {requestId:requestId(),foodId:second.id,day:log.day,quantity:0.1,unit:"kg"}]};
    const batched=await executeNotionCommand("notion-writer",batch);
    assert.deepEqual(await executeNotionCommand("notion-writer",batch),batched);
    const firstItem=await findEntry("notion-writer",batched.ids[0]);
    assert.equal(firstItem.quantity,120);
    assert.equal(firstItem.loggedQuantity.unit,"piece");
    assert.equal(firstItem.loggedQuantity.value,2);
    assert.equal((await findEntry("notion-writer",batched.ids[1])).quantity,100);
    const replaced=await executeNotionCommand("notion-writer",{action:"correct_nutrition",requestId:requestId(),id:firstItem.id,revision:firstItem.revision,
      foodId:food.id,quantity:20,unit:"g",notes:"fixture"});
    assert.equal((await findEntry("notion-writer",replaced.id)).foodId,food.id);
    for(const id of batched.ids){
      const current=await findEntry("notion-writer",id);
      const deletion={action:"delete_nutrition",requestId:requestId(),id,revision:current.revision,confirm:true};
      await executeNotionCommand("notion-writer",deletion);
      const receipt=await executeNotionCommand("notion-writer",deletion);
      assert.equal(receipt.id,id); assert.equal(receipt.deleted,true); assert.equal(receipt.balance.day,log.day);
    }
    await executeNotionCommand("notion-writer",{action:"set_nutrition_day_status",requestId:requestId(),day:log.day,complete:true});
    await executeNotionCommand("notion-writer",{action:"set_nutrition_targets",requestId:requestId(),kcal:2100,protein:150,fat:55});
    const [day]=await projectionRows("notion-writer","nutrition_days","2026-01-03","2026-01-04");
    assert.equal(day.fields["Entry count"],1);
    assert.equal(day.fields.Calories,100);
    assert.equal(day.fields["Target calories"],2100);
    assert.notEqual(day.fields.Status,"");
    assert.deepEqual(await projectionRows("notion-reader","nutrition_entries","2026-01-03","2026-01-03"),[]);
    assert.deepEqual(await executeNotionCommand("notion-writer",log),saved[0]);

    await pool.query(`
      INSERT INTO nutrition.target_history (user_id,effective_day,kcal,protein,carbs,fat)
      VALUES ('notion-writer','2026-01-01',1500,100,163,50), ('notion-writer','2026-01-04',2000,100,288,50)
    `);
    const backfill={action:"log_nutrition",requestId:requestId(),foodId:food.id,day:log.day,quantity:200,unit:"g"};
    const historical=await executeNotionCommand("notion-writer",backfill);
    assert.deepEqual(historical.balance.targets,{kcal:1500,protein:100,carbs:163,fat:50});
    assert.equal(historical.balance.targetSource,"recorded");
    assert.equal(historical.balance.count,2);
    assert.deepEqual(historical.balance.totals,{kcal:1900,protein:25,carbs:75,fat:15});
    assert.deepEqual(historical.balance.remaining,{kcal:-400,protein:75,carbs:88,fat:35});

    const { postgresWriteReceipt } = await import("../../dist/src/domains/integrations/postgres-receipt.js");
    const legacy={...backfill,requestId:requestId()};
    await postgresWriteReceipt("notion-writer","notion-command",legacy.requestId,legacy,()=>logged);
    assert.deepEqual(await executeNotionCommand("notion-writer",legacy),{id:entryId});
    assert.equal((await pool.query("SELECT 1 FROM nutrition.entries WHERE user_id='notion-writer'")).rowCount,2);
  });

  await t.test("R7 Body and Goals commands preserve zero and unknown values and roll back failed receipts",async()=>{
    await pool.query("UPDATE identity.user_modules SET weight=true WHERE user_id='notion-writer'");
    const {projectionRows}=await import("../../dist/src/domains/notion/projections.js");
    const user="notion-writer";
    const key=randomUUID();
    await pool.query(`
      CREATE FUNCTION core.fixture_reject_notion_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.request_id='${key}' THEN RAISE EXCEPTION 'fixture receipt failure'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER fixture_notion_receipt BEFORE UPDATE ON core.write_receipts FOR EACH ROW EXECUTE FUNCTION core.fixture_reject_notion_receipt();
    `);
    const measure={action:"log_body",requestId:key,day:"2026-01-03",time:"09:30",
      values:{"Waist (cm)":0,"Chest (cm)":null}};
    await assert.rejects(executeNotionCommand(user,measure),/fixture receipt failure/);
    assert.equal((await pool.query("SELECT 1 FROM core.write_receipts WHERE request_id=$1",[key])).rowCount,0);
    assert.equal((await pool.query("SELECT 1 FROM body.measurement_sessions")).rowCount,0);
    await pool.query("DROP TRIGGER fixture_notion_receipt ON core.write_receipts");
    const measured=await executeNotionCommand(user,measure);
    assert.deepEqual(await executeNotionCommand(user,measure),measured);
    const [body]=await projectionRows(user,"body","2026-01-03","2026-01-03");
    assert.equal(body.fields.Value,0);
    assert.equal(body.fields.Unit,"cm");
    const edit={action:"correct_body",requestId:randomUUID(),day:measure.day,time:null,
      id:measured.id,revision:body.fields.Revision,values:{"Chest (cm)":95}};
    await executeNotionCommand(user,edit);
    const corrected=await projectionRows(user,"body",measure.day,measure.day);
    assert.deepEqual(corrected.map(r=>[r.fields.Metric,r.fields.Value,r.fields["Measured at"]]).sort(),
      [["Chest (cm)",95,null],["Waist (cm)",0,null]]);
    const goal={action:"save_goal",requestId:randomUUID(),name:"Synthetic weight goal",
      type:"body_weight",target:77,deadline:"2026-12-31"};
    const created=await executeNotionCommand(user,goal);
    assert.deepEqual(await executeNotionCommand(user,goal),created);
    const [before]=await projectionRows(user,"goals","2026-01-01","2026-01-31");
    assert.equal(before.key,created.id);
    assert.equal(before.fields.Target,77);
    const update={...goal,requestId:randomUUID(),id:created.id,revision:before.fields.Revision,target:76};
    await executeNotionCommand(user,update);
    await assert.rejects(executeNotionCommand(user,{...update,requestId:randomUUID()}),error=>error.status===409);
    const [after]=await projectionRows(user,"goals","2026-01-01","2026-01-31");
    assert.equal(after.fields.Target,76);
    assert.equal((await pool.query("SELECT 1 FROM goals.definition_history WHERE user_id=$1 AND record_id=$2",[user,created.id])).rowCount,1);
    const milestone=await executeNotionCommand(user,{action:"save_milestone",requestId:randomUUID(),name:"Fixture milestone",deadline:"2026-12-31"});
    const [m]=await projectionRows(user,"milestones",measure.day,measure.day);
    await executeNotionCommand(user,{action:"assign_milestone",requestId:randomUUID(),id:created.id,revision:after.fields.Revision,milestone:milestone.id});
    const remove={action:"delete_milestone",requestId:randomUUID(),id:milestone.id,revision:m.fields.Revision,confirm:true};
    await assert.rejects(executeNotionCommand(user,remove),/linked goals/);
    const [assigned]=await projectionRows(user,"goals",measure.day,measure.day);
    await executeNotionCommand(user,{action:"delete_goal",requestId:randomUUID(),id:created.id,revision:assigned.fields.Revision,confirm:true});
    await executeNotionCommand(user,remove);
    const current=(await projectionRows(user,"body",measure.day,measure.day))[0];
    await executeNotionCommand(user,{action:"correct_body",requestId:randomUUID(),id:measured.id,revision:current.fields.Revision,notes:"fixture"});
    const correctedBody=(await projectionRows(user,"body",measure.day,measure.day))[0];
    await executeNotionCommand(user,{action:"delete_body",requestId:randomUUID(),id:measured.id,revision:correctedBody.fields.Revision,confirm:true});
    assert.equal((await projectionRows(user,"body",measure.day,measure.day)).length,0);
  });
});
