import assert from "node:assert/strict";
import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";
const base=process.env.FRONTEND_TEST_URL||"http://127.0.0.1:8097";
const screenshots="/tmp/dacho-widget-studio";await mkdir(screenshots,{recursive:true});
const browser=await chromium.launch();
const widgets=[["nutrition","Nutrition"],["gym-occupancy","Gym Occupancy"],["next-workout","Next Workout"],["body-weight","Body Weight"]].map(([widget,name])=>({widget,name,builtIn:true,revision:null,draftId:null,developmentId:null,configuration:{bindings:[],refreshMinutes:30}}));
try{
  for(const width of [320,390,1280]){
    const page=await browser.newPage({viewport:{width,height:844},serviceWorkers:"block"});
    const errors=[];page.on("pageerror",error=>errors.push(error.message));
    let input,paired=[];
    await page.route("**/*",route=>{
      const req=route.request(),url=new URL(req.url()),path=url.pathname;
      if(path==="/auth/get-session")return route.fulfill({json:{user:{id:"owner",role:"admin",name:"Owner"}}});
      if(path==="/api/account/access")return route.fulfill({json:{modules:{nutrition:true,weight:true,boostcamp:true},timezone:"UTC"}});
      if(path==="/api/widgets/library"||path==="/api/widgets/studio/library")return route.fulfill({json:{widgets}});
      if(path==="/api/widgets/studio"){
        const widget=widgets.find(w=>w.widget===url.searchParams.get("widget"))??widgets[0];
        return route.fulfill({json:{...widget,draft:null,history:[],bundled:"// @dacho-widget-ui\nScript.complete();",stableDigest:"fixture"}});
      }
      if(path==="/api/widgets/tokens")return route.fulfill({json:{credentials:[]}});
      if(path==="/api/widgets/devices")return route.fulfill({json:{devices:paired}});
      if(path==="/api/widgets/devices/pair"){
        input=req.postDataJSON();
        const device={id:"device",label:input.label,pairedAt:null,revokedAt:null,expiresAt:null,pairExpiresAt:new Date(Date.now()+600000).toISOString(),grants:input.grants.map(g=>({widget:g.widget,approvedBindings:g.bindings,development:g.development}))};
        paired=[device];
        return route.fulfill({json:{device,code:"1234567890abcdef1234"}});
      }
      return route.continue();
    });
    await page.goto(base+"/more?settings=widgets");
    const editor=page.getByRole("navigation",{name:"Widget editor"});
    await editor.waitFor();
    assert.equal(await page.getByRole("textbox",{name:"Widget JavaScript source"}).isVisible(),true);
    await editor.getByRole("button",{name:"Data",exact:true}).click();
    assert.equal(await page.getByRole("textbox",{name:"Data bindings JSON"}).isVisible(),true);
    assert.equal(await page.getByRole("textbox",{name:"Widget JavaScript source"}).isVisible(),false);
    await editor.getByRole("button",{name:"Versions",exact:true}).click();
    assert.equal(await page.getByRole("combobox",{name:"Saved version"}).isVisible(),true);
    await editor.getByRole("button",{name:"Code",exact:true}).click();
    await page.screenshot({path:screenshots+"/studio-"+width+".png",fullPage:true});
    assert.ok(await page.locator(".widget-studio").evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await page.getByRole("button",{name:"Manage devices",exact:true}).click();
    await page.getByRole("button",{name:"Pair device",exact:true}).click();
    assert.equal(await page.locator(".pair-grants input:checked").count(),4);
    await page.getByRole("checkbox",{name:/Enable development/}).check();
    await page.getByRole("button",{name:"Create pairing code",exact:true}).click();
    await page.getByText("12345 67890 abcde f1234",{exact:true}).waitFor();
    assert.equal(input.grants.length,4);assert.ok(input.grants.every(g=>g.development));
    assert.equal(await page.getByRole("link",{name:"Download loader"}).getAttribute("href"),"/api/widgets/download/loader.js");
    const rows=page.locator(".widget-grants li");
    await rows.first().waitFor();
    assert.equal(await rows.count(),4);
    assert.equal(await page.getByRole("button",{name:/^Approve changes/}).count(),0);
    // Every row has the same height and keeps its actions behind the menu.
    const heights=await rows.evaluateAll(items=>items.map(item=>item.getBoundingClientRect().height));
    assert.ok(Math.max(...heights)-Math.min(...heights)<=1,"even rows "+heights);
    assert.equal(await page.getByRole("button",{name:"Copy ID",exact:true}).count(),0);
    for(const {name} of widgets){
      await page.getByRole("button",{name:"Actions for "+name,exact:true}).click();
      for(const action of ["Copy ID","Use stable","Remove"])assert.equal(await page.getByRole("button",{name:action,exact:true}).count(),1);
      await page.keyboard.press("Escape");
    }
    // A changed binding brings its widget to the top with the approval in sight.
    const gym=widgets.find(w=>w.widget==="gym-occupancy"),before=gym.configuration;
    gym.configuration={...before,bindings:[{key:"gym",source:"get_gym_forecast",args:{},select:{state:"/state"}}]};
    await page.getByRole("button",{name:"Refresh",exact:true}).click();
    const approve=page.getByRole("button",{name:"Approve changes for Gym Occupancy",exact:true});
    await approve.waitFor();
    assert.match(await rows.first().innerText(),/Gym Occupancy[\s\S]*Access changed/);
    assert.ok((await approve.boundingBox()).height>=44||width===1280);
    if(width>=390)assert.ok((await rows.first().boundingBox()).height<=72,"approval stays compact");
    await page.screenshot({path:screenshots+"/approval-"+width+".png",fullPage:true});
    let granted;
    page.once("dialog",dialog=>dialog.accept());
    await page.route("**/api/widgets/devices/device/grants",route=>{
      granted=route.request().postDataJSON().grant;
      paired[0].grants=paired[0].grants.map(g=>g.widget===granted.widget?{widget:g.widget,approvedBindings:granted.bindings,development:granted.development}:g);
      return route.fulfill({json:{}});
    });
    await approve.click();
    await approve.waitFor({state:"detached"});
    assert.deepEqual(granted,{widget:"gym-occupancy",bindings:gym.configuration.bindings,development:true});
    gym.configuration=before;
    await page.getByRole("button",{name:"Actions for Nutrition",exact:true}).click();
    assert.ok(await page.locator(".device-panel").evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await page.screenshot({path:screenshots+"/devices-"+width+".png",fullPage:true});
    assert.deepEqual(errors,[]);
    await page.close();
  }
}finally{await browser.close();}
