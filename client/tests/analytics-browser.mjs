import assert from "node:assert/strict";
import {chromium} from "playwright";
const base=process.env.FRONTEND_TEST_URL||"http://127.0.0.1:8097";
const browser=await chromium.launch();
const metric=(id,label,source,unit)=>({id,label,source,unit,version:"1",description:"Synthetic "+label,nativeGrain:"day",allowedAggregations:["avg","sum"],defaultAggregation:"avg",filters:[],supportsRolling:true,supportsLag:true});
const metrics=[metric("body.weight","Weight","body","kg"),metric("nutrition.calories","Calories","nutrition","kcal")];
const meta=metrics.map(m=>({definition:m,expression:{metric:m.id},unit:m.unit,warnings:[],sourceRange:{start:"2026-01-01",end:"2026-01-31"},lastObservationDay:"2026-01-31",coverage:{observedAnchors:2,eligibleAnchors:3,observedSourceSamples:2,expectedSourceSamples:3,incompleteSourceSamples:0,unknownCompletenessSamples:2}}));
const point=value=>({value,observed:value===null?0:1,expected:1,incomplete:0,unknownCompleteness:value===null?0:1});
const range={start:"2026-01-01",end:"2026-01-31",grain:"day",timezone:"Europe/Vienna"};
try{
 for(const width of [320,390,1280]){
  const page=await browser.newPage({viewport:{width,height:844},serviceWorkers:"block"});let sent;
  await page.route("**/*",route=>{
   const req=route.request(),path=new URL(req.url()).pathname;
   switch(path){
    case "/auth/get-session":return route.fulfill({json:{user:{id:"owner",role:"user",name:"Owner"}}});
    case "/api/account/access":return route.fulfill({json:{modules:{weight:true,nutrition:true}}});
    case "/api/analytics/catalog":return route.fulfill({json:{metrics}});
    case "/api/analytics/query":
      sent=req.postDataJSON();return route.fulfill({json:{...range,metrics:meta.slice(0,1),items:[{key:"1",day:"2026-01-01",points:[point(75)]},{key:"2",day:"2026-01-02",points:[point(null)]},{key:"3",day:"2026-01-03",points:[point(76)]}],total:3,nextOffset:null}});
    case "/api/analytics/correlate":return route.fulfill({json:{...range,metrics:meta,statistics:{pearson:{coefficient:.8,reason:null},spearman:{coefficient:.9,reason:null}},pairedSamples:2,eligibleSamples:3,excludedSamples:1,missingX:1,missingY:0,warnings:["Synthetic association"],pairs:{items:[{key:"1",day:"2026-01-01",x:75,y:3000},{key:"2",day:"2026-01-02",x:76,y:3200}],total:2,nextOffset:null}}});
    case "/api/analytics/discover":return route.fulfill({json:{start:range.start,end:range.end,policy:{version:"1",minPairs:30,minCoverage:.6,minHalfPairs:12},family:{selectedMetrics:2,possiblePairs:1,dailyTested:1,curatedSelected:0,curatedTested:0,rankedCandidates:0},metrics:metrics.map(m=>({...m,observedDays:2,timezone:"Europe/Vienna"})),matrix:[{x:metrics[0].id,y:metrics[1].id,pearson:.8,spearman:.9,pairedSamples:2,coverage:.2,status:"insufficient_pairs"}],insights:[],failures:[],warnings:["No causal claims."]}});
    default:return route.continue();
   }
  });
  await page.goto(base+"/more?view=analytics");
  await page.getByRole("heading",{name:"Quick analyses"}).waitFor();
  await page.getByRole("link",{name:"Time series",exact:true}).click();
  await page.getByRole("button",{name:"Run analysis",exact:true}).click();
  await page.getByRole("img",{name:"Weight time series"}).waitFor();
  assert.equal(sent.metrics[0].metric,"body.weight");
  assert.deepEqual(await page.locator(".page-body > .dashboard-panel").evaluateAll(cards=>cards.map(card=>["analytics-builder","analytics-result","analytics-saved"].find(name=>card.classList.contains(name)))),
    ["analytics-builder","analytics-result","analytics-saved"],"results come right after the settings");
  await page.getByText("Saved queries",{exact:false}).first().click();
  await page.getByLabel("Query name",{exact:true}).fill("Weight query");
  await page.getByRole("button",{name:"Save query",exact:true}).click();
  await page.getByRole("link",{name:"Correlation",exact:true}).click();
  await page.getByRole("button",{name:"Run analysis",exact:true}).click();
  const scatter = page.getByRole("img",{name:"Paired observations scatterplot"});
  await scatter.waitFor();
  // Results collapse the analysis settings. Reopen them to test the visible primary action.
  await page.locator(".analytics-builder > summary").click();
  await page.getByRole("button",{name:"Run analysis",exact:true}).waitFor();
  await page.mouse.move(0, 0);
  for (const [theme, expected] of [["dark", "rgb(111, 159, 231)"], ["light", "rgb(181, 52, 42)"], ["dark", "rgb(111, 159, 231)"]]) {
    await page.evaluate(value => {
      localStorage.setItem("dacho-theme", value);
      window.dispatchEvent(new StorageEvent("storage", { key: "dacho-theme" }));
    }, theme);
    await page.waitForFunction(value => document.documentElement.dataset.theme === value, theme);
    assert.equal(await scatter.locator("circle").first().evaluate(el => getComputedStyle(el).fill), expected);
    assert.equal(await page.getByRole("button",{name:"Run analysis",exact:true}).evaluate(el => getComputedStyle(el).backgroundColor), expected);
    assert.equal(await page.getByRole("link",{name:"Correlation",exact:true}).evaluate(el => getComputedStyle(el).color), expected);
  }
  await page.getByRole("link",{name:"Discover",exact:true}).click();
  await page.getByRole("button",{name:"Discover insights",exact:true}).click();
  await page.getByRole("heading",{name:"Correlation matrix"}).waitFor();
  await page.getByRole("button",{name:"Weight and Calories",exact:true}).click();
  await page.getByRole("button",{name:"Inspect pairs",exact:true}).click();
  await page.getByRole("img",{name:"Paired observations scatterplot"}).waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.screenshot({path:process.env.ANALYTICS_SCREENSHOT?process.env.ANALYTICS_SCREENSHOT+"-"+width+".png":undefined});
  await page.close();
 }
}finally{await browser.close();}
