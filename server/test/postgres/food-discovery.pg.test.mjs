import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { disposablePostgres } from "../../scripts/fixtures/disposable-postgres.mjs";
import { seedAccount, signIn, browser } from "./accounts.mjs";

let fixture, app, owner, other, denied;
before(async () => {
  fixture = await disposablePostgres();
  app = await fixture.startApp();
  owner = (await signIn(app, await seedAccount(fixture.pool,"food-owner",{nutrition:true}))).headers;
  other = (await signIn(app, await seedAccount(fixture.pool,"food-other",{nutrition:true}))).headers;
  denied = (await signIn(app, await seedAccount(fixture.pool,"food-denied"))).headers;
  await fixture.pool.query(`
    INSERT INTO nutrition.bls_foods (code,name,english_name,search_text,release,kcal,protein,carbs,fat,nutrients)
    VALUES ('C123456','Reis roh','Rice raw','reis roh rice raw c123456','4.0 (2025)',350,7,78,1,
            '{"NA":{"value":0,"unit":"mg"},"CA":{"value":null,"unit":"mg"}}'),
           ('M123456','Quark','Curd cheese','quark curd cheese','4.0 (2025)',100,12,4,4,'{}'),
           ('C123457','Reis unbekannt','Rice unknown','reis unbekannt','4.0 (2025)',350,NULL,78,1,'{}')
  `);
});
after(()=>fixture?.close());

const path="/nutrition/foods/discovery";
const get=(headers,q,provider="bls")=>app.inject({method:"GET",url:path+"?"+new URLSearchParams({q,provider}),headers});
const post=(headers,payload)=>app.inject({method:"POST",url:path+"/import",headers,payload});

test("reference discovery is authorized, account-scoped, idempotent and preserves historical nutrition",async()=>{
  assert.equal((await get(browser,"reis")).statusCode,401);
  assert.equal((await get(denied,"reis")).statusCode,403);
  const search=await get(owner,"rice raw");
  assert.equal(search.statusCode,200,search.body);
  assert.equal(search.json().available,true);
  assert.equal(search.json().foods[0].id,"C123456");
  assert.equal((await get(owner,"Topfen")).json().foods[0].id,"M123456");
  assert.equal((await post(owner,{provider:"bls",id:"C123457",unit:"g"})).statusCode,422);
  const payload={provider:"bls",id:"C123456",unit:"g"};
  const [first,second]=await Promise.all([post(owner,payload),post(owner,payload)]);
  assert.equal(first.statusCode,200,first.body);
  assert.equal(second.statusCode,200,second.body);
  const food=first.json();
  assert.equal(food.id,second.json().id);
  assert.deepEqual(food.macros,{kcal:350,protein:7,carbs:78,fat:1});
  assert.equal((await get(owner,"rice raw")).json().foods.length,0);
  assert.equal((await get(other,"rice raw")).json().foods.length,1);
  const another=(await post(other,payload)).json();
  assert.notEqual(food.id,another.id);
  const {rows:[imported]}=await fixture.pool.query("SELECT reference_snapshot FROM nutrition.food_imports WHERE user_id='food-owner'");
  assert.equal(imported.reference_snapshot.nutrients.NA.value,0);
  assert.equal(imported.reference_snapshot.nutrients.CA.value,null);
  const booking={day:"2026-01-03",foodId:food.id,quantity:200,bookingId:randomUUID()};
  const logged=await app.inject({method:"POST",url:"/nutrition/entries",headers:owner,payload:booking});
  assert.equal(logged.statusCode,200,logged.body);
  assert.equal(logged.json().macros.kcal,700);
  await fixture.pool.query("UPDATE nutrition.bls_foods SET kcal=400 WHERE code='C123456'");
  assert.equal((await post(owner,payload)).json().macros.kcal,350);
  const day=await app.inject({method:"GET",url:"/nutrition/day?date=2026-01-03",headers:owner});
  assert.equal(day.json().entries[0].macros.kcal,700);
});

test("web logging records pieces, meal times and estimates, and corrects them later",async()=>{
  const call=(method,url,payload)=>app.inject({method,url,headers:owner,payload});
  const saved=await call("POST","/nutrition/foods",{name:"Fixture egg",brand:"",category:"",unit:"g",source:"Etikett",notes:"",
    macros:{kcal:150,protein:12,carbs:1,fat:10},amountPerPiece:60});
  assert.equal(saved.statusCode,200,saved.body);
  const food=saved.json(),bookingId=randomUUID();
  const payload={day:"2026-01-05",foodId:food.id,pieces:2,time:"08:15",estimated:true,bookingId};
  const logged=await call("POST","/nutrition/entries",payload);
  assert.equal(logged.statusCode,200,logged.body);
  const entry=logged.json();
  assert.equal(entry.quantity,120);
  assert.equal(entry.macros.kcal,180);
  assert.equal(entry.consumedAt,"2026-01-05T07:15:00.000Z");
  assert.equal(entry.quantityStatus,"Geschätzt");
  assert.deepEqual(entry.loggedQuantity,{value:2,unit:"piece",baseAmountPerUnit:60,estimated:true});
  assert.equal((await call("POST","/nutrition/entries",payload)).json().id,entry.id);
  const edit=async (revision,change)=>{
    const response=await call("PATCH","/nutrition/entries/"+entry.id,{revision,...change});
    assert.equal(response.statusCode,200,response.body);
    return response.json();
  };
  const confirmed=await edit(entry.revision,{estimated:false});
  assert.equal(confirmed.quantityStatus,"Genau");
  assert.equal(confirmed.loggedQuantity.estimated,false);
  assert.equal(confirmed.loggedQuantity.value,2);
  const moved=await edit(confirmed.revision,{day:"2026-01-04",time:null,pieces:3,estimated:false});
  assert.equal(moved.day,"2026-01-04");
  assert.equal(moved.consumedAt,null);
  assert.equal(moved.quantity,180);
  assert.equal(moved.macros.kcal,270);
  for (const change of [{time:"25:00"},{pieces:0},{pieces:"2"}])
    assert.equal((await call("PATCH","/nutrition/entries/"+entry.id,{revision:moved.revision,...change})).statusCode,400);
  assert.equal((await call("DELETE","/nutrition/entries/"+entry.id+"?revision="+moved.revision)).statusCode,204);
});

test("foods offer their usual amounts, and an unknown piece size is asked for once",async()=>{
  const call=(method,url,payload,headers=owner)=>app.inject({method,url,headers,payload});
  const read=async id=>(await call("GET","/nutrition/foods")).json().foods.find(food=>food.id===id);
  const {rows:[{today}]}=await fixture.pool.query("SELECT (now() AT TIME ZONE 'Europe/Vienna')::date::text AS today");
  const food=(await call("POST","/nutrition/foods",{name:"Fixture dates",brand:"",category:"",unit:"g",source:"Etikett",notes:"",
    macros:{kcal:300,protein:2,carbs:70,fat:0}})).json();
  assert.deepEqual([(await read(food.id)).uses,(await read(food.id)).portions],[0,[]]);
  const log=(values,bookingId=randomUUID())=>call("POST","/nutrition/entries",{day:today,foodId:food.id,bookingId,...values});
  for (const quantity of [150,40,150]) assert.equal((await log({quantity})).statusCode,200);
  assert.equal((await log({pieces:3,estimated:true})).statusCode,422,"a missing piece size is never guessed");
  assert.equal((await log({pieces:3,amountPerPiece:0})).statusCode,400);
  const booking=randomUUID(),counted={pieces:3,amountPerPiece:8,estimated:true};
  const entry=(await log(counted,booking)).json();
  assert.equal(entry.quantity,24);
  assert.deepEqual(entry.loggedQuantity,{value:3,unit:"piece",baseAmountPerUnit:8,estimated:true});
  assert.equal((await log(counted,booking)).json().id,entry.id,"a repeated request books once");
  const after=await read(food.id);
  assert.equal(after.amountPerPiece,8);
  assert.notEqual(after.revision,food.revision);
  assert.equal(after.uses,4);
  assert.deepEqual(after.portions,[{quantity:150},{pieces:3},{quantity:40}],"the most frequent amount comes first");
  const conflict=await log({pieces:3,amountPerPiece:9});
  assert.equal(conflict.statusCode,409,"a saved piece size is not replaced");
  assert.equal((await read(food.id)).amountPerPiece,8);
  await fixture.pool.query("DELETE FROM nutrition.entries WHERE user_id='food-owner' AND food_id=$1",[food.id]);
});

test("past days keep the calorie target that applied then",async()=>{
  const {rows:[{today}]}=await fixture.pool.query("SELECT (now() AT TIME ZONE 'Europe/Vienna')::date::text AS today");
  await fixture.pool.query(`INSERT INTO nutrition.target_history (user_id,effective_day,kcal,protein,carbs,fat)
    VALUES ('food-owner',$1::date-20,2000,150,200,60),('food-owner',$1::date-3,2500,160,300,70)`,[today]);
  const read=async url=>{
    const response=await app.inject({method:"GET",url,headers:owner});
    assert.equal(response.statusCode,200,response.body);
    return response.json();
  };
  const {days}=await read("/nutrition/history?days=30");
  assert.deepEqual([0,1,3,4,20,21].map(index=>days[index].targets.kcal),[3250,2500,2500,2000,2000,3250]);
  assert.equal((await read("/nutrition/day?date="+days[4].day)).targets.kcal,2000);
});

test("OFF is opt-in, caches public barcode results and requires confirmed mass or volume basis",async t=>{
  const fetch=globalThis.fetch;
  let calls=0;
  t.after(()=>{globalThis.fetch=fetch;});
  globalThis.fetch=async (url,options)=>{
    if (new URL(url).hostname!=="world.openfoodfacts.org") return fetch(url,options);
    calls++;
    assert.match(options.headers["User-Agent"],/dacho.me/);
    assert.ok(new URL(url).pathname.includes("1234567890123"));
    return Response.json({product:{code:"1234567890123",product_name:"Fixture milk",brands:"Fixture",
      last_modified_t:123,nutriments:{"energy-kcal_100g":60,proteins_100g:3.3,carbohydrates_100g:4.7,fat_100g:3.5,sodium_100g:0}}});
  };
  const lookup=await get(owner,"1234567890123","off");
  assert.equal(lookup.statusCode,200,lookup.body);
  assert.equal(lookup.json().foods[0].unit,null);
  assert.equal(calls,1);
  assert.equal((await get(other,"1234567890123","off")).statusCode,200);
  assert.equal(calls,1);
  assert.equal((await post(owner,{provider:"off",id:"1234567890123"})).statusCode,400);
  const imported=await post(owner,{provider:"off",id:"1234567890123",unit:"ml"});
  assert.equal(imported.statusCode,200,imported.body);
  assert.equal(imported.json().unit,"ml");
  assert.match(imported.json().notes,/Open Food Facts/);
  assert.equal(calls,1);
});

test("OFF text search uses the dedicated search index and keeps valid nutrient values",async t=>{
  const fetch=globalThis.fetch;
  let calls=0;
  t.after(()=>{globalThis.fetch=fetch;});
  globalThis.fetch=async (url,options)=>{
    const target=new URL(url);
    if(target.hostname!=="search.openfoodfacts.org") return fetch(url,options);
    calls++;
    assert.equal(target.pathname,"/search");
    assert.equal(target.searchParams.get("q"),"fixture yogurt");
    assert.equal(target.searchParams.get("langs"),"de,en");
    assert.match(options.headers["User-Agent"],/dacho.me/);
    return Response.json({hits:[
      {code:"5200000000001",product_name:"Fixture yogurt",brands:["Fixture"],nutriments:{"energy-kcal_100g":80,proteins_100g:10,carbohydrates_100g:5,fat_100g:2}},
      {code:"5200000000002",product_name:"No nutrition",no_nutrition_data:true,nutriments:{}}
    ]});
  };
  const lookup=await get(owner,"fixture yogurt","off");
  assert.equal(lookup.statusCode,200,lookup.body);
  assert.equal(lookup.json().foods.length,1);
  assert.deepEqual(lookup.json().foods[0].macros,{kcal:80,protein:10,carbs:5,fat:2});
  assert.equal(lookup.json().foods[0].brand,"Fixture");
  assert.equal(lookup.json().foods[0].unit,null);
  assert.equal((await get(other,"fixture yogurt","off")).statusCode,200);
  assert.equal(calls,1);
});
test("OFF uses bounded fallback on an unavailable search and distinguishes upstream rate limits",async t=>{
  const fetch=globalThis.fetch;
  const calls=[];
  t.after(()=>{globalThis.fetch=fetch;});
  globalThis.fetch=async (url,options)=>{
    const target=new URL(url);
    if(!["search.openfoodfacts.org","world.openfoodfacts.org"].includes(target.hostname)) return fetch(url,options);
    calls.push(target.hostname);
    if(target.searchParams.get("q")==="rate limited fixture") return new Response("",{status:429});
    if(target.hostname==="search.openfoodfacts.org") return new Response("",{status:503});
    return Response.json({products:[{code:"5200000000003",product_name:"Fallback food",nutriments:{"energy-kcal_100g":50,proteins_100g:0,carbohydrates_100g:12,fat_100g:0}}]});
  };
  const result=await get(owner,"fallback fixture","off");
  assert.equal(result.statusCode,200,result.body);
  assert.equal(result.json().foods[0].macros.protein,0);
  assert.deepEqual(calls,["search.openfoodfacts.org","world.openfoodfacts.org"]);
  const limited=await get(owner,"rate limited fixture","off");
  assert.equal(limited.statusCode,429,limited.body);
  assert.equal(calls.length,3,"No fallback after upstream rate limit");
});

test("food added today without a time was eaten now, also after a retry",async()=>{
  const call=(method,url,payload)=>app.inject({method,url,headers:owner,payload});
  const food=(await call("POST","/nutrition/foods",{name:"Fixture bread",brand:"",category:"",unit:"g",source:"Etikett",notes:"",
    macros:{kcal:240,protein:8,carbs:45,fat:2}})).json();
  const today=(await call("GET","/nutrition/day")).json().day;
  const book=async values=>{
    const response=await call("POST","/nutrition/entries",{day:today,foodId:food.id,quantity:100,bookingId:randomUUID(),...values});
    assert.equal(response.statusCode,200,response.body);
    return response.json();
  };
  const bookingId=randomUUID(),before=Date.now();
  const entry=await book({bookingId});
  assert.ok(Date.parse(entry.consumedAt)>=before&&Date.parse(entry.consumedAt)<=Date.now());
  assert.deepEqual(await book({bookingId}),entry,"a retry keeps the first time and adds nothing");
  assert.equal((await book({time:null})).consumedAt,null,"an unknown time can be stated");
  assert.equal((await book({day:"2026-01-06"})).consumedAt,null,"an earlier day says nothing about the time");
  const changed=await call("POST","/nutrition/entries",{day:today,foodId:food.id,quantity:100,bookingId,time:"00:00"});
  assert.equal(changed.statusCode,409,"another time is a different booking");
});
