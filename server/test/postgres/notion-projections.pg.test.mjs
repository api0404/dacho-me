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


