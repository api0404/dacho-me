import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { disposablePostgres } from "../../scripts/fixtures/disposable-postgres.mjs";
import { seedAccount, signIn, browser, host } from "./accounts.mjs";
let fixture, app, owner, other, denied;
before(async()=>{
  fixture=await disposablePostgres();
  app=await fixture.startApp();
  owner=(await signIn(app,await seedAccount(fixture.pool,"widget-owner",{nutrition:true}))).headers;
  other=(await signIn(app,await seedAccount(fixture.pool,"widget-other",{nutrition:true}))).headers;
  denied=(await signIn(app,await seedAccount(fixture.pool,"widget-denied"))).headers;
});
after(()=>fixture?.close());
const send=(method,url,headers,payload)=>app.inject({method,url,headers,payload});
const path="/widgets/v1/data/nutrition";
test("widget credentials are scoped, private, expiring, and revocable",async()=>{
  assert.equal((await send("GET",path,browser)).statusCode,401);
  assert.equal((await send("POST","/widgets/tokens",denied,{label:"iPhone",widget:"nutrition",bindings:[{key:"nutrition",source:"get_nutrition",args:{includeEntries:false,includeFrequent:false,includeFoodTotals:false},select:{day:"/days/0"}}],confirm:true})).statusCode,403);
  assert.equal((await send("POST","/widgets/tokens",{...owner,origin:"https://other.test"},{label:"iPhone",widget:"nutrition",bindings:[{key:"nutrition",source:"get_nutrition",args:{includeEntries:false,includeFrequent:false,includeFoodTotals:false},select:{day:"/days/0"}}],confirm:true})).statusCode,403);
  const created=await send("POST","/widgets/tokens",owner,{label:"iPhone",widget:"nutrition",bindings:[{key:"nutrition",source:"get_nutrition",args:{includeEntries:false,includeFrequent:false,includeFoodTotals:false},select:{day:"/days/0"}}],confirm:true});
  assert.equal(created.statusCode,200,created.body);
  const {credential,token}=created.json();
  const authorization={host,authorization:"Bearer "+token};
  const stored=(await fixture.pool.query("SELECT digest FROM identity.widget_tokens WHERE id=$1",[credential.id])).rows[0];
  assert.notEqual(stored.digest,token);
  assert.match(stored.digest,/^[a-f0-9]{64}$/);
  assert.ok(!(await send("GET","/widgets/tokens",owner)).body.includes(token));
  assert.deepEqual((await send("GET","/widgets/tokens",other)).json().credentials,[]);
  assert.equal((await send("DELETE","/widgets/tokens/"+credential.id,other)).statusCode,404);
  const result=await send("GET",path,authorization);
  assert.equal(result.statusCode,200,result.body);
  assert.equal(result.headers["cache-control"],"private, no-store");
  assert.equal(result.json().data.nutrition.day.status,"untracked");
  assert.ok(result.json().data.nutrition.day.targetValues);
  assert.equal((await send("GET","/widgets/v1/data/body-weight",authorization)).statusCode,403);
  assert.equal((await send("GET","/widgets/v1/nutrition",authorization)).statusCode,404);
  assert.equal((await send("GET","/nutrition/day",authorization)).statusCode,401);
  assert.equal((await send("GET","/widgets/tokens",authorization)).statusCode,401);
  assert.equal((await send("PUT","/nutrition/goals",{...authorization,origin:browser.origin},{kcal:4200,protein:180,fat:100})).statusCode,401);
  await fixture.pool.query('UPDATE identity."user" SET banned=true,"banExpires"=NULL WHERE id=$1',["widget-owner"]);
  assert.equal((await send("GET",path,authorization)).statusCode,403);
  await fixture.pool.query('UPDATE identity."user" SET banned=false,"emailVerified"=false WHERE id=$1',["widget-owner"]);
  assert.equal((await send("GET",path,authorization)).statusCode,403);
  await fixture.pool.query('UPDATE identity."user" SET "emailVerified"=true,banned=true,"banExpires"=now()-interval \'1 minute\' WHERE id=$1',["widget-owner"]);
  assert.equal((await send("GET",path,authorization)).statusCode,200);
  await fixture.pool.query('UPDATE identity."user" SET banned=false,"banExpires"=NULL WHERE id=$1',["widget-owner"]);
  await fixture.pool.query("UPDATE identity.user_modules SET nutrition=false WHERE user_id='widget-owner'");
  assert.equal((await send("GET",path,authorization)).statusCode,403);
  await fixture.pool.query("UPDATE identity.user_modules SET nutrition=true WHERE user_id='widget-owner'");
  await fixture.pool.query("UPDATE identity.widget_tokens SET expires_at=now()-interval '1 second' WHERE id=$1",[credential.id]);
  assert.equal((await send("GET",path,authorization)).statusCode,401);
  await fixture.pool.query("UPDATE identity.widget_tokens SET expires_at=now()+interval '1 day' WHERE id=$1",[credential.id]);
  assert.equal((await send("DELETE","/widgets/tokens/"+credential.id,owner)).statusCode,204);
  assert.equal((await send("GET",path,authorization)).statusCode,401);
  const download=await send("GET","/widgets/download/nutrition.js",owner);
  assert.equal(download.statusCode,200,download.body);
  assert.match(download.headers["content-disposition"],/attachment/);
  assert.ok(!download.body.includes(token));
});

test("active credentials remain visible and the quota allows replacement after revocation",async()=>{
  const payload={label:"New device",widget:"nutrition",bindings:[{key:"nutrition",source:"get_nutrition",args:{includeEntries:false,includeFrequent:false,includeFoodTotals:false},select:{day:"/days/0"}}],confirm:true};
  await fixture.pool.query(`INSERT INTO identity.widget_tokens(user_id,label,widget,digest,approved_bindings,created_at,revoked_at)
    SELECT 'widget-other','Fixture '||i,'nutrition',lpad(i::text,64,'0'),'[]'::jsonb,
    CASE WHEN i<=100 THEN now()-interval '1 day' ELSE now() END,
    CASE WHEN i<=100 THEN NULL ELSE now() END FROM generate_series(1,205) i`);
  const listed=(await send("GET","/widgets/tokens",other)).json().credentials;
  assert.equal(listed.filter(c=>!c.revokedAt).length,100);
  assert.equal(listed.length,200);
  assert.equal((await send("POST","/widgets/tokens",other,payload)).statusCode,409);
  assert.equal((await send("DELETE","/widgets/tokens/"+listed[0].id,other)).statusCode,204);
  const replacement=await send("POST","/widgets/tokens",other,payload);
  assert.equal(replacement.statusCode,200,replacement.body);
});
