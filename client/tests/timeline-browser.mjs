import assert from "node:assert/strict";
import { join } from "node:path";
import { chromium } from "playwright";
const base=process.env.FRONTEND_TEST_URL||"http://127.0.0.1:8097";
const browser=await chromium.launch();
const day="2026-12-16",start=Date.parse(day+"T00:00:00Z");
const items=[
 {id:"nutrition:logged",source:"nutrition",kind:"food",title:"Logged meal",time:{kind:"instant",at:day+"T15:00:00Z",basis:"created"},evidence:"reported",href:"/nutrition?date="+day,metrics:{kcal:300}},
 {id:"nutrition:home",source:"nutrition",kind:"food",title:"Dates",time:{kind:"instant",at:day+"T07:15:00Z",basis:"created"},evidence:"reported",href:"/nutrition?date="+day,metrics:{kcal:90},detail:"145 g"},
 {id:"places:1",source:"places",kind:"known",title:"Home",time:{kind:"interval",start:day+"T00:00:00Z",end:day+"T08:00:00Z"},evidence:"observed",href:"/places",metrics:{},color:"#77998a"},
 {id:"places:2",source:"places",kind:"movement",title:"Home → School",time:{kind:"interval",start:day+"T08:00:00Z",end:day+"T08:30:00Z"},evidence:"estimated",href:"/places",metrics:{}},
 ...Array.from({length:96},(_,i)=>({id:"digital:"+i,source:"digital",kind:"activity-window",title:"Development",time:{kind:"interval",start:new Date(start+9*3600000+i*60000).toISOString(),end:new Date(start+9*3600000+i*60000+30000).toISOString()},evidence:"observed",href:"/more?view=digital-activity",metrics:{estimatedSeconds:30}})),
 {id:"activity:1",source:"activity",kind:"workout",title:"Test workout",time:{kind:"interval",start:day+"T10:00:00Z",end:day+"T11:00:00Z"},evidence:"reported",href:"/training?session=1#sessions",metrics:{durationSeconds:3600}},
 {id:"nutrition:1",source:"nutrition",kind:"food",title:"Untimed food",time:{kind:"date",day},evidence:"reported",href:"/nutrition?date="+day,metrics:{kcal:500}}
];
// Mirror the API's chronological ordering, with date-only records last.
// The dense fixture intentionally exercises the first 80 events and pagination.
const stamp = e => e.time.kind === "interval" ? e.time.start : e.time.kind === "instant" ? e.time.at : "\uffff"+e.time.day;
items.sort((a,b)=>stamp(a).localeCompare(stamp(b))||a.id.localeCompare(b.id));
try {
 for(const width of [320,390,800,1280]){
  const page=await browser.newPage({viewport:{width,height:844},serviceWorkers:"block"});
  await page.route("**/*",route=>{
    const url=new URL(route.request().url());
    switch(url.pathname){
      case "/auth/get-session":return route.fulfill({json:{user:{id:"owner",role:"user",name:"Owner"}}});
      case "/api/account/access":return route.fulfill({json:{modules:{boostcamp:true,nutrition:true},timezone:"UTC"}});
      case "/api/timeline":{
        const from=url.searchParams.get("from"),to=url.searchParams.get("to"),days=[];
        for(let at=Date.parse(from);at<=Date.parse(to);at+=86400000){const d=new Date(at).toISOString().slice(0,10);days.push({day:d,start:at,end:at+86400000,future:d>"2026-12-18",events:d===day?items:[],summaries:{activity:{elapsedSeconds:d===day?3600:null},nutrition:{kcal:d===day?500:null}}});}
        return route.fulfill({json:{timezone:"UTC",availableSources:["places","digital","activity","sleep","nutrition","body","journal"],sources:[{source:"places",status:"ok"},{source:"digital",status:"ok"},{source:"activity",status:"ok"},{source:"nutrition",status:"ok"},{source:"journal",status:"ok"}],days}});
      }
      default:return route.continue();
    }
  });
  await page.goto(base+"/more?view=timeline&day="+day);
  await page.getByRole("heading",{name:"Without recorded time"}).waitFor();
  assert.equal(await page.title(),"Timeline · dacho.me");
  await page.getByRole("heading",{level:1,name:"Timeline",exact:true}).waitFor();
  const history=page.getByRole("region",{name:"Day history"});
  const placesFilter=page.getByRole("group",{name:"Timeline sources"}).getByRole("button",{name:"Places"});
  const dates=history.getByRole("button",{name:/07:15.*Logged.*Dates.*145 g/});
  const loggedHistory=history.getByRole("button",{name:/15:00.*Logged.*Logged meal/});
  await loggedHistory.waitFor();
  assert.match(await history.locator(".timeline-feed > li").first().innerText(),/Logged meal/,"the newest entry comes first");
  assert.equal(await dates.count(),0,"entries beyond the initial batch stay out of the DOM");
  await page.getByRole("navigation",{name:"Jump to time"}).getByRole("button",{name:/Overnight/}).click();
  await dates.waitFor();
  assert.ok(await history.getByRole("button",{name:/00:00.*Home/}).first().evaluate((el)=>el===document.activeElement));
  assert.equal(await history.locator(".timeline-visit .timeline-related").getByText("Dates",{exact:true}).count(),1);
  await placesFilter.click();
  assert.equal(await history.locator(".timeline-visit").count(),0);
  assert.equal(await dates.isVisible(),true);
  await placesFilter.click();
  assert.equal(await history.locator(".timeline-trip").getByText("Home → School",{exact:true}).count(),1);
  assert.equal(await history.getByText("Untimed food",{exact:true}).count(),1);
  await page.getByRole("navigation",{name:"Jump to time"}).getByRole("button",{name:/Afternoon/}).click();
  await loggedHistory.waitFor();
  assert.ok(await loggedHistory.evaluate((el)=>el===document.activeElement));
  await loggedHistory.click();
  await history.getByText("Food logging time. Edit the entry to add when you ate.").waitFor();
  const nutritionLink=history.getByRole("link",{name:"Open in Nutrition"});
  assert.equal(await nutritionLink.getAttribute("href"),"/nutrition?date="+day);
  await nutritionLink.scrollIntoViewIfNeeded();
  const before=await page.evaluate(()=>window.scrollY);
  await nutritionLink.click();
  await page.waitForURL(/\/nutrition\?date=/);
  await page.goBack();
  await nutritionLink.waitFor();
  await page.waitForFunction(scroll=>Math.abs(window.scrollY-scroll)<100,before,{timeout:5000}).catch(async cause=>{
    const returned=await page.evaluate(()=>({scroll:window.scrollY,saved:history.state?.timelineReturn?.scroll}));
    throw new Error(`Scroll restoration at ${width}px, expected ${before}, received ${JSON.stringify(returned)}`,{cause});
  });
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await history.getByRole("button",{name:/Timed activity/}).click();
  const workout=history.getByRole("button",{name:/Test workout/});
  await workout.click();
  assert.equal(await history.getByRole("link",{name:"Open in Activity"}).getAttribute("href"),"/training?session=1#sessions");
  await workout.click();
  if(process.env.TIMELINE_SCREENSHOTS && [390,1280].includes(width)){
    await page.evaluate(()=>window.scrollTo(0,0));
    await page.screenshot({path:join(process.env.TIMELINE_SCREENSHOTS,`timeline-${width}.png`)});
  }
  await page.getByRole("button",{name:"Week",exact:true}).click();
  await page.getByRole("heading",{name:"Week overview"}).waitFor();
  assert.equal(await page.locator(".timeline-week-row").count(),5,"days to come are left out");
  assert.match(await page.locator(".timeline-week-row").first().innerText(),/18/);
  assert.equal(await page.locator(".timeline-week").getByText("Time in known zones",{exact:true}).count(),0);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await page.locator(".timeline-week-row").nth(2).click();
  await page.waitForURL((url)=>url.searchParams.get("day")===day&&!url.searchParams.has("mode"));
  await loggedHistory.waitFor();
  await page.close();
 }
} finally { await browser.close(); }
