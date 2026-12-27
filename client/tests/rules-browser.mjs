import assert from "node:assert/strict";
import { chromium } from "playwright";
// Activity rules read as sentences; a rule is edited, paused and removed from its menu.
const base=process.env.FRONTEND_TEST_URL||"http://127.0.0.1:8097";
const browser=await chromium.launch();
try{
  const page=await browser.newPage({viewport:{width:320,height:844},serviceWorkers:"block"});
  const zones=[{id:"gym",name:"Example gym",enabled:true},{id:"hall",name:"Example hall",enabled:true}];
  let rules=[{zoneId:"gym",sport:"climbing",minimumMinutes:45,maximumMinutes:240,enabled:true}];
  await page.route("**/*",route=>{
    const request=route.request(),path=new URL(request.url()).pathname;
    if(path==="/auth/get-session")return route.fulfill({json:{user:{id:"owner",role:"user",name:"Owner"}}});
    if(path==="/api/account/access")return route.fulfill({json:{modules:{boostcamp:true,places:true}}});
    if(path==="/api/training/sports/place-rules"){
      if(request.method()==="PUT"){const rule=request.postDataJSON();rules=[...rules.filter(item=>item.zoneId!==rule.zoneId),rule];}
      return route.fulfill({json:{rules,zones}});
    }
    if(path.startsWith("/api/training/sports/place-rules/")){rules=rules.filter(item=>item.zoneId!==path.split("/").at(-1));return route.fulfill({json:{removed:true}});}
    if(path.startsWith("/api/"))return route.fulfill({json:{}});
    return route.continue();
  });
  await page.goto(base+"/more?settings=activity-rules");
  await page.getByText("At Example gym, suggest climbing",{exact:true}).waitFor();
  await page.getByText("For visits from 45m to 4h 0m",{exact:true}).waitFor();
  assert.equal(await page.getByLabel("Suggest",{exact:true}).count(),0,"no form until it is asked for");
  await page.getByRole("button",{name:"Add rule",exact:true}).click();
  assert.deepEqual(await page.getByLabel("When I’m at").locator("option:not([disabled])").allInnerTexts(),["Example hall"]);
  await page.getByLabel("When I’m at").selectOption("hall");
  await page.getByLabel("Suggest",{exact:true}).fill("badminton");
  await page.getByRole("button",{name:"Save rule",exact:true}).click();
  await page.getByText("At Example hall, suggest badminton",{exact:true}).waitFor();
  assert.equal(await page.getByRole("button",{name:"Add rule",exact:true}).count(),0,"each place has one rule");
  await page.getByRole("button",{name:"Actions for the rule at Example gym"}).click();
  await page.getByRole("button",{name:"Pause",exact:true}).click();
  await page.getByText("For visits from 45m to 4h 0m · Paused",{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  page.once("dialog",dialog=>dialog.accept());
  await page.getByRole("button",{name:"Actions for the rule at Example hall"}).click();
  await page.getByRole("button",{name:"Remove",exact:true}).click();
  await page.getByText("At Example hall, suggest badminton",{exact:true}).waitFor({state:"detached"});
  assert.deepEqual(rules.map(rule=>rule.zoneId),["gym"]);
  console.log("Activity rules read as sentences and are changed from their menus.");
}finally{await browser.close();}
