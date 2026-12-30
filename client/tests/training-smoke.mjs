import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 320, height: 860 }, serviceWorkers: "block" });
await page.clock.setFixedTime(new Date("2026-11-24T12:00:00Z"));
const base = process.env.FRONTEND_TEST_URL || "http://127.0.0.1:8097";
const series = "squat-barbell";
const slot = { id: "slot", name: "High-Bar Squat (Barbell)", sets: 3, reps: [8,10], rir: [2,3], muscle: "Quadrizeps", version: "2026-11-23" };
const programSlots = [
  slot,
  { ...slot, id: "technique", name: "Hanging Leg Raise", muscle: "Core", rir: [null, null], technique: true },
  { ...slot, id: "leg-curl", name: "Seated Leg Curl (Machine)", muscle: "Hamstrings" },
  { ...slot, id: "calf-raise", name: "Standing Calf Raise (Machine)", muscle: "Calves" },
  { ...slot, id: "leg-press", name: "Single-Leg Press (Machine)", muscle: "Glutes" },
];
const sessions = [23, 20].map((day, i) => ({
  id: "workout:" + day, day: "2026-11-" + day, startedAt: "2026-11-" + day + "T19:05:00Z",
  split: i ? "Limbs A" : "Limbs B", inferred: false, orderSource: "program", title: "Week 3 · Day 4", program: "Gym", count: 2, durationSeconds: i ? null : 5633,
  exercises: [{ series, name: slot.name, target: i ? null : slot, mode: "barbell", perSide: false,
    sets: [{ id: "set" + day, order: 1, reps: 9, load: i ? 80 : 90, rir: null, note: "" }] },
  { series: "pull-up", name: "Pull-up", target: null, mode: "bodyweight", perSide: false,
    sets: [{ id: "pull-up" + day, order: 1, reps: i ? 10 : 11, load: null, rir: null, note: "" }] }],

}));
sessions[0].association = { provenance: "baseline", version: "v1.0", week: 3, day: 4 };
sessions[0].adherence = { matched: 1, prescribed: 3, skipped: [], incomplete: [slot.name], additional: ["Pull-up"], substitutions: [], ambiguous: 0 };
const featured = sessions[0].exercises[0];
featured.performance = { bestSet: featured.sets[0], metric: "estimate", estimate: 117, volume: 810,
  previous: { id: sessions[1].id, day: sessions[1].day, value: 104 }, change: 13, changePercent: 12.5, personalRecord: true };
Object.assign(featured.sets[0], { pageId: "page23", mediaIdentity: "set-ref", estimate: 117, previous: { load: 80, reps: 9 }, rir: 2 });
const source = "421c198e-f614-8155-982a-000b12e74f50";
const settings = { connected: true, logSource: "log", planSource: source };
await page.route("**/api/activity/history?*", route => {
  const count=Number(new URL(route.request().url()).searchParams.get("days")||30);
  const from=new Date(Date.parse("2026-11-24T00:00:00Z")-(count-1)*86400000).toISOString().slice(0,10);
  return route.fulfill({ json:{timezone:"Europe/Vienna",from,to:"2026-11-24",days:[
    {day:"2026-11-23",steps:8000,capturedAt:"2026-11-24T00:00:00Z",buckets:[{start:"2026-11-23T00:00:00Z",end:"2026-11-23T01:00:00Z",steps:8000,complete:true}]},
    {day:"2026-11-24",steps:2000,capturedAt:"2026-11-24T12:00:00Z",buckets:[{start:"2026-11-24T00:00:00Z",end:"2026-11-24T01:00:00Z",steps:2000,complete:false}]}
  ]} });
});
await page.route("**/api/training/sports?*", route => route.fulfill({ json: { items: sessions.map(s=>({id:s.id,day:s.day,sport:"Strength training",title:s.split,durationSeconds:s.durationSeconds,origin:"training",location:"",reviewRequired:false})).concat([{id:"ski-fixture",day:"2026-11-19",sport:"Alpine skiing",title:"",durationSeconds:14400,origin:"skiline",location:"",reviewRequired:false}]), nextOffset:null } }));
const skiFixture={id:"ski-fixture",day:"2026-11-19",sport:"Alpine skiing",title:"",durationSeconds:14400,durationKind:"provider",origin:"skiline",location:"Synthetic ski resort",reviewRequired:false,rpe:null,notes:"",sourceCount:1,timezone:"Europe/Vienna",startedAt:"2026-11-19T08:00:00Z",completedAt:"2026-11-19T12:00:00Z",intervalSource:"skiline_graph"};
await page.route("**/api/training/sports/ski-fixture",route=>route.fulfill({json:skiFixture}));
await page.route("**/api/training/sports/ski-fixture/annotations",route=>{assert.equal(route.request().method(),"PATCH");const {requestId,rpe,notes,...extra}=route.request().postDataJSON();assert.ok(requestId);assert.deepEqual(extra,{interval:{start:"08:30",end:"15:20",timezone:"Europe/Vienna"}});Object.assign(skiFixture,{rpe,notes,startedAt:"2026-11-19T07:30:00Z",completedAt:"2026-11-19T14:20:00Z",intervalSource:"manual"});return route.fulfill({json:{id:skiFixture.id}});});
await page.route("**/api/training/sports/skiline/ski-fixture",route=>route.fulfill({json:{records:[{id:"1",summary:{verticalMeters:9479,slopeDistance:42144,liftCount:23},graph:{minY:700,maxY:2200,graphData:[{x:3240,y:982,time:"09:00",lift:"Synthetic lift"},{x:3270,y:500,time:"09:05"}]}}]}}));
await page.route("**/api/training/sports/summary?*", route => route.fulfill({ json: { sessions: 0, reviewRequired: 0, sports: [], latest: [] } }));
await page.route("**/api/training/analytics", route => route.fulfill({
  json: { ...settings, sessions, omitted: 0,
    program: { days: [{ name: "Limbs B", weekday: "Freitag", sets: 15, slots: programSlots }], versions: ["2026-11-22", "2026-11-23"], sets: 15, omitted: 0 } },
}));
const studio = { id: 1, name: "GYMPOD Enns", timeZone: "Europe/Vienna" };
let currentZoneId = null;
const captured = [];
let discoveryRequests=0, discoveryFailure=false;
await page.route("**/api/analytics/discover", route=>{
  discoveryRequests++;
  const {range}=route.request().postDataJSON();
  if("lastDays" in range)assert.equal(range.lastDays,60);
  else {assert.ok(range.end<"2026-11-24");assert.equal((Date.parse(range.end)-Date.parse(range.start))/86400000,59);}
  return discoveryFailure?route.fulfill({status:503,json:{message:"Synthetic discovery failure"}}):route.fulfill({json:{insights:[]}});
});
await page.route("**/api/places/home-context", route => route.fulfill({ json: { currentZoneId, zones: [{ id: "zone-gym", name: "Training zone" }] } }));
const homePlaceZones=[{id:"zone-gym",name:"Training zone"},{id:"zone-school",name:"School"},{id:"zone-home",name:"Home"}];
const placeStart=Date.parse("2026-11-23T23:00:00Z");
const visitSpans=Array.from({length:8},(_,i)=>({type:"known",zoneId:homePlaceZones[i%3].id,start:placeStart+i*3600000,end:placeStart+i*3600000+1800000}));
const currentVisit={zoneId:"zone-home",start:placeStart+10*3600000,end:placeStart+12*3600000,open:true,method:"inferred"};
await page.route("**/api/places/config",route=>route.fulfill({json:{zones:homePlaceZones,settings:{timezone:"Europe/Vienna"},devices:[]}}));
await page.route("**/api/places/history?*",route=>route.fulfill({json:{timezone:"Europe/Vienna",today:"2026-11-24",from:"2026-11-24",to:"2026-11-24",start:placeStart,end:placeStart+13*3600000,calendarEnd:placeStart+86400000,current:currentVisit,spans:[...visitSpans,{...currentVisit,type:"known"}],sampleCount:10,totals:{known:6*3600000,movement:0,unknown:7*3600000},byZone:[{id:"zone-home",name:"Home",duration:2*3600000}],mobility:{observedMeters:0,tripCount:0,travelDuration:0,commuteDuration:0},periods:{daily:[{day:"2026-11-24",known:6*3600000,movement:0,unknown:0}]}}}));

await page.route("**/api/training/occupancy/headcount-studios", route => route.fulfill({ json: { studios: [studio] } }));
await page.route("**/api/training/occupancy/headcounts", route => {
  const input = route.request().postDataJSON();
  captured.push(input);
  return route.fulfill({ status: 201, json: { ...input, observedAt: "2026-11-24T12:00:00Z" } });
});
let savedStudio, savedBedtime, sparse = false, quieter = false;
let display = { unit: "percent", capacity: 25 };
const occupied = { studios: [studio], studio, state: "valid",
  latest: { percentage: 24, sampledAt: Date.parse("2026-11-24T11:58:00Z"), hourEnd: Date.parse("2026-11-24T13:00:00Z") },
  observed: [{ start: Date.parse("2026-11-24T11:00:00Z"), percentage: 18 }],
  experimental: { version: "fixture-v1", estimatedPeople: 4.2, plausibleRange: { low: 2, high: 7 }, observations: 3, visits: 1, evaluation: { model: { count: 3, mae: 2.5, bias: 0 }, provider: { count: 3, mae: 5.3, bias: 0 } } },
  forecasts: [
    { start: Date.parse("2026-11-24T13:00:00Z"), baseline: 35, provider: 20 },
    { start: Date.parse("2026-11-24T14:00:00Z"), baseline: 50, provider: 30 },
    { start: Date.parse("2026-11-24T15:00:00Z"), baseline: 28, provider: 27 },
    { start: Date.parse("2026-11-24T20:00:00Z"), baseline: null, provider: 15 },
    { start: Date.parse("2026-11-24T21:00:00Z"), baseline: null, provider: 8 },
  ] };
function occupancyView() {
  const bedtime = savedBedtime ?? null;
  if (!savedStudio) return { studios: [studio], studio: null, bedtime, display };
  return { ...occupied, bedtime, display, recommendation: sparse ? { kind: "bedtime" } : quieter
    ? { kind: "wait", start: Date.parse("2026-11-24T13:00:00Z"), percentage: 35 } : { kind: "now" },
    ...(quieter ? { latest: { ...occupied.latest, percentage: 70 } } : {}),
    ...(sparse ? { observed: [], forecasts: occupied.forecasts.slice(0, 2) } : {}),
  };
}
await page.route("**/api/training/occupancy", route => route.fulfill({ json: occupancyView() }));
const score = { hours: 2, mae: 10, bias: -5, rmse: 11.2 };
await page.route("**/api/training/occupancy?studioId=1", route => route.fulfill({
  json: { ...occupied, display, accuracy: [{ leadMinutes: 55, model: score, pairedModel: null, provider: null }] },
}));
await page.route("**/api/training/occupancy/history?*", route => {
  const params = new URL(route.request().url()).searchParams;
  const date = params.get("date");
  const lead = Number(params.get("lead"));
  const samples = [18, 30, 43, 36, 24, 35, 42, null, 65, 81, 72, 49, 33, 18];
  const slots = Array.from({ length: 24 }, (_, hour) => {
    const recorded = samples[hour - 7] ?? null;
    const error = recorded === null ? null : hour === 11 ? lead === 55 ? 10 : 5 : (hour % 4 - 1) * 4;
    return {
      start: Date.parse(date + "T00:00:00+01:00") + hour * 3_600_000,
      samples: recorded === null ? 0 : 9, recorded,
      model: error === null ? null : recorded + error, provider: null, error,
    };
  });
  return route.fulfill({ json: { date, today: "2026-11-24", firstDate: "2026-11-15", slots, score } });
});
const exportedHours = [{ start: "2026-11-23T10:00:00.000Z", actualPercentage: 24, modelPercentage: 29, samples: 9 }];
await page.route("**/api/training/occupancy/export?*", route => {
  const params = new URL(route.request().url()).searchParams;
  return route.fulfill({ json: { from: params.get("from"), to: params.get("to"),
    leadMinutes: Number(params.get("lead") ?? 55), hours: exportedHours } });
});
await page.route("**/api/training/occupancy/preference", route => {
  savedStudio = route.request().postDataJSON().studioId;
  return route.fulfill({ json: occupancyView() });
});
await page.route("**/api/training/occupancy/bedtime", route => {
  savedBedtime = route.request().postDataJSON().bedtime;
  return route.fulfill({ json: occupancyView() });
});
await page.route("**/api/training/occupancy/display", route => {
  if (route.request().method() === "PUT") display = route.request().postDataJSON();
  return route.fulfill({ json: display });
});
let saved;
await page.route("**/api/training/settings", route => {
  if (route.request().method() === "PUT") saved = route.request().postDataJSON().source;
  return route.fulfill({ json: settings });
});
await page.route("**/api/boostcamp/status", route => route.fulfill({ json: {
  notionConnected: true, boostcampConnected: true, dataSource: "log", intervalMinutes: 20, running: false,
} }));
await page.route("**/auth/get-session", route => route.fulfill({ json: { user: { id: "test", name: "Test", role: "admin" } } }));
await page.route("**/api/account/access", route => route.fulfill({ json: { modules: { boostcamp: true, files: true, journal: true } } }));
await page.route("**/api/nutrition/day?*", route=>route.fulfill({json:{day:"2026-11-24",count:1,totals:{kcal:450,protein:7,carbs:103,fat:1},completeness:"Unvollständig",confidence:"high",partial:true,entries:[]}}));
await page.route("**/api/nutrition/goals", route=>route.fulfill({json:{kcal:4250,protein:180,carbs:579,fat:135}}));
await page.route("**/api/digital-activity/overview?*", route=>route.fulfill({json:{unique:3600000,estimatedUnique:4140000,deviceTime:3600000,inferredDeviceTime:540000,unknown:720000,hasObservations:true,apps:[{name:"brave",milliseconds:3000000},{name:"rainbowsix",milliseconds:420000},{name:"windowsterminal",milliseconds:300000}],inferredApps:[{name:"brave",milliseconds:360000}],categories:[{name:"Browsing",milliseconds:3000000}],inferredCategories:[{name:"Browsing",milliseconds:360000}],lanes:[],daily:[]}}));
await page.route("**/api/fitness-media/training/counts", route => route.fulfill({json: {
  sets: [{ setId: "set23", pageId: "page23", identity: "set-ref", count: 1 }],
}}));

try {
  await page.goto(base + "/home");
  const gym = page.getByRole("region", { name: "Gym Occupancy" });
  assert.equal(await gym.getByRole("combobox").count(), 0, "Home leaves gym selection to Settings");
  await gym.getByRole("button", { name: "Choose a gym", exact: true }).click();
  const gymSettings = page.getByRole("region", { name: "Gym occupancy", exact: true });
  await gymSettings.getByLabel("Gym on Home").selectOption({ label: studio.name });
  await gymSettings.getByRole("button", { name: "Save gym occupancy" }).click();
  await gymSettings.getByText("Gym occupancy settings saved.").waitFor();
  assert.ok(await gymSettings.evaluate(el => el.scrollWidth <= el.clientWidth), "gym settings fit at 320px");
  await gymSettings.screenshot({ path: "/tmp/dacho-gym-settings.png" });
  await page.getByRole("navigation", { name: "Application tabs" }).getByRole("link", { name: "Home", exact: true }).click();
  assert.ok(await gym.evaluate(el => {
    const training = document.querySelector(".home-training");
    const goals = document.querySelector(".home-goals");
    return training && goals && (training.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) &&
      (el.compareDocumentPosition(goals) & Node.DOCUMENT_POSITION_FOLLOWING);
  }), "Gym Occupancy appears between Training and Goals");
  await gym.getByText("24%", { exact: true }).waitFor();
  await gym.getByText("Low occupancy", { exact: true }).waitFor();
  await gym.getByText("Updated 2 min ago", { exact: true }).waitFor();
  await gym.getByText("~4 people", { exact: true }).waitFor();
  await gym.getByText("Model estimate", { exact: true }).waitFor();
  assert.equal(await gym.getByText("Experimental model", { exact: true }).count(), 0, "Home omits model diagnostics");
  assert.equal(await gym.getByText("Expected to increase until 15:00", { exact: true }).count(), 0, "Home omits secondary trend copy");
  await gym.getByLabel("12:00 · Observed 18%", { exact: true }).waitFor();
  await gym.getByLabel("13:00 · Live 24%", { exact: true }).waitFor();
  await gym.getByLabel("14:00 · Forecast 35%", { exact: true }).waitFor();
  await gym.getByLabel("18:00 · No data", { exact: true }).waitFor();
  await gym.getByLabel("21:00 · Forecast 15%", { exact: true }).waitFor();
  await gym.getByText("Go now", { exact: true }).waitFor();
  assert.equal(await gym.locator(".gym-occupancy-bars li").count(), 11);
  assert.ok((await gym.locator(".gym-occupancy-bars").boundingBox()).height <= 44, "chart uses a compact height");
  assert.ok(await gym.evaluate(el => {
    const training = getComputedStyle(document.querySelector(".home-training"));
    const card = getComputedStyle(el);
    return training.backgroundColor === card.backgroundColor && training.borderColor === card.borderColor &&
      training.padding === card.padding;
  }), "occupancy matches the neighboring Home card treatment");
  assert.equal(await gym.locator(".gym-occupancy-bars .missing .gym-occupancy-meter").count(), 0);
  assert.ok(await gym.evaluate(el => el.scrollWidth <= el.clientWidth), "occupancy fits at 320px");
  assert.equal(savedStudio, 1);
  assert.equal(await gym.getByRole("form").count(), 0, "Home keeps bedtime settings in Activity");
  const customize = page.getByRole("button", { name: "Customize Home", exact: true });
  const homeEditor = page.getByRole("dialog", { name: "Add cards", exact: true });
  await customize.click();
  await page.getByRole("button", { name: "Training · Make half width", exact: true }).click();
  await page.getByRole("button", { name: "Gym Occupancy · Make half width", exact: true }).click();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 860 });
    const layout = await gym.evaluate(card => ({
      fits: card.scrollWidth <= card.clientWidth,
      chartFits: card.querySelector("figure").scrollWidth <= card.querySelector("figure").clientWidth,
      sameRow: ["top", "bottom"].every(edge => Math.abs(card.getBoundingClientRect()[edge] - document.querySelector(".home-training").getBoundingClientRect()[edge]) < 1),
      trailingSpace: card.getBoundingClientRect().bottom - card.querySelector("footer, .gym-occupancy-footer").getBoundingClientRect().bottom,
    }));
    assert.ok(layout.fits && layout.chartFits && layout.sameRow, "half-width gym fits beside Training at " + width + " " + JSON.stringify(layout));
    assert.ok(layout.trailingSpace <= 18, "gym card ends at its own content");
  }
  await gym.screenshot({ path: "/tmp/dacho-gym-half.png" });
  const trainingCard = page.locator(".home-training");
  const gymChart = gym.locator(".gym-occupancy-bars");
  const originalChartHeight = (await gymChart.boundingBox()).height;
  await trainingCard.evaluate(card => { card.style.minHeight = "360px"; });
  const [gymBounds, trainingBounds, chartBounds] = await Promise.all([gym.boundingBox(), trainingCard.boundingBox(), gymChart.boundingBox()]);
  assert.ok(Math.abs(gymBounds.height - trainingBounds.height) < 1, "desktop cards share a bottom edge");
  assert.ok(Math.abs(chartBounds.height - originalChartHeight) < 2 && chartBounds.height <= 100, "chart stays bounded when the neighboring card grows");
  await gym.screenshot({ path: "/tmp/dacho-gym-aligned.png" });
  await trainingCard.evaluate(card => { card.style.removeProperty("min-height"); });
  await customize.click();
  await page.getByRole("button", { name: "Add card", exact: true }).click();
  await homeEditor.getByRole("button", { name: "Next workout", exact: true }).click();
  await homeEditor.getByRole("button", { name: "Strength progress", exact: true }).click();
  await homeEditor.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await page.locator("[data-home-card=strength]").getByRole("button",{name:"Configure widget",exact:true}).click();
  const strengthSettings=page.getByRole("dialog",{name:"Strength progress · Settings"});
  await strengthSettings.getByLabel("Exercise").selectOption(series);
  await strengthSettings.getByRole("button",{name:"Close",exact:true}).click();
  const strengthCard=page.locator("[data-home-card=strength] .home-card");
  await strengthCard.locator(".home-number").filter({hasText:/117\s*kg e1RM/}).waitFor();
  assert.ok(await strengthCard.locator(".home-number small").evaluate(el=>parseFloat(getComputedStyle(el).marginInlineStart)>0),"shared metric unit spacing");
  const nextWorkoutCard=page.locator("[data-home-card=next-workout] .home-card");
  await nextWorkoutCard.getByText("Limbs B", { exact: true }).waitFor();
  assert.equal(await nextWorkoutCard.getByText("Next in program", { exact: true }).count(), 0);
  assert.equal(await nextWorkoutCard.getByRole("link", { name: "Next workout" }).getAttribute("href"), "/training");
  for(const width of [320,390,1280]){
    await page.setViewportSize({width,height:860});
    assert.ok(await strengthCard.evaluate(el=>el.scrollWidth<=el.clientWidth),"compact widget fits at "+width);
    assert.ok(await nextWorkoutCard.evaluate(el=>el.scrollWidth<=el.clientWidth),"Next workout fits at "+width);
    // The card measures itself after a resize. Count once the list has stopped changing.
    await nextWorkoutCard.evaluate(async card => {
      const count = () => [...card.querySelectorAll(".widget-record-list li")].filter(row => getComputedStyle(row).visibility === "visible").length;
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
      for (let same = 0, last = -1; same < 5; await frame()) {
        const now = count();
        same = now === last ? same + 1 : 0;
        last = now;
      }
    });
    const shown = await nextWorkoutCard.locator(".widget-record-list li:visible").count();
    assert.ok(width < 740 ? shown >= 2 : shown === 5, shown + " exercises at " + width);
    assert.equal(await nextWorkoutCard.locator(".widget-workout-more").count(), shown < 5 ? 1 : 0);
    if (shown < 5) await nextWorkoutCard.getByText(`+${5 - shown} more ${shown === 4 ? "exercise" : "exercises"}`, { exact: true }).waitFor();
    const [strengthBox,nextBox]=await Promise.all([strengthCard.boundingBox(),nextWorkoutCard.boundingBox()]);
    assert.ok(Math.abs(strengthBox.y-nextBox.y)<1&&Math.abs(strengthBox.height-nextBox.height)<1,"compact cards share row height at "+width);
    await nextWorkoutCard.screenshot({path:`/tmp/dacho-next-workout-${width}.png`});
  }
  await page.setViewportSize({width:390,height:860});
  await strengthCard.evaluate(el=>{el.style.minHeight="700px";});
  await page.waitForFunction(()=>[...document.querySelectorAll("[data-home-card=next-workout] .widget-record-list li")].filter(row=>getComputedStyle(row).visibility==="visible").length===5);
  assert.equal(await nextWorkoutCard.locator(".widget-workout-more").count(),0,"a taller neighbor reveals every exercise");
  await strengthCard.evaluate(el=>{el.style.removeProperty("min-height");});
  await nextWorkoutCard.locator(".widget-workout-more").waitFor();
  await page.setViewportSize({width:1280,height:860});
  await nextWorkoutCard.evaluate(el=>{el.style.minHeight="400px";});
  const [stretchA,stretchB]=await Promise.all([strengthCard.boundingBox(),nextWorkoutCard.boundingBox()]);
  assert.ok(Math.abs(stretchA.height-stretchB.height)<1,"compact neighboring widgets stretch");
  await nextWorkoutCard.evaluate(el=>{el.style.removeProperty("min-height");});
  await customize.click();
  await page.getByRole("button",{name:"Strength progress · Make full width",exact:true}).click();
  await page.getByRole("button",{name:"Done",exact:true}).click();
  for(const width of [320,390,1280]){
    await page.setViewportSize({width,height:860});
    assert.ok(await strengthCard.evaluate(el=>el.scrollWidth<=el.clientWidth),"full-width compact widget fits at "+width);
  }
  await customize.click();
  await page.getByRole("button",{name:"Add card",exact:true}).click();
  await homeEditor.getByRole("button",{name:"Remaining intake",exact:true}).click();
  await homeEditor.getByRole("button",{name:"Top applications",exact:true}).click();
  await homeEditor.getByRole("button",{name:"Close",exact:true}).click();
  await page.getByRole("button",{name:"Done",exact:true}).click();
  const remainingCard=page.locator("[data-home-card=remaining] .home-card");
  const appsCard=page.locator("[data-home-card=top-apps] .home-card");
  await remainingCard.locator(".widget-macro-grid").waitFor();
  const nutritionCard=page.locator("[data-home-card=nutrition] .home-card");
  await nutritionCard.locator(".widget-macro-grid").waitFor();
  for(const card of [nutritionCard,remainingCard]){
    assert.equal(await card.getAttribute("data-widget-shell"),"");
    assert.equal(await card.locator("[data-widget-region=header]").count(),1);
    assert.equal(await card.locator("[data-widget-region=body] .widget-intake").count(),1);
    assert.equal(await card.locator("[data-widget-region=footer]").count(),1);
    assert.equal(await card.locator(".widget-macro-grid .widget-progress").count(),3);
    assert.equal(await card.locator(".widget-metric-pair .widget-metric").count(),2);
  }
  const geometry=card=>card.evaluate(el=>{const base=el.getBoundingClientRect();return [".widget-metric-label",".widget-metric-value",".widget-intake > .widget-progress",".widget-macro-grid",".widget-macro-grid dt"].map(selector=>{const node=el.querySelector(selector);const bounds=node.getBoundingClientRect();const style=getComputedStyle(node);return {y:Math.round(bounds.top-base.top),font:style.fontSize,line:style.lineHeight};});});
  await customize.click();
  await page.getByRole("button",{name:"Nutrition · Make half width",exact:true}).click();
  await page.getByRole("button",{name:"Done",exact:true}).click();
  for(const width of [320,390,1280]){
    await page.setViewportSize({width,height:860});
    assert.deepEqual(await geometry(nutritionCard),await geometry(remainingCard),"nutrition variants share actual vertical geometry at "+width);
  }
  assert.ok(await page.locator(".home-card-content > .home-card").evaluateAll(cards=>cards.every(c=>c.hasAttribute("data-widget-shell"))),"all visible Home cards use the shell");
  await appsCard.getByText("Brave",{exact:true}).waitFor();
  assert.equal(await appsCard.locator(".widget-rank-list li").count(),3);
  assert.equal(await appsCard.locator(".widget-metric").count(),0,"ranking does not repeat screen time hero");
  assert.equal(await remainingCard.locator(".widget-macro-grid > div").count(),3);
  assert.ok(await appsCard.locator(".widget-rank-track").first().evaluate(el=>el.getBoundingClientRect().height>=6),"ranking bars remain visible");
  for(const width of [320,390,1280]){
    await page.setViewportSize({width,height:860});
    for(const c of [remainingCard,appsCard])assert.ok(await c.evaluate(el=>el.scrollWidth<=el.clientWidth),"half-width redesigned widget fits at "+width);
  }
  await customize.click();
  await page.getByRole("button",{name:"Remaining intake · Make full width",exact:true}).click();
  await page.getByRole("button",{name:"Top applications · Make full width",exact:true}).click();
  await page.getByRole("button",{name:"Done",exact:true}).click();
  for(const width of [320,390,1280]){
    await page.setViewportSize({width,height:860});
    for(const c of [remainingCard,appsCard])assert.ok(await c.evaluate(el=>el.scrollWidth<=el.clientWidth),"full-width redesigned widget fits at "+width);
  }
  await remainingCard.screenshot({path:"/tmp/dacho-remaining-redesign.png"});
  await appsCard.screenshot({path:"/tmp/dacho-apps-redesign.png"});
  await customize.click();
  await page.getByRole("button",{name:"Add card",exact:true}).click();
  const remainingTypes=["Gym Observation","Meal history","Nutrition consistency","Quick add food","Weight velocity","Measurements","Plan adherence","Current place","Daily mobility","Time distribution","Screen time","Activity breakdown","Last digital session","Quick journal","Journal history","Insight","Saved metric","Data coverage","Upcoming milestones"];
  for(const name of remainingTypes)await homeEditor.getByRole("button",{name,exact:true}).click();
  await homeEditor.getByRole("button",{name:"Close",exact:true}).click();
  const setWidths=async width=>{
    const target=page.getByRole("button",{name:new RegExp(" · Make "+width+" width$")});
    while(await target.count())await target.first().click();
  };
  await setWidths("half");
  await page.getByRole("button",{name:"Done",exact:true}).click();
  const expectedTypes=["nutrition","remaining","meals","consistency","quick-food","weight","weight-velocity","measurements","activity","training","gym","headcount","next-workout","strength","adherence","current-place","mobility","place-time","screen-time","activity-breakdown","current-session","top-apps","journal-quick","journal-prompts","journal-history","insight","saved-metric","coverage","goals","milestones","weeks"];
  const validateAll=async(widthMode)=>{
    for(const viewport of [320,390,1280]){
      await page.setViewportSize({width:viewport,height:860});
      const result=await page.locator(".home-card-slot").evaluateAll(slots=>slots.filter(s=>s.getClientRects().length).map(slot=>{
        const card=slot.querySelector(".home-card-content > .home-card");
        return {id:slot.dataset.homeCard,width:slot.dataset.width,shell:card?.hasAttribute("data-widget-shell"),header:card?.querySelectorAll(":scope > [data-widget-region=header]").length,body:card?.querySelectorAll(":scope > [data-widget-region=body]").length,fits:card&&card.scrollWidth<=card.clientWidth+1};
      }));
      assert.deepEqual(result.map(c=>c.id).sort(),[...expectedTypes].sort(),"all widget types render");
      assert.ok(result.every(c=>c.width===widthMode&&c.shell&&c.header===1&&c.body===1&&c.fits),"shared shell and width at "+viewport+" "+JSON.stringify(result.filter(c=>c.width!==widthMode||!c.shell||c.header!==1||c.body!==1||!c.fits)));
    }
  };
  await validateAll("half");
  const currentPlaceCard=page.locator("[data-home-card=current-place]");
  const screenTimeCard=page.locator("[data-home-card=screen-time]");
  await currentPlaceCard.getByText("Home",{exact:true}).first().waitFor();
  await screenTimeCard.getByText("Browsing",{exact:true}).waitFor();
  assert.equal(await screenTimeCard.getByText("Context switches",{exact:true}).count(),0);
  assert.equal(await currentPlaceCard.getByText("Last observed",{exact:true}).count(),0);
  const recentVisits=currentPlaceCard.locator(".widget-timeline li:not(.widget-timeline-hidden)");
  const neighbor=await currentPlaceCard.evaluate(slot=>{
    const rect=slot.getBoundingClientRect();
    const sibling=[...slot.parentElement.children].find(el=>el!==slot&&Math.abs(el.getBoundingClientRect().top-rect.top)<1);
    if(!sibling)return null;
    sibling.dataset.timelineTestNeighbor="true";
    return sibling.dataset.homeCard;
  });
  assert.ok(neighbor,"half-width Current place has a grid neighbor");
  await page.waitForFunction(()=>document.querySelector("[data-home-card=current-place] .widget-timeline li:not(.widget-timeline-hidden)"));
  const visitsBeforeResize=await recentVisits.count();
  const neighborCard=page.locator("[data-timeline-test-neighbor]");
  await neighborCard.evaluate(el=>el.style.minHeight="850px");
  await page.waitForFunction(count=>document.querySelectorAll("[data-home-card=current-place] .widget-timeline li:not(.widget-timeline-hidden)").length>count,visitsBeforeResize);
  assert.ok(await recentVisits.count()>visitsBeforeResize);
  await neighborCard.evaluate(el=>{el.style.minHeight="";delete el.dataset.timelineTestNeighbor;});
  await page.waitForFunction(count=>document.querySelectorAll("[data-home-card=current-place] .widget-timeline li:not(.widget-timeline-hidden)").length===count,visitsBeforeResize);

  await customize.click();
  await setWidths("full");
  await page.getByRole("button",{name:"Done",exact:true}).click();
  await validateAll("full");
  await page.waitForFunction(()=>document.querySelectorAll("[data-home-card=current-place] .widget-timeline li:not(.widget-timeline-hidden)").length===8);
  await customize.click();
  await page.getByRole("button", { name: "Add card", exact: true }).click();
  await homeEditor.getByRole("button", { name: "Restore default layout", exact: true }).click();
  await homeEditor.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  assert.ok((await gym.locator(".gym-occupancy-bars").boundingBox()).height > 64, "full-width desktop forecast uses available space");
  await gym.screenshot({ path: "/tmp/dacho-gym-full.png" });
  await customize.click();
  await page.getByRole("button", { name: "Add card", exact: true }).click();
  await homeEditor.getByRole("button", { name: "Gym Observation", exact: true }).click();
  await homeEditor.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button",{name:"Done",exact:true}).click();
  await page.locator("[data-home-card=headcount]").getByRole("button",{name:"Configure widget",exact:true}).click();
  const visibility = page.getByRole("dialog", { name: "Gym Observation · Visibility" });
  await visibility.getByLabel("Places zone").selectOption("zone-gym");
  await visibility.getByLabel("Studio", { exact: true }).selectOption("1");
  assert.equal(await visibility.getByLabel("Show at top when visible").isChecked(), true);
  await visibility.getByRole("button", { name: "Close", exact: true }).click();
  const headcount = page.locator(".gym-headcount");
  assert.equal(await headcount.count(), 0, "counter stays hidden outside its configured zone");
  currentZoneId = "zone-gym";
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await headcount.waitFor();
  assert.equal(await page.locator("[data-home-card]").first().getAttribute("data-home-card"), "headcount");
  await headcount.getByLabel("Observed people").fill("8");
  await headcount.getByRole("button", { name: "Save observation" }).click();
  await headcount.getByText("Saved 8 people", { exact: false }).waitFor();
  await headcount.getByLabel("Observed people").fill("9");
  await headcount.getByRole("button", { name: "Save observation" }).click();
  await headcount.getByText("Saved 9 people", { exact: false }).waitFor();
  assert.deepEqual(captured.map(({ studioId, zoneId, people }) => ({ studioId, zoneId, people })), [
    { studioId: 1, zoneId: "zone-gym", people: 8 },
    { studioId: 1, zoneId: "zone-gym", people: 9 },
  ]);
  assert.notEqual(captured[0].requestId, captured[1].requestId);
  currentZoneId = null;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await headcount.waitFor({ state: "detached" });
  await page.setViewportSize({ width: 320, height: 860 });
  await gym.getByRole("link", { name: "Gym Occupancy", exact: true }).click();
  const liveDetails = page.getByRole("region", { name: "Live occupancy" });
  await liveDetails.getByText("Expected to increase until 15:00", { exact: true }).waitFor();
  await liveDetails.getByText("Experimental model", { exact: true }).click();
  await liveDetails.getByText("Plausible range", { exact: true }).waitFor();
  await liveDetails.getByText("2–7 people", { exact: true }).waitFor();
  await liveDetails.getByText("Replay MAE", { exact: true }).waitFor();
  await liveDetails.getByRole("link", { name: "Bedtime" }).click();
  const settings = page.getByRole("region", { name: "Preferred sleep time" });
  await settings.getByLabel("Bedtime").fill("14:00");
  assert.ok(await settings.evaluate(el => el.scrollWidth <= el.clientWidth), "bedtime settings fit at 320px");
  await settings.getByRole("button", { name: "Save bedtime" }).click();
  await settings.getByText("Bedtime saved.", { exact: true }).waitFor();
  assert.equal(savedBedtime, "14:00");
  await settings.getByRole("button", { name: "Clear" }).click();
  await settings.getByText("Bedtime cleared.", { exact: true }).waitFor();
  assert.equal(savedBedtime, null);
  await settings.getByLabel("Bedtime").fill("14:00");
  await settings.getByRole("button", { name: "Save bedtime" }).click();
  await settings.getByText("Bedtime saved.", { exact: true }).waitFor();
  await gymSettings.getByLabel("Display unit").selectOption("people");
  await gymSettings.getByLabel("People at 100% occupancy").fill("50");
  await gymSettings.getByRole("button", { name: "Save gym occupancy" }).click();
  await gymSettings.getByText("Gym occupancy settings saved.").waitFor();
  assert.deepEqual(display, { unit: "people", capacity: 50 });
  sparse = true;
  await page.getByRole("navigation", { name: "Application tabs" }).getByRole("link", { name: "Home", exact: true }).click();
  await gym.getByText("Too close to bedtime · 14:00", { exact: true }).waitFor();
  await gym.getByText("12 people", { exact: true }).waitFor();
  assert.equal(await gym.locator(".gym-occupancy-bars li").count(), 6);
  assert.equal(await gym.locator(".gym-occupancy-meter").count(), 3);
  sparse = false;
  quieter = true;
  display = { unit: "percent", capacity: 25 };
  savedBedtime = "23:00";
  await page.reload();
  await gym.getByText("Quieter at 14:00 · ~35%", { exact: true }).waitFor();
  await page.goto(base + "/more?settings=preferences#occupancy-display");
  await gymSettings.getByLabel("Gym on Home").selectOption({ label: "None" });
  await gymSettings.getByRole("button", { name: "Save gym occupancy" }).click();
  await gymSettings.getByText("Gym occupancy settings saved.").waitFor();
  await page.goto(base + "/home");
  await gym.getByText("No gym selected", { exact: true }).waitFor();
  assert.equal(savedStudio, null);
  await page.goto(base + "/training");
  await page.getByRole("heading", { name: "History" }).waitFor();
  await page.getByRole("link", { name: /Alpine skiing/ }).click();
  await page.getByRole("heading", { name: "Alpine skiing",exact:true }).waitFor();
  await page.getByRole("heading", { name: "Ski day" }).waitFor();
  await page.getByRole("button",{name:"Add session effort"}).click();
  await page.getByLabel("Session effort (optional)").selectOption("7");
  await page.getByLabel("Notes",{exact:true}).fill("Good snow");
  assert.equal(await page.getByLabel("Activity start").inputValue(),"09:00");
  await page.getByLabel("Activity start").fill("08:30");
  await page.getByLabel("Activity end").fill("15:20");
  await page.getByRole("button",{name:"Save activity"}).click();
  await page.getByRole("button",{name:"Edit session effort"}).waitFor();
  assert.equal(skiFixture.rpe,7);assert.equal(skiFixture.notes,"Good snow");
  await page.getByText(/08:30.*(15:20|03:20)/).waitFor();
  assert.equal(await page.locator(".sport-detail .page-toolbar").count(),0);
  await page.locator(".sport-back").click();
  await page.getByRole("heading",{name:"History"}).waitFor();
  const nav = page.getByRole("navigation", { name: "Activity" });
  assert.equal(await nav.getByRole("link").count(), 3);
  assert.equal(await page.getByRole("navigation", { name: "Training" }).count(), 0);
  await page.getByRole("link", { name: /Steps today/ }).click();
  await page.getByRole("heading", { name: "Average daily steps" }).waitFor();
  await page.getByRole("combobox", { name: "Average period" }).selectOption("monthly");
  assert.equal(await page.getByRole("heading", { name: "Hourly steps" }).count(),0);
  assert.equal(await page.getByRole("heading", { name: "Weekday and hour" }).count(),0);
  await page.getByRole("link", { name: /Sessions/ }).click();
  await page.getByRole("link", { name: "Add activity" }).click();
  await page.getByRole("button", { name: "Alpine skiing", exact: true }).click();
  await page.getByRole("button", { name: "Save activity" }).waitFor();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  // The other tabs create the Sessions page with the sheet already requested.
  const addSheet = page.getByRole("dialog", { name: "Add activity" });
  for (const tab of ["Training", "Sleep"]) {
    await nav.getByRole("link", { name: tab, exact: true }).click();
    await page.waitForURL(url => url.hash === (tab === "Sleep" ? "#sleep" : "#workouts"));
    if (tab === "Sleep") await page.setViewportSize({ width: 1280, height: 860 });
    await page.getByRole("link", { name: "Add activity" }).click();
    await addSheet.getByRole("button", { name: "Close", exact: true }).click();
    await addSheet.waitFor({ state: "hidden" });
    await page.getByRole("link", { name: "Add activity" }).click();
    await addSheet.getByRole("button", { name: "Close", exact: true }).click();
    await addSheet.waitFor({ state: "hidden" });
    assert.equal(new URL(page.url()).searchParams.has("action"), false);
    await page.setViewportSize({ width: 320, height: 860 });
  }
  await nav.getByRole("link", { name: "Training", exact: true }).click();
  await page.getByRole("link", { name: "All exercises" }).click();
  const timeOrigin = await page.evaluate(() => performance.timeOrigin);
  const topSets = page.locator(".training-preview");
  await topSets.getByRole("heading", { name: "Recent top sets" }).waitFor();
  await topSets.getByText("90 kg × 9 reps", { exact: true }).waitFor();
  await topSets.getByText("+12.5% load × reps").waitFor();
  await page.setViewportSize({ width: 1280, height: 860 });
  const filters = await page.locator(".exercise-toolbar").evaluate(element => {
    const toolbar = element.getBoundingClientRect();
    const exercise = element.querySelector('select[aria-label="Exercise"]').getBoundingClientRect();
    const range = element.querySelector(".date-filter").getBoundingClientRect();
    return {
      leftInset: exercise.left - toolbar.left,
      rightInset: toolbar.right - range.right,
      baselineOffset: exercise.bottom - range.bottom,
    };
  });
  assert.ok(Math.abs(filters.leftInset) < 1, "exercise picker starts at the left edge");
  assert.ok(Math.abs(filters.rightInset) < 1, "date range ends at the right edge");
  assert.ok(Math.abs(filters.baselineOffset) < 1, "desktop filters share one baseline");
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 860 });
    const mobileFilters = await page.locator(".exercise-toolbar").evaluate(element => {
      const row = element.querySelector(".page-toolbar-controls").getBoundingClientRect();
      const [exercise, measure, reference, range] = [
        'select[aria-label="Exercise"]', ".exercise-measure select", ".exercise-reference select", ".date-filter select",
      ].map(selector => element.querySelector(selector).getBoundingClientRect());
      return {
        fullWidth: Math.abs(exercise.width - row.width) < 1,
        aligned: Math.abs(measure.bottom - range.bottom) < 1 && Math.abs(reference.bottom - range.bottom) < 1,
        ordered: measure.right <= reference.left && reference.right <= range.left && range.right <= row.right + 1,
      };
    });
    assert.deepEqual(mobileFilters, { fullWidth: true, aligned: true, ordered: true }, "two exercise filter rows at " + width + "px");
  }
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 860 });
    const layout = await topSets.evaluate(card => {
      const [left, right] = [...card.querySelectorAll(".training-set-arrow")].map(node => node.getBoundingClientRect());
      const content = card.querySelector(".training-set-comparison").getBoundingClientRect();
      const bounds = card.getBoundingClientRect();
      const previous = card.querySelector(".training-set-comparison > :last-child").getBoundingClientRect();
      return {
        leftInset: left.left - bounds.left,
        rightInset: bounds.right - right.right,
        contentBetweenArrows: left.right <= content.left && content.right <= right.left,
        arrowsAligned: left.top === right.top,
        comparisonInline: Math.abs(previous.top - content.top) < 1,
      };
    });
    assert.ok(layout.leftInset <= 18 && layout.rightInset <= 18, `arrows at card edges at ${width}px`);
    assert.ok(layout.contentBetweenArrows && layout.arrowsAligned, `comparison between the arrows at ${width}px`);
    assert.equal(layout.comparisonInline, width === 1280);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  }
  await page.setViewportSize({ width: 320, height: 860 });
  await topSets.getByRole("button", { name: "Next improved set" }).press("Enter");
  await topSets.getByText("Pull-up · Set 1", { exact: true }).waitFor();
  await topSets.getByText("2 / 2", { exact: true }).waitFor();
  assert.equal(await topSets.getByRole("link", { name: "Analyze exercise" }).getAttribute("href"), "/training?exercise=pull-up#exercises");
  await topSets.getByRole("button", { name: "Next improved set" }).click();
  await topSets.getByText("90 kg × 9 reps", { exact: true }).waitFor();
  await topSets.getByRole("button", { name: "Previous improved set" }).click();
  await topSets.getByText("Pull-up · Set 1", { exact: true }).waitFor();
  await topSets.getByRole("button", { name: "Previous improved set" }).click();
  await topSets.getByText("90 kg × 9 reps", { exact: true }).waitFor();
  assert.equal(await topSets.getByRole("link", { name: /2026/ }).getAttribute("href"), "/training?session=workout%3A20#sessions");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.equal(await page.getByRole("heading", { name: "Sync status" }).count(), 0);
  assert.equal(await page.getByLabel("Measure").count(), 1);
  await page.getByRole("link", { name: "Analyze exercise" }).click();
  await page.getByLabel("Exercise", { exact: true }).waitFor();
  await page.getByLabel("Compare recorded training days").check();
  assert.equal(await page.locator(".training-day-comparison dt").allTextContents().then(items => items.join(",")), "Limbs A,Limbs B");
  const chart = page.locator("canvas");
  await chart.focus();
  await chart.press("ArrowLeft");
  await page.locator("figcaption").getByText("80 kg", { exact: true }).waitFor();
  await page.getByLabel("Measure").selectOption("estimate");
  await page.locator("figcaption").getByText("117 kg", { exact: true }).waitFor();
  await page.getByLabel("Measure").selectOption("volume");
  await page.locator("figcaption").getByText("810 kg·reps", { exact: true }).waitFor();
  await page.getByLabel("Date range").selectOption("30");
  await page.getByLabel("Date range").selectOption("0");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

  await page.getByRole("link", { name: "Training", exact: true }).click();
  await page.getByRole("link", { name: "Gym occupancy" }).click();
  await page.getByRole("heading", { name: "Occupancy history" }).waitFor();
  await page.getByRole("button", { name: "Previous day" }).click();
  assert.equal(await page.getByLabel("History date").inputValue(), "2026-11-23");
  await page.getByRole("heading", { name: "Forecast performance" }).waitFor();
  await page.getByText("Detailed readings", { exact: true }).click();
  await page.getByRole("columnheader", { name: "Readings" }).waitFor();
  await page.getByText("Detailed readings", { exact: true }).click();
  await page.getByText("Advanced model statistics", { exact: true }).click();
  await page.getByRole("cell", { name: "+10 pp" }).waitFor();
  await page.getByRole("button", { name: "2h 55m", exact: true }).click();
  await page.getByRole("cell", { name: "+5 pp" }).waitFor();
  await page.getByRole("button", { name: "Archived", exact: true }).click();
  await page.getByText("No original dacho.me forecasts saved for this day and lead yet.").waitFor();
  await page.getByRole("button", { name: "Reconstructed", exact: true }).click();
  assert.equal(savedStudio, null, "Activity gym selection keeps the Home preference");
  await page.getByText("Advanced model statistics", { exact: true }).click();
  await page.getByText("Export JSON", { exact: true }).click();
  await page.getByLabel("Through", { exact: true }).fill("2026-11-24");
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download JSON" }).click();
  const download = await downloadPromise;
  assert.equal(download.suggestedFilename(), "dacho-occupancy-2026-11-23-to-2026-11-24.json");
  assert.deepEqual(JSON.parse(await readFile(await download.path(), "utf8")),
    { from: "2026-11-23", to: "2026-11-24", leadMinutes: 55, hours: exportedHours });
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 860 });
    await page.evaluate(() => scrollTo(0, 0));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path: `/tmp/dacho-activity-occupancy-${width}.png`, fullPage: true });
  }
  await page.getByRole("link", { name: "Training", exact: true }).click();
  await page.getByRole("heading", { name: "Current program" }).waitFor();
  const program = page.locator(".training-program");
  await program.getByRole("link", { name: "High-Bar Squat (Barbell)", exact: true }).waitFor();
  await program.getByText("Hanging Leg Raise", { exact: true }).waitFor();
  assert.equal(await program.getByText(/Technique focus/).count(), 1);
  assert.equal(await page.locator(".training-overview-section > .page-toolbar").count(), 0);
  for (const width of [320, 1024]) {
    await page.setViewportSize({ width, height: 860 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "training plan fits " + width + "px");
  }
  await program.getByRole("link", { name: /Limbs B.*sets/ }).click();
  await page.getByText("Quadrizeps", { exact: true }).waitFor();
  assert.equal(await page.getByText(/^Updated /).count(), 1);
  await page.getByText(/Technique focus/).waitFor();
  assert.equal(await page.getByText(/— RIR/).count(), 0);
  await page.locator("a.workout-back").click();
  await nav.getByRole("link", { name: "Sessions", exact: true }).click();
  const firstSession = page.getByRole("link", { name: /Limbs B.*1h 34m/ });
  await firstSession.waitFor();
  await page.getByRole("link", { name: /Limbs A.*Unknown duration/ }).waitFor();
  await page.setViewportSize({ width: 320, height: 860 });
  const search = page.getByRole("searchbox", { name: "Filter sessions" });
  await search.fill("Limbs B");
  await firstSession.click();
  const detail = page.locator(".workout-detail");
  await detail.getByRole("heading", { name: "Limbs B" }).waitFor();
  assert.equal(await nav.count(), 0);
  assert.equal(await search.count(), 0);
  await detail.getByText(/v1.0 baseline/).waitFor();
  await detail.getByText("1/3", { exact: true }).waitFor();
  await detail.getByRole("cell", { name: "90 kg", exact: true }).waitFor();
  await detail.getByText("PR", { exact: true }).waitFor();
  assert.match(await detail.getByRole("link", { name: "Journal" }).getAttribute("href"), /target=workout%3A23/);
  assert.match(await detail.getByRole("link", { name: "Recordings" }).getAttribute("href"), /mediaSession=session%3Aworkout%3A23/);
  assert.match(await detail.getByRole("link", { name: "Set 1: 1 attachment" }).getAttribute("href"), /mediaSet=page23/);
  const pager = detail.getByRole("region", { name: "Exercise pages" });
  assert.equal(await pager.evaluate(node => getComputedStyle(node).scrollSnapType), "x mandatory");
  const before = await pager.evaluate(node => node.clientHeight);
  await page.screenshot({path: "/tmp/dacho-workout-detail-mobile-dark.png", fullPage: true});
  await detail.getByRole("button", { name: "Exercise 2: Pull-up" }).click();
  await detail.getByText("Exercise 2 of 2").waitFor();
  await page.waitForFunction(height => document.querySelector(".workout-pager").clientHeight < height, before);
  await pager.press("ArrowLeft");
  await detail.getByText("Exercise 1 of 2").waitFor();

  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  await pager.scrollIntoViewIfNeeded();
  const box = await pager.boundingBox();
  const point = { x: box.x + box.width - 22, y: box.y + 55 };
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
  for (let step = 1; step <= 8; step++)
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: point.x - step * (box.width - 45) / 8, y: point.y }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await detail.getByText("Exercise 2 of 2").waitFor();
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: false });
  await detail.getByRole("button", { name: "Previous exercise" }).click();
  await detail.getByText("Exercise 1 of 2").waitFor();
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.evaluate(() => document.documentElement.dataset.theme = "light");
  await page.waitForFunction(() => {
    const pager = document.querySelector(".workout-pager");
    return pager && pager.scrollLeft < 1 && pager.clientHeight >= pager.firstElementChild.offsetHeight;
  });
  // Workout details fill the same content track as the rest of Activity.
  for (const width of [320, 390, 768, 1280, 1600]) {
    await page.setViewportSize({ width, height: 900 });
    const dimensions = await page.locator(".workout-detail-page").evaluate(node => {
      const parent = node.parentElement;
      const style = getComputedStyle(parent);
      const contentWidth = parent.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      return { width: node.getBoundingClientRect().width, contentWidth, overflow: document.documentElement.scrollWidth > innerWidth };
    });
    assert.ok(Math.abs(dimensions.width - dimensions.contentWidth) <= 2, "Workout fills Activity content width at " + width + "px: " + JSON.stringify(dimensions));
    assert.equal(dimensions.overflow, false, "No document overflow at " + width + "px");
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.screenshot({path: "/tmp/dacho-workout-detail-desktop-light.png", fullPage: true});
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

  await detail.getByRole("link", { name: "Sessions", exact: true }).click();
  await firstSession.waitFor();
  assert.equal(await search.inputValue(), "Limbs B");
  await firstSession.click();
  await detail.getByRole("heading", { name: "Limbs B" }).waitFor();
  await detail.getByRole("link", { name: slot.name, exact: true }).click();
  await page.getByRole("heading", { name: "Logged sets" }).waitFor();
  assert.equal(await page.getByRole("table").count(), 2);

  await page.setViewportSize({ width: 1280, height: 900 });
  assert.equal(await page.evaluate(() => performance.timeOrigin), timeOrigin);
  // Context-only Discovery failures must not leak into unrelated Home widgets.
  await page.goto(base+"/home");
  const homeKey="dacho-preference:test:home-layout";
  const setInsightLayout=async (visible,conditional)=>{
    await page.evaluate(({key,visible,conditional})=>{
      const current=JSON.parse(localStorage.getItem(key)||"[]");
      const nutrition={id:"nutrition",type:"nutrition",visible:true,width:"full"};
      const insight={id:"insight",type:"insight",visible,width:"half",...(conditional?{context:{condition:"insight-available"}}:{})};
      localStorage.setItem(key,JSON.stringify([nutrition,insight,...current.filter(c=>c.id!=="nutrition"&&c.id!=="insight").map(c=>({...c,visible:false}))]));
    },{key:homeKey,visible,conditional});
  };
  discoveryFailure=true;
  await setInsightLayout(true,true);
  const hiddenResponse=page.waitForResponse(r=>r.url().endsWith("/api/analytics/discover")&&r.status()===503);
  await page.reload();
  await (await hiddenResponse).finished();
  await page.locator(".home-nutrition .widget-macro-grid").waitFor();
  assert.equal(await page.locator("[data-home-card=insight]").count(),0);
  assert.equal(await page.locator(".widget-refresh-notice").count(),0);
  assert.equal(await page.getByRole("button",{name:"Retry summaries",exact:true}).count(),0);
  await setInsightLayout(false,false);
  const beforeHidden=discoveryRequests;
  await page.reload();
  await page.locator(".home-nutrition .widget-macro-grid").waitFor();
  assert.equal(discoveryRequests,beforeHidden,"disabled Insight is not queried");
  await setInsightLayout(true,false);
  await page.reload();
  const visibleInsight=page.locator("[data-home-card=insight]");
  await visibleInsight.getByText("Unable to refresh",{exact:true}).waitFor();
  assert.equal(await page.getByRole("button",{name:"Retry summaries",exact:true}).count(),0);
  discoveryFailure=false;
  await visibleInsight.getByRole("button",{name:"Retry",exact:true}).click();
  await visibleInsight.getByText("No ranked insights yet",{exact:true}).waitFor();
  console.log("Training tabs, progression, historical drilldown, plan settings and Home error isolation passed");
} finally {
  await browser.close();
}
