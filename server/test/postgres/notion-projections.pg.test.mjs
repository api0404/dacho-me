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
});


test("Notion reconciliation uses durable identity and refuses ambiguous creates or unrelated rows", async t => {
  const fixture = await disposablePostgres();
  t.after(() => fixture.close());
  const {pool} = fixture;
  await fixture.startApp();
  await seedAccount(pool,"notion-sync",{weight:true});
  const user="notion-sync", kind="weight";
  const parent="11111111-1111-4111-8111-111111111111";
  const database="22222222-2222-4222-8222-222222222222";
  const source="33333333-3333-4333-8333-333333333333";
  const namespace="44444444-4444-4444-8444-444444444444";
  const pageId="55555555-5555-4555-8555-555555555555";
  await pool.query("INSERT INTO core.notion_connections(user_id,token_sealed,parent_id) VALUES($1,'unused-test-value',$2)",[user,parent]);
  await pool.query("INSERT INTO core.notion_projections(user_id,kind,namespace,start_day,end_day,source_id,database_id) VALUES($1,$2,$3,'2026-01-01','2026-01-31',$4,$5)",[user,kind,namespace,source,database]);
  await pool.query("INSERT INTO body.weight_entries(user_id,id,day,recorded_at,updated_at,kg,revision) VALUES($1,'reading','2026-01-03',now(),now(),78,'v1')",[user]);
  const {syncProjection}=await import("../../dist/src/domains/notion/routes.js");
  const p={kind,namespace,start_day:"2026-01-01",end_day:"2026-01-31",source_id:source,database_id:database,provision_pending:false,last_success:null,last_error:null};
  const pages=new Map();
  let creates=0,updates=0,archives=0,failCreate=false;
  const client={
    assertSchema:async(id,db,k)=>assert.deepEqual([id,db,k],[source,database,kind]),
    assertDatabaseParent:async(db,id)=>assert.deepEqual([db,id],[database,parent]),
    list:async()=>new Map(pages),
    request:async(method,path,body)=>{
      if(method==="POST"){
        creates++;
        if(failCreate)throw new Error("ambiguous create");
        assert.equal(path,"/pages");
        assert.equal(body.parent.data_source_id,source);
        const key=body.properties["Record key"].rich_text[0].text.content;
        pages.set(key,{id:pageId,properties:body.properties});
        return {id:pageId};
      }
      assert.equal(path,"/pages/"+pageId);
      const key=[...pages.keys()][0];
      if(body.in_trash){archives++;pages.delete(key);}
      else{updates++;pages.set(key,{id:pageId,properties:body.properties});}
      return {id:pageId};
    },
  };
  assert.deepEqual(await syncProjection(user,kind,client,p),{changed:1,remaining:0,total:1});
  assert.equal(creates,1);
  assert.deepEqual(await syncProjection(user,kind,client,p),{changed:0,remaining:0,total:1});
  assert.equal(creates,1);
  await pool.query("UPDATE body.weight_entries SET kg=79,revision='v2' WHERE user_id=$1",[user]);
  await syncProjection(user,kind,client,p);
  assert.equal(updates,1);
  await pool.query("DELETE FROM body.weight_entries WHERE user_id=$1",[user]);
  await syncProjection(user,kind,client,p);
  assert.equal(archives,1);
  await pool.query("INSERT INTO body.weight_entries(user_id,id,day,recorded_at,updated_at,kg,revision) VALUES($1,'reading2','2026-01-04',now(),now(),80,'v1')",[user]);
  failCreate=true;
  await assert.rejects(syncProjection(user,kind,client,p),/ambiguous create/);
  assert.equal(creates,2);
  await assert.rejects(syncProjection(user,kind,client,p),/unknown outcome/);
  assert.equal(creates,2);
  assert.equal((await pool.query("SELECT page_id FROM core.notion_objects WHERE user_id=$1 AND record_key='reading2'",[user])).rows[0].page_id,null);
});
