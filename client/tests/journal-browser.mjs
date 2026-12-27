import assert from "node:assert/strict";
import { chromium } from "playwright";
const base=process.env.FRONTEND_TEST_URL||"http://127.0.0.1:8097";
const browser=await chromium.launch();
const metric={id:"10000000-0000-4000-8000-000000000001",revision:"10000000-0000-4000-8000-000000000002",name:"Energy",meaning:"Reported energy",unit:"rating",minimum:1,maximum:5,step:1,lowAnchor:"Low",highAnchor:"High",archived:false};
try{
  for(const width of [320,390,800,1024,1280]){
    const page=await browser.newPage({viewport:{width,height:844},serviceWorkers:"block"});
    let entries=[],rules=[],saved;
    await page.route("**/*",route=>{
      const req=route.request(),path=new URL(req.url()).pathname;
      switch(path){
        case "/auth/get-session":return route.fulfill({json:{user:{id:"owner",role:"user",name:"Owner"}}});
        case "/api/account/access":return route.fulfill({json:{modules:{journal:true,boostcamp:true,nutrition:true}}});
        case "/api/journal/reference-options":return route.fulfill({json:{workouts:[{id:"30000000-0000-4000-8000-000000000001",label:"Test workout",day:new Intl.DateTimeFormat("sv-SE",{year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date())}],nutritionDays:[new Intl.DateTimeFormat("sv-SE",{year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date())]}});
        case "/api/journal/metrics":return route.fulfill({json:{metrics:[metric],defaults:[{kind:"standalone",metricId:metric.id,mode:"automatic"}]}});
        case "/api/journal/rules":
          if(req.method()==="POST"){const {requestId,...rule}=req.postDataJSON();assert.ok(requestId);rules=[{...rule,id:"40000000-0000-4000-8000-000000000001",revision:"40000000-0000-4000-8000-000000000002"}];return route.fulfill({json:{rule:rules[0]}});}
          return route.fulfill({json:{rules}});
        case "/api/journal/prompts":return route.fulfill({json:{prompts:[]}});
        case "/api/journal/entries":
          if(req.method()==="POST"){saved=req.postDataJSON();entries=[{...saved,id:"20000000-0000-4000-8000-000000000001",revision:"20000000-0000-4000-8000-000000000002"}];return route.fulfill({json:{entry:entries[0]}});}
          return route.fulfill({json:{items:entries,nextOffset:null}});
        default:return route.continue();
      }
    });
    await page.goto(base+"/more?view=journal");
    await page.getByText("Your entries will appear here.",{exact:true}).waitFor();
    assert.equal(await page.getByPlaceholder("Search reflections").isVisible(),false);
    const workspace = page.locator(".journal-workspace");
    const editor = page.locator("form.journal-editor");
    await editor.waitFor();
    const layout = await workspace.evaluate(el => {
      const bounds = node => node.getBoundingClientRect();
      const pageBody = el.closest(".page-body");
      const style = getComputedStyle(pageBody);
      const contentWidth = pageBody.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const w = bounds(el), writing = bounds(el.querySelector(".journal-writing-column"));
      const editor = bounds(el.querySelector(".journal-editor")), timeline = bounds(el.querySelector(".journal-timeline"));
      return {contentWidth, workspaceWidth:w.width, writingWidth:writing.width, editorWidth:editor.width,
        timelineWidth:timeline.width, timelineTop:timeline.top, writingTop:writing.top,
        writingBottom:writing.bottom, writingRight:writing.right, timelineLeft:timeline.left,
        columns:getComputedStyle(el).gridTemplateColumns.split(" ").length};
    });
    assert.ok(Math.abs(layout.workspaceWidth-layout.contentWidth)<=1,"Journal occupies the full page content width");
    assert.ok(Math.abs(layout.editorWidth-layout.writingWidth)<=1,"Editor fills its writing column");
    const margins = await workspace.locator(".journal-composer, .journal-day-context, .journal-timeline").evaluateAll(sections=>sections.map(section=>getComputedStyle(section).marginTop));
    assert.ok(margins.every(margin=>parseFloat(margin)===0),"Workspace sections use grid gaps, not inherited account margins: "+margins.join(", "));
    if(layout.contentWidth>=920){
      assert.equal(layout.columns,2);
      assert.ok(layout.writingWidth>layout.timelineWidth && layout.timelineWidth>=300,"Writing stays primary with usable history");
      assert.ok(layout.timelineLeft>=layout.writingRight && Math.abs(layout.timelineTop-layout.writingTop)<=1,"Timeline sits beside the composer: "+JSON.stringify(layout));
    }else{
      assert.equal(layout.columns,1);
      assert.ok(Math.abs(layout.writingWidth-layout.workspaceWidth)<=1 && layout.timelineTop>=layout.writingBottom,"Narrow layouts retain the writing-first stack");
    }
    const cardLayout = await page.locator(".journal-context-cards").evaluate(el => ({
      width: el.getBoundingClientRect().width,
      columns: getComputedStyle(el).gridTemplateColumns.split(" ").map(parseFloat),
      widths: [...el.children].map(card => card.getBoundingClientRect().width),
    }));
    assert.ok(cardLayout.width > 0 && cardLayout.widths.length >= 2);
    assert.ok(cardLayout.widths.every((w, i) => Math.abs(w - cardLayout.columns[i % cardLayout.columns.length]) <= 1),
      "Context cards fill their grid tracks");
    await page.getByLabel("Reflection",{exact:true}).fill("Synthetic reflection");
    assert.equal(await page.getByRole("spinbutton").count(),0,"Optional metrics stay out of the writing surface");
    await page.getByRole("button",{name:"Add observation",exact:true}).click();
    const rating=page.getByRole("spinbutton");assert.equal(await rating.inputValue(),"");
    await page.getByRole("button",{name:"Add observation",exact:true}).click();
    await page.getByRole("button",{name:"Save entry"}).click();
    await page.getByText("Synthetic reflection",{exact:true}).waitFor();
    assert.deepEqual(saved.values,[]);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await page.getByRole("button",{name:"Entry actions",exact:true}).click();
    await page.getByRole("button",{name:"Edit",exact:true}).click();
    await page.getByRole("button",{name:"Add observation",exact:true}).click();
    await page.getByLabel("Add metric").selectOption(metric.id);
    await page.getByRole("spinbutton").fill("4");
    await page.getByRole("button",{name:"Save entry"}).click();
    await page.getByText("4",{exact:true}).waitFor();
    assert.deepEqual(saved.values,[{metricId:metric.id,value:4}]);
    await page.getByRole("button",{name:/Test workout/}).click();
    await page.getByLabel("Reflection",{exact:true}).fill("Workout reflection");
    await page.getByRole("button",{name:"Save entry"}).click();
    await page.getByText("Workout reflection",{exact:true}).waitFor();
    assert.equal(saved.references[0].kind,"workout");
    assert.equal(saved.references[0].target,"30000000-0000-4000-8000-000000000001");
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    if(width===320||width===1280){
      await page.goto(base+"/more?view=journal#settings");
      await page.getByText("Asks for Energy",{exact:true}).waitFor();
      await page.getByText("1–5 · Low to high",{exact:true}).waitFor();
      await page.getByRole("button",{name:"Add reminder"}).click();
      const sheet=page.getByRole("dialog",{name:"New reminder"});
      await sheet.getByLabel("Name",{exact:true}).fill("Evening check-in");
      await sheet.getByLabel("Wed",{exact:true}).check();
      await sheet.getByLabel("Energy",{exact:true}).check();
      await sheet.getByRole("button",{name:"Save reminder"}).click();
      await page.getByText("Wed, Sun at 20:00 · asks for Energy",{exact:true}).waitFor();
      await sheet.waitFor({state:"detached"});
      await page.getByRole("button",{name:"Actions for Evening check-in"}).click();
      await page.getByRole("button",{name:"Pause",exact:true}).click();
      await page.getByText("Wed, Sun at 20:00 · asks for Energy · Paused",{exact:true}).waitFor();
      assert.equal(rules[0].enabled,false);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,"settings fit at "+width);
    }
    await page.close();
  }
}finally{await browser.close();}
