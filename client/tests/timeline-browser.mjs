import assert from "node:assert/strict";
import { chromium } from "playwright";
const base=process.env.FRONTEND_TEST_URL||"http://127.0.0.1:8097";
const browser=await chromium.launch();
const day="2026-12-16",start=Date.parse(day+"T00:00:00Z");
const items=[
 {id:"nutrition:logged",source:"nutrition",kind:"food",title:"Logged meal",time:{kind:"instant",at:day+"T15:00:00Z",basis:"created"},evidence:"reported",href:"/nutrition?date="+day,metrics:{kcal:300}},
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
        for(let at=Date.parse(from);at<=Date.parse(to);at+=86400000){const d=new Date(at).toISOString().slice(0,10);days.push({day:d,start:at,end:at+86400000,future:false,events:d===day?items:[],summaries:{activity:{elapsedSeconds:d===day?3600:null},nutrition:{kcal:d===day?500:null}}});}
        return route.fulfill({json:{timezone:"UTC",availableSources:["places","digital","activity","nutrition","journal"],sources:[{source:"places",status:"ok"},{source:"digital",status:"ok"},{source:"activity",status:"ok"},{source:"nutrition",status:"ok"},{source:"journal",status:"ok"}],days}});
      }
      default:return route.continue();
    }
  });
  await page.goto(base+"/more?view=timeline&day="+day);
  await page.getByRole("heading",{name:"Without recorded time"}).waitFor();
  assert.equal(await page.title(),"Timeline · dacho.me");
  const overview=page.getByRole("button",{name:"Show overview",exact:true});
  if(width<1000){
    assert.equal(await overview.getAttribute("aria-expanded"),"false");
    assert.equal(await page.locator("#timeline-overview-body").isVisible(),false);
    assert.equal(await page.getByRole("heading",{name:"Day history"}).isVisible(),true);
    await page.locator(".timeline-list").getByRole("button",{name:/Test workout/}).click();
    const mobileDetail=page.getByRole("dialog",{name:"Test workout"});
    await mobileDetail.getByRole("link",{name:"Open source"}).waitFor();
    await mobileDetail.getByRole("button",{name:"Close"}).click();
    await overview.click();
    assert.equal(await page.locator("#timeline-overview-body").isVisible(),true);
  }else{
    assert.equal(await overview.isVisible(),false);
    assert.equal(await page.locator("#timeline-overview-body").isVisible(),true);
  }
  assert.equal(await page.locator(".timeline-lane[data-source=journal]").count(),0);
  await page.getByRole("button",{name:"Show empty rows",exact:true}).click();
  assert.equal(await page.locator(".timeline-lane[data-source=journal]").count(),1);
  await page.getByRole("button",{name:"Hide empty rows",exact:true}).click();
  assert.equal(await page.locator(".timeline-lane[data-source=journal]").count(),0);
  assert.equal(await page.locator(".timeline-lane[data-source=digital] .timeline-track").count(),1);
  assert.equal(await page.locator(".timeline-lane[data-source=places] .timeline-track").count(),1);
  assert.equal(await page.getByRole("button",{name:/Home → School/}).count()>=1,true);
  assert.ok(await page.locator(".timeline-axis").evaluate(el=>el.getBoundingClientRect().height<1000));
  assert.equal(await page.getByText("Untimed food",{exact:true}).count(),1);
  assert.equal(await page.locator(".timeline-logged").count(),1);
  await page.getByRole("button",{name:/Logged meal.*15:00.*Logged/}).waitFor();
  const loggedHistory=page.locator(".timeline-list").getByRole("button",{name:/Logged meal/});
  assert.equal(await loggedHistory.count(),0);
  await page.getByRole("button",{name:/Show more .* remaining/}).click();
  await loggedHistory.waitFor();
  assert.match(await loggedHistory.innerText(),/15:00.*Logged/s);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await page.locator(".timeline-lane[data-source=activity] .timeline-segment").click();
  const detail=width>=1000?page.locator(".timeline-desktop-detail"):page.getByRole("dialog",{name:"Test workout"});
  await detail.getByRole("link",{name:"Open source"}).waitFor();
  assert.equal(await detail.getByRole("link",{name:"Open source"}).getAttribute("href"),"/training?session=1#sessions");
  await detail.getByRole("button",{name:"Close"}).click();
  if(width<1000){
    await page.getByRole("button",{name:"Hide overview",exact:true}).click();
    assert.equal(await page.locator("#timeline-overview-body").isVisible(),false);
    assert.equal(await page.locator(".timeline-list").getByRole("button",{name:/Test workout/}).isVisible(),true);
  }
  await page.getByRole("button",{name:"Week",exact:true}).click();
  await page.getByRole("heading",{name:"Week overview"}).waitFor();
  assert.equal(await page.locator(".timeline-week-row").count(),7);
  assert.equal(await page.locator(".timeline-week").getByText("Time in known zones",{exact:true}).count(),0);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await page.close();
 }
} finally { await browser.close(); }
