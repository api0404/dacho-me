import { createHash, randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { disposablePostgres } from "../../scripts/fixtures/disposable-postgres.mjs";
import { seedAccount,signIn,host } from "./accounts.mjs";
let fixture, app, owner, other, disabled;
const endpoint="/digital-activity";
const send=(method,url,headers,payload)=>app.inject({method,url,headers,payload});
async function ok(method,url,headers,payload,status=200){const r=await send(method,url,headers,payload);assert.equal(r.statusCode,status,r.body);return r.json();}
const h=Math.floor(Date.now()/3600000)*3600000-2*3600000;
const iso=n=>new Date(n).toISOString();
const part=(stream,intervals,revision=1)=>({stream,hourStart:iso(h),observedThrough:iso(h+3600000),revision,intervals});
const window=(app="code.exe",offset=0,end=3600000)=>({start:iso(h+offset),end:iso(h+end),app});
const afk=(status="not-afk",offset=0,end=3600000)=>({start:iso(h+offset),end:iso(h+end),status});
const browser=(domain="example.com",browserApp="chrome",offset=0,end=3600000)=>({start:iso(h+offset),end:iso(h+end),browserApp,domain});
const headers=(token,extra={})=>({host,"x-forwarded-proto":"https",authorization:"Bearer "+token,...extra});
const intake=(token,partitions,extra={})=>send("POST",endpoint+"/ingest",headers(token,extra),{schemaVersion:1,partitions});
const date=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Vienna",year:"numeric",month:"2-digit",day:"2-digit"}).format(h);
const q="?from="+date+"&to="+date;
before(async()=>{
  fixture=await disposablePostgres();app=await fixture.startApp();
  for(const name of ["owner","other","disabled"]){
    await seedAccount(fixture.pool,name,{});
    if(name!=="disabled")await fixture.pool.query("UPDATE identity.user_modules SET digital_activity=true WHERE user_id=$1",[name]);
  }
  owner=(await signIn(app,"owner@example.test")).headers;other=(await signIn(app,"other@example.test")).headers;disabled=(await signIn(app,"disabled@example.test")).headers;
});
after(()=>fixture?.close());
test("Windows pairing requires browser consent and grants the credential once", async (t) => {
  const credential = randomBytes(32).toString("base64url");
  const start = endpoint + "/pairing/start";
  const details = endpoint + "/pairing/details";
  const approve = endpoint + "/pairing/approve";
  const data = { credentialHash: createHash("sha256").update(credential).digest("hex"), browserEnabled: false };
  assert.equal((await send("GET", endpoint + "/download", { host })).statusCode, 401);
  assert.equal((await send("GET", endpoint + "/download", disabled)).statusCode, 403);
  const tag="digital-activity-v1.2.1-build.42";
  const origin="https://github.com/api0404/dacho-me/releases/download/"+tag+"/";
  const fetchMock=t.mock.method(globalThis,"fetch",async (url)=>{
    assert.equal(url,"https://api.github.com/repos/api0404/dacho-me/releases?per_page=100&page=1");
    return Response.json([{tag_name:tag,draft:false,prerelease:false,assets:["DachoActivitySetup.exe","SHA256SUMS.txt"].map(name=>({name,state:"uploaded",size:100,browser_download_url:origin+name}))}]);
  });
  try {
    const download=await send("GET",endpoint+"/download",owner);
    assert.equal(download.statusCode,302);
    assert.equal(download.headers.location,origin+"DachoActivitySetup.exe");
    assert.equal(download.headers["cache-control"],"no-store");
    assert.equal((await send("GET",endpoint+"/download",owner)).statusCode,302);
    assert.equal(fetchMock.mock.callCount(),1);
  } finally { fetchMock.mock.restore(); }
  const insecure = await send("POST", start, { host, "x-forwarded-proto": "http" }, data);
  assert.equal(insecure.statusCode, 403);
  assert.equal(insecure.json().code, "https_required");
  const invalid = await send("POST", start, { host, "x-forwarded-proto": "https" }, {});
  assert.equal(invalid.statusCode, 400);
  const stale = await ok("POST", start, { host, "x-forwarded-proto": "https" }, data, 201);
  const { code } = await ok("POST", start, { host, "x-forwarded-proto": "https" }, data, 201);
  assert.equal((await send("POST", details, owner, stale)).statusCode, 404);
  assert.equal((await send("POST", details, disabled, { code })).statusCode, 403);
  assert.equal((await send("POST", endpoint + "/device-status", headers(credential))).statusCode, 401);
  assert.deepEqual(await ok("POST", details, owner, { code }), { browserEnabled: false });
  assert.equal((await send("POST", approve, owner, { code, label: "Windows Test" })).statusCode, 400);
  const input = { code, label: "Windows Test", consent: true };
  const races = await Promise.all([send("POST", approve, owner, input), send("POST", approve, other, input)]);
  assert.deepEqual(races.map(response => response.statusCode).sort(), [201,404]);
  const winner = races.findIndex(response => response.statusCode === 201);
  const browser = winner === 0 ? owner : other;
  const { id } = races[winner].json();
  assert.deepEqual(races[winner].json(), { id });
  assert.deepEqual(await ok("POST", endpoint + "/device-status", headers(credential)), { id, browserEnabled: false });
  assert.equal((await send("POST", approve, browser, input)).statusCode, 404);
  assert.equal((await send("POST", details, browser, { code })).statusCode, 404);
  await fixture.pool.query("DELETE FROM digital_activity.devices WHERE id=$1", [id]);

  const expired = await ok("POST", start, { host, "x-forwarded-proto": "https" }, data, 201);
  await fixture.pool.query("UPDATE digital_activity.pairing_requests SET expires_at=now() WHERE token_hash=$1", [data.credentialHash]);
  assert.equal((await send("POST", approve, owner, { ...input, ...expired })).statusCode, 404);
});

test("Digital Activity device scope, consent, replay, privacy, overlap and deletion",async()=>{
  assert.equal((await send("GET",endpoint+"/config",{host})).statusCode,401);
  assert.equal((await send("GET",endpoint+"/config",disabled)).statusCode,403);
  assert.equal((await send("POST",endpoint+"/devices",owner,{label:"No consent"})).statusCode,400);
  const a=await ok("POST",endpoint+"/devices",owner,{label:"Desktop",consent:true,browserEnabled:false},201);
  const b=await ok("POST",endpoint+"/devices",owner,{label:"Laptop",consent:true,browserEnabled:true},201);
  const c=await ok("POST",endpoint+"/devices",other,{label:"Other",consent:true},201);
  assert.equal((await send("POST",endpoint+"/devices/"+a.id+"/rotate",other,{})).statusCode,404);
  assert.equal((await intake(a.token,[part("window",[window()])],{host:"dacho.me"})).statusCode,404);
  assert.equal((await intake(a.token,[part("window",[window()])],{"x-forwarded-proto":"http"})).statusCode,403);
  assert.equal((await intake("invalid",[part("window",[window()])])).statusCode,401);
  assert.deepEqual(await ok("POST",endpoint+"/device-status",headers(a.token)),{id:a.id,browserEnabled:false});
  const first=[part("window",[window()]),part("afk",[afk()])];
  assert.deepEqual((await (await intake(a.token,first)).json()).results.map(x=>x.status),["accepted","accepted"]);
  assert.deepEqual((await (await intake(a.token,first)).json()).results.map(x=>x.status),["duplicate","duplicate"]);
  assert.equal((await (await intake(a.token,[part("window",[window("other.exe")])])).json()).results[0].code,"revision_conflict");
  assert.equal((await (await intake(a.token,[part("window",[{...window(),title:"must not be stored"}],2)])).json()).results[0].status,"rejected");
  assert.equal((await (await intake(a.token,[part("browser",[browser()],2)])).json()).results[0].status,"rejected");
  assert.equal((await (await intake(b.token,[part("browser",[browser("https://example.com/private")])])).json()).results[0].status,"rejected");
  assert.equal((await (await intake(b.token,[part("browser",[browser("private.local")])])).json()).results[0].status,"rejected");
  assert.deepEqual((await (await intake(b.token,[part("window",[window("chrome.exe")]),part("afk",[afk("not-afk",1800000)]),part("browser",[browser()])])).json()).results.map(x=>x.status),["accepted","accepted","accepted"]);
  assert.equal((await (await intake(c.token,[part("window",[window("unrelated.exe")])])).json()).results[0].status,"accepted");
  await ok("PUT",endpoint+"/rules",owner,[{kind:"app",pattern:"code",category:"Development test"}]);
  const report=await ok("GET",endpoint+"/overview"+q,owner);
  // The chosen hour cannot cross the Europe/Vienna date boundary.
  assert.equal(report.unique,3600000);assert.equal(report.deviceTime,5400000);assert.equal(report.unknown,1800000);
  assert.equal(report.domains[0].milliseconds,1800000);
  assert.ok(report.categories.some(x=>x.name==="Development test"));
  assert.equal(report.deviceStats.length,2);
  assert.equal((await ok("GET",endpoint+"/overview"+q+"&device="+c.id,owner)).deviceTime,0);
  assert.equal((await ok("GET",endpoint+"/overview"+q,other)).deviceTime,0);
  const archived=await ok("POST",endpoint+"/devices",owner,{label:"Archived",consent:true},201);
  assert.deepEqual((await (await intake(archived.token,[part("window",[window("archived.exe")]),part("afk",[afk()])])).json()).results.map(x=>x.status),["accepted","accepted"]);
  await ok("DELETE",endpoint+"/devices/"+archived.id,owner);
  const normal=await ok("GET",endpoint+"/overview"+q,owner);
  assert.equal(normal.deviceTime,5400000);
  assert.ok(!normal.apps.some(x=>x.name==="archived"));
  assert.ok(!normal.deviceStats.some(x=>x.id===archived.id));
  assert.ok(!normal.lanes.some(x=>x.device===archived.id));
  const historical=await ok("GET",endpoint+"/overview"+q+"&includeRevoked=true",owner);
  assert.equal(historical.deviceTime,9000000);
  assert.equal(historical.unique,3600000);
  assert.equal(historical.deviceStats.length,3);
  assert.equal((await ok("GET",endpoint+"/overview"+q+"&device="+archived.id,owner)).deviceTime,0);
  assert.equal((await ok("GET",endpoint+"/overview"+q+"&device="+archived.id+"&includeRevoked=true",owner)).deviceTime,3600000);
  assert.equal((await ok("GET",endpoint+"/overview"+q+"&device="+archived.id+"&includeRevoked=true",other)).deviceTime,0);
  assert.equal((await send("GET",endpoint+"/overview"+q+"&includeRevoked=invalid",owner)).statusCode,400);
  const exp=await ok("GET",endpoint+"/export"+q,owner);
  assert.equal(exp.intervals.length,7);assert.ok(!JSON.stringify(exp).includes(a.token));assert.ok(!JSON.stringify(exp).includes("unrelated.exe"));
  assert.equal((await (await intake(a.token,[part("window",[],2)])).json()).results[0].status,"accepted");
  assert.equal((await (await intake(a.token,[part("window",[window()])])).json()).results[0].status,"stale");
  assert.equal((await ok("GET",endpoint+"/overview"+q,owner)).deviceTime,1800000);
  await ok("PUT",endpoint+"/devices/"+b.id+"/privacy",owner,{browserEnabled:false});
  assert.equal((await (await intake(b.token,[part("browser",[browser()],2)])).json()).results[0].status,"rejected");
  const rotated=await ok("POST",endpoint+"/devices/"+a.id+"/rotate",owner,{});
  assert.equal((await intake(a.token,first)).statusCode,401);
  assert.equal((await ok("POST",endpoint+"/device-status",headers(rotated.token))).id,a.id);
  await ok("DELETE",endpoint+"/history",owner,{from:date,to:date,confirm:true});
  assert.equal((await (await intake(rotated.token,[part("window",[window()],3)])).json()).results[0].code,"deleted_range");
  assert.equal((await ok("GET",endpoint+"/overview"+q,owner)).hasObservations,false);
  assert.equal((await ok("GET",endpoint+"/overview"+q,other)).hasObservations,true);
  await fixture.pool.query("UPDATE identity.user_modules SET digital_activity=false WHERE user_id='owner'");
  assert.equal((await intake(rotated.token,first)).statusCode,403);
  await fixture.pool.query("UPDATE identity.user_modules SET digital_activity=true WHERE user_id='owner'");
  await ok("DELETE",endpoint+"/devices/"+a.id,owner);
  assert.equal((await intake(rotated.token,first)).statusCode,401);
  await fixture.pool.query('DELETE FROM identity."user" WHERE id=$1',["owner"]);
  for(const table of ["devices","partitions","intervals","deleted_ranges","category_rules","settings"]){
    assert.equal((await fixture.pool.query("SELECT 1 FROM digital_activity."+table+" WHERE user_id='owner'")).rowCount,0);
  }
  assert.equal((await fixture.pool.query("SELECT 1 FROM digital_activity.devices WHERE user_id='other'")).rowCount,1);
});

test("Digital Activity export clips to half-hour local-day boundaries",async()=>{
  const device=await ok("POST",endpoint+"/devices",other,{label:"Half-hour test",consent:true},201);
  await ok("PUT","/account/calendar",other,{timezone:"Asia/Kolkata"});
  await ok("PUT",endpoint+"/settings",other,{retentionDays:365});
  const day=new Date(Date.now()-86400000).toISOString().slice(0,10);
  const localStart=Date.parse(day+"T00:00:00+05:30");
  const hourStart=localStart-1800000;
  const sample={stream:"window",hourStart:iso(hourStart),observedThrough:iso(hourStart+3600000),revision:1,intervals:[
    {app:"excluded",start:iso(hourStart),end:iso(localStart)},
    {app:"clipped",start:iso(hourStart),end:iso(hourStart+3600000)},
  ]};
  assert.equal((await (await intake(device.token,[sample])).json()).results[0].status,"accepted");
  const result=await ok("GET",endpoint+"/export?from="+day+"&to="+day,other);
  const intervals=result.intervals.filter(i=>i.device_id===device.id);
  assert.deepEqual(intervals.map(i=>[i.app,i.start_at,i.end_at]),[["clipped",iso(localStart),iso(hourStart+3600000)]]);
});

test("Account calendar is authoritative across trackers; legacy settings cannot overwrite it",async()=>{
  await fixture.pool.query("UPDATE identity.user_modules SET places=true WHERE user_id='other'");
  const updated=await ok("PUT","/account/calendar",other,{timezone:"America/New_York"});
  assert.equal(updated.timezone,"America/New_York");
  assert.equal((await ok("GET","/account/access",other)).timezone,"America/New_York");
  assert.equal((await ok("GET",endpoint+"/config",other)).settings.timezone,"America/New_York");
  assert.equal((await ok("GET","/places/config",other)).settings.timezone,"America/New_York");
  await ok("PUT",endpoint+"/settings",other,{timezone:"Europe/Vienna",retentionDays:365});
  assert.equal((await ok("GET",endpoint+"/config",other)).settings.timezone,"America/New_York");
  assert.equal((await send("PUT","/account/calendar",other,{timezone:"not/a-zone"})).statusCode,400);
  const {calendarFor}=await import("../../dist/src/shared/calendar.js");
  const calendar=calendarFor("America/New_York");
  assert.equal(calendar.buckets("2026-03-08").size,23);
  assert.equal(calendar.buckets("2026-11-01").size,25);
});
