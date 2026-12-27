import assert from "node:assert/strict";
import { chromium } from "playwright";
const browser=await chromium.launch();
const context=await browser.newContext({viewport:{width:1280,height:900}});
const page=await context.newPage();
const base=process.env.FRONTEND_TEST_URL||"http://127.0.0.1:8097";
const user={id:"synthetic-digital",name:"Synthetic owner",email:"digital@example.test",role:"user"};
let granted=true,devices=[],rules=[],token="fixture-token",requests=0, signedIn=true;
const pairingCode="a".repeat(35)+"TEST_123";
const day=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Vienna",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
const start=Date.parse(day+"T00:00:00Z");
const deviceId="12345678-1234-4234-8234-123456789abc";
const payload=(selected=devices)=>({from:day,to:day,timezone:"Europe/Vienna",day,start,end:start+12*3600000,calendarEnd:start+24*3600000,
  unique:3620000,deviceTime:3620000,estimatedUnique:3740000,inferredDeviceTime:120000,foregroundDeviceTime:3740000,afk:1800000,unknown:125000,sessions:1,switches:0,hasObservations:selected.length>0,lanesTruncated:false,
  daily:[{day,start,end:start+12*3600000,calendarEnd:start+24*3600000,unique:3620000,deviceTime:3620000,estimatedUnique:3740000,inferredDeviceTime:120000,afk:1800000,unknown:125000,sessions:1,switches:0}],
  apps:[{name:"code",milliseconds:3600000},{name:"brave",milliseconds:20000}],domains:[{name:"example.com",milliseconds:20000}],categories:[{name:"Development",milliseconds:3600000},{name:"Browser",milliseconds:20000}],
  inferredApps:[{name:"rainbowsix",milliseconds:120000}],inferredDomains:[],inferredCategories:[{name:"Gaming",milliseconds:120000}],
  deviceStats:selected.map(d=>({id:d.id,label:d.label,active:3620000,afk:1800000,ambiguous:125000,inferredDeviceTime:120000,unobserved:37655000,coverage:5545000/43200000})),
  lanes:selected.flatMap(d=>[
    {device:d.id,start:start+3600000,end:start+7200000,state:"active",app:"code",domain:null},
    {device:d.id,start:start+7200000,end:start+7205000,state:"unknown",app:null,domain:null,reason:"window_missing"},
    {device:d.id,start:start+8000000,end:start+8120000,state:"unknown",app:"rainbowsix",domain:null,reason:"afk_conflict",inferred:true},
    {device:d.id,start:start+10800000,end:start+10812000,state:"active",app:"brave",domain:"example.com"},
    {device:d.id,start:start+10812000,end:start+10820000,state:"active",app:"brave",domain:"example.com"}
  ])});
const errors=[];page.on("pageerror",error=>errors.push(error.message));
await page.route("**/auth/get-session",route=>route.fulfill({json:signedIn ? {user} : null}));
await page.route("**/auth/sign-in/email",route=>{signedIn=true;return route.fulfill({json:{user}});});
await page.route("**/api/**",route=>{
  const req=route.request(),url=new URL(req.url()),path=url.pathname,json=value=>route.fulfill({json:value});
  if(path==="/api/account/access")return json({modules:{files:false,nutrition:false,weight:false,boostcamp:false,places:false,digital_activity:granted}});
  if(path==="/api/digital-activity/config")return json({settings:{timezone:"Europe/Vienna",retentionDays:365},devices,rules});
  if(path==="/api/digital-activity/overview"){requests++;return json(payload(devices.filter(d=>(url.searchParams.get("includeRevoked")==="true"||!d.revokedAt)&&(!url.searchParams.get("device")||url.searchParams.get("device")===d.id))));}
  if(path==="/api/digital-activity/pairing/details"){
    assert.deepEqual(req.postDataJSON(),{code:pairingCode});
    return json({browserEnabled:false});
  }
  if(path==="/api/digital-activity/pairing/approve"){
    const input=req.postDataJSON();assert.deepEqual(input,{code:pairingCode,label:"Desktop",consent:true});
    devices.push({id:deviceId,label:input.label,browserEnabled:false,createdAt:new Date().toISOString(),revokedAt:null,lastContactAt:null,lastSuccessAt:null,agentVersion:null,sourceVersion:null});
    return json({id:deviceId});
  }
  if(path==="/api/digital-activity/devices/"+deviceId+"/privacy"){
    devices[0].browserEnabled=req.postDataJSON().browserEnabled;return json({browserEnabled:devices[0].browserEnabled});
  }
  if(path==="/api/digital-activity/devices/"+deviceId+"/rotate"){token="rotated-fixture-token";return json({id:deviceId,token});}
  if(path==="/api/digital-activity/devices/"+deviceId&&req.method()==="DELETE"){devices[0].revokedAt=new Date().toISOString();return json({revoked:true});}
  if(path==="/api/digital-activity/rules"&&req.method()==="PUT"){rules=req.postDataJSON();return json(rules);}
  if(path==="/api/digital-activity/settings")return json({timezone:"Europe/Vienna",retentionDays:365});
  return json({});
});
try {
  await page.goto(base+"/more?view=digital-activity");
  await page.getByRole("heading",{name:"No enrolled devices",exact:true}).waitFor();
  const download=page.getByRole("link",{name:"Download Client for this Device",exact:true});
  assert.equal(await download.getAttribute("href"),"/api/digital-activity/download");
  assert.equal(await download.getAttribute("download"),"DachoActivitySetup.exe");
  signedIn=false;
  await page.goto(base+"/sign-in#pair:"+pairingCode);
  await page.getByLabel("Email",{exact:true}).fill(user.email);
  await page.getByLabel("Password",{exact:true}).fill("synthetic-browser-password");
  await page.getByRole("button",{name:"Sign in",exact:true}).click();
  await page.getByRole("heading",{name:"Pair Windows client",exact:true}).waitFor();
  await page.getByText("TEST_123",{exact:true}).waitFor();
  const pair=page.getByRole("button",{name:"Pair this device",exact:true});
  assert.equal(await pair.isDisabled(),true);
  await page.getByLabel("Device name",{exact:true}).fill("Desktop");
  await page.getByLabel("The code matches and I authorize these uploads.",{exact:true}).check();
  await pair.click();
  await page.getByText("Device paired. Return to the Windows client to finish setup.",{exact:true}).waitFor();
  assert.equal(new URL(page.url()).hash,"#settings");
  const tabs=page.getByRole("navigation",{name:"Digital Activity",exact:true});
  assert.deepEqual(await tabs.getByRole("link").allTextContents(),["Overview","History","Settings"]);
  assert.equal(await tabs.getByRole("link",{name:"Settings",exact:true}).getAttribute("aria-current"),"page");
  assert.equal(await page.evaluate(code=>Object.keys(localStorage).some(key=>localStorage.getItem(key)?.includes(code)),pairingCode),false,"pairing secret is never persisted in workspace navigation");
  const secret=page.getByLabel("Device token",{exact:true});
  assert.equal(await secret.count(),0);
  page.once("dialog",d=>d.accept());await page.getByRole("button",{name:"Allow domains",exact:true}).click();
  await page.getByRole("button",{name:"Disable domains",exact:true}).waitFor();
  page.once("dialog",d=>d.accept());await page.getByRole("button",{name:"Rotate",exact:true}).click();
  await secret.waitFor();assert.equal(await secret.inputValue(),"rotated-fixture-token");
  await page.getByRole("button",{name:"Hide token",exact:true}).click();
  await page.getByRole("button",{name:"Add rule",exact:true}).click();
  await page.getByLabel("App name",{exact:true}).fill("code");
  await page.getByLabel("Category",{exact:true}).fill("Coding");
  await page.getByRole("button",{name:"Save rule",exact:true}).click();
  await page.getByText("Category saved for past and future activity.",{exact:true}).waitFor();
  assert.deepEqual(rules,[{kind:"app",pattern:"code",category:"Coding"}]);
  await page.getByRole("button",{name:"Actions for Coding",exact:true}).click();
  await page.getByRole("button",{name:"Rename category",exact:true}).click();
  await page.getByLabel("Category name",{exact:true}).fill("Development");
  await page.getByRole("button",{name:"Rename",exact:true}).click();
  await page.getByText("Category renamed.",{exact:true}).waitFor();
  await page.getByRole("button",{name:"Edit code in Development",exact:true}).waitFor();
  assert.deepEqual(rules,[{kind:"app",pattern:"code",category:"Development"}]);
  await tabs.getByRole("link",{name:"Overview",exact:true}).click();
  const stats=page.locator(".digital-stats");
  const basis=page.getByRole("group",{name:"Activity basis",exact:true});
  const distribution=page.getByRole("region",{name:"Time distribution",exact:true});
  const evidence=page.locator(".digital-evidence-values");
  // The initial Overview may still be visible while refresh first reloads config.
  // Wait for the new daily response, not the previous report's heading.
  await evidence.getByText("5s",{exact:true}).waitFor();
  const refreshed=page.waitForResponse(response=>{
    const url=new URL(response.url());
    return url.pathname==="/api/digital-activity/overview"&&
      url.searchParams.get("from")===day&&url.searchParams.get("to")===day&&response.ok();
  });
  await page.getByRole("button",{name:"Refresh",exact:true}).click();
  await (await refreshed).finished();
  await evidence.getByText("5s",{exact:true}).waitFor();
  await stats.getByText("Estimated active time",{exact:true}).waitFor();
  assert.equal(await basis.getByRole("button",{name:"Estimated",exact:true}).getAttribute("aria-pressed"),"true");
  assert.equal(await stats.locator("dd").first().innerText(),"1h 2m");
  assert.deepEqual(await evidence.locator("dd").allTextContents(),["1h 0m","2m","5s"]);
  const gaming=distribution.locator("li").filter({hasText:"Gaming"});
  assert.match(await gaming.innerText(),/2m/);
  await basis.getByRole("button",{name:"Confirmed",exact:true}).click();
  await stats.getByText("Confirmed active time",{exact:true}).waitFor();
  assert.equal(await stats.locator("dd").first().innerText(),"1h 0m");
  assert.equal(await gaming.count(),0,"inferred-only category excluded from confirmed rankings");
  await basis.getByRole("button",{name:"Estimated",exact:true}).click();
  await distribution.getByRole("button",{name:"App",exact:true}).click();
  assert.match(await distribution.locator("li").filter({hasText:"rainbowsix"}).innerText(),/2m/);
  await distribution.getByRole("button",{name:"Domain",exact:true}).click();
  assert.match(await distribution.locator("li").filter({hasText:"example.com"}).innerText(),/20s/);
  await distribution.getByRole("button",{name:"Category",exact:true}).click();
  assert.match(await gaming.innerText(),/2m/);
  await page.getByRole("heading",{name:"Device comparison & coverage",exact:true}).waitFor();
  await page.getByRole("button",{name:"Categorize example.com",exact:true}).click();
  const categorySheet=page.getByRole("dialog",{name:"Assign category",exact:true});
  await categorySheet.waitFor({state:"visible"});
  await categorySheet.getByRole("combobox",{name:"Category",exact:true}).selectOption("Education");
  await categorySheet.getByRole("button",{name:"Save category",exact:true}).click();
  await page.getByText("Category saved for past and future activity.",{exact:true}).waitFor();
  assert.deepEqual(rules,[{kind:"domain",pattern:"example.com",category:"Education"},{kind:"app",pattern:"code",category:"Development"}]);
  const segment=page.locator(".digital-segment").first();await segment.click();
  await page.locator(".digital-detail").waitFor();
  assert.match(await page.locator(".digital-detail").innerText(),/code/);
  for(const width of [320,390,1280]){
    await page.setViewportSize({width,height:900});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,"overview fits at "+width);
  }
  await tabs.getByRole("link",{name:"History",exact:true}).click();
  await page.getByRole("heading",{name:"Timeline",exact:true}).waitFor();
  assert.equal(await stats.locator("dd").first().innerText(),"1h 2m");
  assert.match(await gaming.innerText(),/2m/);
  const entries=page.locator(".digital-hour .tracker-history-event");
  assert.equal(await entries.count(),3,"short uncertain intervals hidden, inferred foreground retained and adjacent identical spans merged");
   const inferred=entries.filter({hasText:"rainbowsix"});
   assert.match(await inferred.innerText(),/Inferred active.*conflicting AFK status/i);
   assert.equal(await page.locator('.digital-segment[data-state="inferred"]').count(),1);
  assert.match(await entries.first().innerText(),/example\.com/);
  assert.match(await entries.first().innerText(),/20s/);
  assert.match(await entries.first().innerText(),/Education/);
  assert.match(await entries.last().innerText(),/code/);
  await page.getByText("Timeline filters",{exact:true}).click();
  await page.getByLabel("Show short uncertain intervals",{exact:true}).check();
  assert.equal(await entries.count(),4,"enabling short uncertain intervals adds the previously hidden five-second window gap");
  assert.equal(await entries.filter({hasText:"Foreground window missing"}).count(),1);
  assert.equal(await inferred.count(),1,"the inferred interval remains visible");
  await page.locator(".digital-timeline-filters").getByRole("combobox",{name:"Category",exact:true}).selectOption("Education");
  assert.equal(await entries.count(),1);
  await page.getByRole("button",{name:"Reset timeline filters",exact:true}).click();
  await page.getByRole("group",{name:"History range",exact:true}).getByRole("button",{name:"Week",exact:true}).click();
  await page.getByRole("button",{name:"Previous period",exact:true}).click();
  await page.getByRole("heading",{name:"Daily active time",exact:true}).waitFor();
  assert.equal(await page.locator(".tracker-period-chart-row strong").first().innerText(),"1h 2m");
  await basis.getByRole("button",{name:"Confirmed",exact:true}).click();
  assert.equal(await page.locator(".tracker-period-chart-row strong").first().innerText(),"1h 0m");
  await basis.getByRole("button",{name:"Estimated",exact:true}).click();
  await page.getByRole("button",{name:"History filters",exact:true}).click();
  const sheet=page.getByRole("dialog",{name:"History filters",exact:true});
  await sheet.getByLabel("Device",{exact:true}).selectOption(deviceId);
  await sheet.getByRole("button",{name:"Apply filters",exact:true}).click();
  await page.getByText("Filters: Desktop",{exact:true}).waitFor();
  for(const width of [320,390,1280]){
    await page.setViewportSize({width,height:900});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  }
  await tabs.getByRole("link",{name:"Settings",exact:true}).click();
  for(const width of [320,390,1280]){
    await page.setViewportSize({width,height:900});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,"settings fits at "+width);
  }
  page.once("dialog",d=>d.accept());await page.getByRole("button",{name:"Revoke",exact:true}).click();
  await page.getByText("Device revoked.",{exact:true}).waitFor();
  assert.equal(await page.getByRole("button",{name:"Rotate",exact:true}).count(),0);
  assert.equal(await page.locator(".digital-device").count(),0);
  await page.getByRole("button",{name:"Show disconnected devices (1)",exact:true}).click();
  assert.equal(await page.locator(".digital-device").count(),1);
  await page.getByRole("button",{name:"Hide disconnected devices (1)",exact:true}).click();
  assert.equal(await page.locator(".digital-device").count(),0);
  await tabs.getByRole("link",{name:"Overview",exact:true}).click();
  await page.getByRole("heading",{name:"No active devices",exact:true}).waitFor();
  await tabs.getByRole("link",{name:"History",exact:true}).click();
  await page.getByRole("button",{name:"History filters",exact:true}).click();
  assert.equal(await sheet.getByLabel("Device",{exact:true}).locator("option").count(),1);
  await sheet.getByLabel("Include disconnected devices",{exact:true}).check();
  await sheet.getByLabel("Device",{exact:true}).selectOption(deviceId);
  const included=page.waitForRequest(r=>r.url().includes("/api/digital-activity/overview?")&&new URL(r.url()).searchParams.get("includeRevoked")==="true");
  await sheet.getByRole("button",{name:"Apply filters",exact:true}).click();
  await included;
  await page.getByText("Filters: Desktop · Disconnected devices included",{exact:true}).waitFor();
  await page.getByRole("heading",{name:"Device comparison & coverage",exact:true}).waitFor();
  await tabs.getByRole("link",{name:"Overview",exact:true}).click();
  await page.getByRole("heading",{name:"No active devices",exact:true}).waitFor();
  granted=false;const before=requests;await page.reload();
  await page.getByText("Digital Activity is available to enabled accounts only.",{exact:true}).waitFor();
  assert.equal(requests,before);
  assert.deepEqual(errors,[]);
  console.log("Digital Activity enrollment, privacy controls, categories, overview, responsive layout and grant isolation passed.");
} finally {await browser.close();}
