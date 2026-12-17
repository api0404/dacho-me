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
const path="/widgets/v1/nutrition";
test("widget credentials are scoped, private, expiring, and revocable",async()=>{
  assert.equal((await send("GET",path,browser)).statusCode,401);
  assert.equal((await send("POST","/widgets/tokens",denied,{label:"iPhone"})).statusCode,403);
  assert.equal((await send("POST","/widgets/tokens",{...owner,origin:"https://other.test"},{label:"iPhone"})).statusCode,403);
  const created=await send("POST","/widgets/tokens",owner,{label:"iPhone"});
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
  assert.equal(result.json().status,"empty");
  assert.equal(result.json().data.energy.consumed,0);
  assert.equal((await send("GET","/nutrition/day",authorization)).statusCode,401);
  assert.equal((await send("GET","/widgets/tokens",authorization)).statusCode,401);
  assert.equal((await send("PUT","/nutrition/goals",{...authorization,origin:browser.origin},{kcal:4200,protein:180,fat:100})).statusCode,401);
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

test("new widget scopes remain separate and enforce account module grants",async()=>{
  await fixture.pool.query("UPDATE identity.user_modules SET nutrition=true,boostcamp=true,weight=true WHERE user_id='widget-owner'");
  for(const id of ["gym-occupancy","next-workout","body-weight"]) {
    const path="/widgets/v1/"+id;
    const created=await send("POST","/widgets/tokens",owner,{label:"Test",scope:"widgets:"+id});
    assert.equal(created.statusCode,200,created.body);
    const auth={host,authorization:"Bearer "+created.json().token};
    assert.equal((await send("GET",path,auth)).statusCode,200);
    assert.equal((await send("GET","/widgets/v1/nutrition",auth)).statusCode,403);
    assert.equal((await send("GET","/widgets/download/"+id+".js",owner)).statusCode,200);
    assert.equal((await send("POST","/widgets/tokens",other,{label:"Denied",scope:"widgets:"+id})).statusCode,403);
    const module=id==="body-weight"?"weight":"boostcamp";
    await fixture.pool.query("UPDATE identity.user_modules SET "+module+"=false WHERE user_id='widget-owner'");
    assert.equal((await send("GET",path,auth)).statusCode,403);
    await fixture.pool.query("UPDATE identity.user_modules SET "+module+"=true WHERE user_id='widget-owner'");
  }
});
