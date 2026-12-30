import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { defaultHomeLayout, restoreHomeLayout, homeReadNeeds, homeReadSourceKeys, homeContextMatches, homeCardMatches, dataConditionMatches } from "../src/features/home/layout.ts";
const compiled = await build({ entryPoints: [new URL("../src/features/home/model.ts", import.meta.url).pathname], bundle: true, write: false, format: "esm", platform: "node" });
const { trainingOverview, weightOverview, recordedDuration, weeklyOverview, movementForDay, homeDiscoveryRange, rankedInsight, recentWeightChange } = await import("data:text/javascript;base64," + Buffer.from(compiled.outputFiles[0].text).toString("base64"));
test("Home keeps saved card order and appends cards missing from an older layout", () => {
  const layout = restoreHomeLayout([
    { id: "activity", width: "full", visible: false },
    { id: "retired" },
    { id: "actions", width: "half", visible: true },
    { id: "activity", width: "half" },
    { id: "nutrition", width: "invalid" },
  ]);
  assert.deepEqual(layout.slice(0, 2), [
    { id: "activity", type: "activity", label: "Movement", width: "full", visible: false },
    { id: "nutrition", type: "nutrition", label: "Nutrition", width: "full", visible: true },
  ]);
  assert.deepEqual(layout.slice(2), defaultHomeLayout.filter(({ id }) => id !== "activity" && id !== "nutrition"));
  assert.ok(!layout.some(card => card.id === "actions"));
  assert.ok(!defaultHomeLayout.some(card => card.id === "actions"));
});

test("Home only labels rest days when a real weekly schedule is available", () => {
  const data = { sessions: [], program: { days: [{ name: "Limbs A", weekday: "Mittwoch" }] }, planError: null, logError: null };
  const view = trainingOverview(data, "2026-11-30");
  assert.equal(view.rest, true);
  assert.deepEqual(view.next, { name: "Limbs A", day: "2026-12-02" });
  assert.equal(trainingOverview({ ...data, program: { days: [] } }, "2026-11-30").rest, false);
  assert.equal(recordedDuration([{ durationSeconds: 5633 }, { durationSeconds: null }]), null);
  assert.equal(recordedDuration([{ durationSeconds: 5633 }]), 5633);
});
test("Home weight summaries exclude future measurements and do not invent projections", () => {
  const measurement = (day, kg) => ({ day, kg, time: "", recordedAt: day });
  const view = weightOverview([measurement("2026-11-29", 76.8), measurement("2026-12-01", 80)], "2026-11-30", 82);
  assert.equal(view.latest.kg, 76.8);
  assert.equal(view.projectedDay, null);
});

test("weekly summary uses closed ISO weeks, completed days and daily weight medians", () => {
  const food = (day, kcal, completeness = "Vollständig") => ({ day, count: 1, completeness, totals: { kcal } });
  const activity = (day, steps, complete = true) => ({ day, steps, buckets: [{ complete, steps }] });
  const weights = [76, 80, 78].map((kg, i) => ({ day: i < 2 ? "2026-11-23" : "2026-11-24", kg }));
  const rows = weeklyOverview("2026-12-01", [food("2026-11-23", 3000), food("2026-11-24", 3200), food("2026-11-25", 200, "Unvollständig"), food("2026-12-01", 9999)], [activity("2026-11-23", 8000), activity("2026-11-24", 9000), activity("2026-11-25", 1000, false)], weights, [{ day: "2026-11-24", durationSeconds: 15120 }]);
  assert.deepEqual([rows[0].year, rows[0].week, rows[0].start, rows[0].end], [2026, 48, "2026-11-23", "2026-11-29"]);
  assert.deepEqual([rows[0].kcal, rows[0].steps, rows[0].kg, rows[0].seconds], [3100, 8500, 78, 15120]);
  assert.deepEqual([rows[0].foodDays, rows[0].stepDays, rows[0].weightDays], [2, 2, 2]);
  assert.equal(rows[1].kcal, null);
  assert.equal(rows[1].seconds, 0);
  assert.equal(weeklyOverview("2026-12-01", [], [], [], undefined)[0].seconds, null);
  assert.equal(weeklyOverview("2026-12-01", [], [], [], [{ day: "2026-11-24", durationSeconds: null }])[0].seconds, null);
  const boundary = weeklyOverview("2021-01-04", [], [], [], []);
  assert.deepEqual([boundary[0].year, boundary[0].week], [2020, 53]);
});

test("workout markers use recorded timestamps and preserve point events", async () => {
  const built = await build({ entryPoints: [new URL("../src/features/activity/model.ts", import.meta.url).pathname], bundle: true, write: false, format: "esm", platform: "node" });
  const { workoutMarkers } = await import("data:text/javascript;base64," + Buffer.from(built.outputFiles[0].text).toString("base64"));
  const bucket = { start: "2026-11-30T10:00:00Z", end: "2026-11-30T11:00:00Z" };
  const session = { id: "known", startedAt: "2026-11-30T10:15:00Z", completedAt: "2026-11-30T10:45:00Z" };
  assert.deepEqual(workoutMarkers([session], bucket).map(({from,to,point}) => [from,to,point]), [[.25,.75,false]]);
  assert.deepEqual(workoutMarkers([{ ...session, completedAt: null, durationSeconds: 3600 }], bucket).map(({from,to,point}) => [from,to,point]), [[.25,.25,true]]);
  assert.deepEqual(workoutMarkers([{ id: "day-only", day: "2026-11-30", durationSeconds: 3600 }], bucket), []);
  assert.deepEqual(workoutMarkers([{ ...session, startedAt: bucket.end, completedAt: "2026-11-30T12:00:00Z" }], bucket), []);
});

test("legacy settings destinations resolve before mounting workspace modules", async () => {
  const built = await build({ entryPoints: [new URL("../src/shared/settings.ts", import.meta.url).pathname], bundle: true, write: false, format: "esm", platform: "node" });
  const { canonicalSettings } = await import("data:text/javascript;base64," + Buffer.from(built.outputFiles[0].text).toString("base64"));
  for (const [legacy, target] of [["/files#api-keys", "/more?settings=api-access"], ["/account#integrations", "/more?settings=integrations"], ["/training#activity-settings", "/more?settings=apple-health"], ["/training#training-notion", "/more?settings=preferences"]]) {
    const result = canonicalSettings(new URL(legacy, "https://app.dacho.me"));
    assert.equal(result.pathname + result.search + result.hash, target);
  }
});

test('Home weight uses actual measurement dates, a guarded seven-day average, and historical movement labels',()=>{
 const rows=[['2026-11-01',75],['2026-11-02',76],['2026-11-30',77]].map(([day,kg])=>({day,kg,time:'',recordedAt:day,id:day}));
 const view=weightOverview(rows,'2026-11-30',82);
 assert.deepEqual(view.series.map(point=>point.day),['2026-11-01','2026-11-02','2026-11-30'],'measurements keep their real dates');
 assert.equal(view.weeklyRate,null,'three scattered measurements are no weekly change');
 assert.equal(view.average,null,'one recent measurement does not become a seven-day average');
 const dense=weightOverview(['2026-11-28','2026-11-29','2026-11-30'].map(day=>({...rows[0],day,kg:77})),'2026-11-30',82);
 assert.equal(dense.average,77);assert.equal(dense.gap,5);assert.equal(dense.averageDays,3);
});

test('Home labels historical movement and never replaces an unobserved day with zero steps',()=>{
 const recorded={day:'2026-11-30',steps:6202,buckets:[{steps:6202,complete:true}]};
 const missing={day:'2026-12-01',steps:0,buckets:[{steps:null,complete:false}]};
 const latest=movementForDay([recorded,missing],'2026-12-01');
 assert.equal(latest.day.day,'2026-11-30');assert.equal(latest.historical,true);
 assert.equal(movementForDay([recorded],'2026-11-29').day,undefined);
 const zero={...recorded,day:'2026-12-01',steps:0,buckets:[{steps:0,complete:true}]};
 assert.equal(movementForDay([recorded,zero],'2026-12-01').historical,false);
});

test("Home reads only visible-card dependencies and preserves shared sources", () => {
  const available = { nutrition: true, weight: true, training: true };
  const only = (...ids) => defaultHomeLayout.map(card => ({ ...card, visible: ids.includes(card.id) }));
  assert.ok(Object.values(homeReadNeeds(only("gym", "goals"), available)).every(value => Array.isArray(value) ? !value.length : !value));
  assert.ok(Object.values(homeReadNeeds(only("actions"), available)).every(value => Array.isArray(value) ? !value.length : !value));
  const weeks = homeReadNeeds(only("weeks"), available);
  assert.equal(weeks.nutritionHistory, true);
  assert.equal(weeks.nutritionDay, false);
  assert.equal(weeks.weightHistory, true);
  assert.equal(weeks.training, true);
  assert.equal(weeks.activityHistory, true);
  assert.ok(Object.values(homeReadNeeds(only("weeks"), { nutrition: false, weight: false, training: false })).every(value => Array.isArray(value) ? !value.length : !value));
});

test("The Weight card plots daily medians with their trailing seven-day average", () => {
  const rows = [75, 79, 81].map((kg, i) => ({ day: i === 2 ? "2026-12-03" : "2026-12-01", kg, time: "", recordedAt: "" }));
  const view = weightOverview(rows, "2026-12-03");
  assert.deepEqual(view.series.map(({ day, kg }) => ({ day, kg })), [{ day: "2026-12-01", kg: 77 }, { day: "2026-12-03", kg: 81 }]);
  assert.equal(view.series[1].average, 79, "two measured days are averaged, not replaced by the last one");
  assert.equal(view.average, null);
  assert.equal(view.current, 81, "the last weight stands in for a missing average");
  const daily = Array.from({ length: 50 }, (_, i) => ({ day: new Date(Date.UTC(2026, 9, 15 + i)).toISOString().slice(0, 10), kg: 70 + i * .1, time: "", recordedAt: "" }));
  const long = weightOverview(daily, "2026-12-03");
  assert.equal(long.series.length, 35, "five weeks");
  assert.ok(Math.abs(long.series.at(-1).average - 74.6) < 1e-9);
  assert.ok(Math.abs(long.series[0].average - 71.2) < 1e-9, "the first average already uses the days before the chart");
  assert.equal(long.current, long.average);
  assert.ok(Math.abs(long.weeklyRate - .7) < .01);
});

test("Weight velocity folds into the Weight card without losing its place or room", () => {
  const card = (id, width = "half", more = {}) => ({ id, type: id, width, visible: true, ...more });
  const shown = cards => restoreHomeLayout(cards).filter(c => c.visible && ["weight", "gym", "weight-velocity"].includes(c.type)).map(c => [c.id, c.width]);
  assert.deepEqual(shown([card("gym"), card("weight"), card("weight-velocity")]).slice(0, 2), [["gym", "half"], ["weight", "full"]]);
  assert.deepEqual(shown([card("weight"), card("gym"), card("weight-velocity", "half", { visible: false })]), [["weight", "half"], ["gym", "half"]]);
  const only = restoreHomeLayout([card("weight-velocity", "half", { context: { weekdays: [1] } }), card("gym"), card("weight", "full", { visible: false })]);
  assert.deepEqual([only[0].id, only[0].width, only[0].visible, only[0].context], ["weight", "half", true, { weekdays: [1] }]);
  assert.equal(only.filter(c => c.type === "weight").length, 1);
  assert.equal(only.some(c => c.id === "weight-velocity"), false);
  assert.deepEqual(restoreHomeLayout(only), only, "saving and restoring again changes nothing");
});

test("Workout cards name exercises briefly and say what differed from the plan", async () => {
  const built = await build({ entryPoints: [new URL("../src/features/home/widgetModels.ts", import.meta.url).pathname], bundle: true, write: false, format: "esm", platform: "node" });
  const { widgetView, exerciseNames } = await import("data:text/javascript;base64," + Buffer.from(built.outputFiles[0].text).toString("base64"));
  assert.deepEqual(exerciseNames(["Leg Press (Machine)", "Row (Cable)", "Row (Barbell)", "(Warm-up)"]), ["Leg Press", "Row (Cable)", "Row (Barbell)", "(Warm-up)"]);
  const day = "2026-12-14", base = { day, today: day, saved: [] };
  const session = (date, estimate, extra = {}) => ({ id: date, day: date, split: "Torso A", exercises: [{ series: "bench", name: "Bench Press (Barbell)", performance: { metric: "estimate", estimate, bestSet: { load: 80, reps: 8 } } }], ...extra });
  const adherence = { prescribed: 18, matched: 16, skipped: ["Cable Fly (Cable)"], incomplete: [], additional: ["Dips"], substitutions: [{ planned: "Row (Cable)", recorded: "Pull-Up" }], ambiguous: 0 };
  const training = { program: { days: [] }, sessions: [session("2026-12-01", 90), session("2026-12-08", 97), session("2026-12-13", 95.5, { adherence })] };
  const strength = widgetView({ type: "strength", id: "strength", selection: "bench" }, { ...base, training });
  assert.deepEqual([strength.title, strength.value, strength.delta, strength.note], ["Bench Press", "95.5", "+5.5 kg", "Best set 80 kg × 8"]);
  assert.match(strength.context, /^since .*1/);
  const plan = widgetView({ type: "adherence", id: "adherence" }, { ...base, training });
  assert.deepEqual([plan.title, plan.value, plan.unit, plan.progress], ["Torso A", "16", "of 18 planned sets", 16 / 18]);
  assert.deepEqual(plan.rows, [{ label: "Skipped", value: "Cable Fly" }, { label: "Swapped", value: "Row → Pull-Up" }, { label: "Added", value: "Dips" }]);
  const insight = (spearman, score = .4) => widgetView({ type: "insight", id: "insight" }, { ...base, insight: { insights: [{ label: "Steps and sleep", spearman, score, pairedSamples: 46, coverage: .9, grain: "day" }] } });
  assert.equal(insight(.42).value, "Steps and sleep tend to rise together.");
  assert.match(insight(-.6).value, /opposite directions/);
  assert.match(insight(.42).context, /^Moderate link over 46 days/);
  assert.equal(insight(.42, null).value, undefined);
});

test("Gym shows the people learned from headcounts, on one scale with the forecast", async () => {
  const built = await build({ entryPoints: [new URL("../src/features/training/occupancy-model.ts", import.meta.url).pathname], bundle: true, write: false, format: "esm", platform: "node" });
  const { countedOccupancy, peopleLabel } = await import("data:text/javascript;base64," + Buffer.from(built.outputFiles[0].text).toString("base64"));
  const counted = countedOccupancy({ estimatedPeople: 4.2, observations: 3, peopleScale: .6 }, 25);
  assert.equal(counted.now(24), 4.2);
  assert.equal(counted.people(40), 6);
  assert.equal(counted.fill(counted.people(40)), 40, "a forecast bar keeps its share of a full gym");
  assert.equal(counted.fill(99), 100);
  assert.equal(countedOccupancy({ estimatedPeople: null, observations: 3, peopleScale: .6 }, 25).now(40), 6);
  assert.equal(countedOccupancy({ estimatedPeople: 9, observations: 0, peopleScale: .8 }, 25), undefined, "without a headcount nothing was corrected");
  assert.equal(countedOccupancy({ estimatedPeople: 9, observations: 3 }, 25), undefined);
  assert.equal(countedOccupancy(null, 25), undefined);
  assert.deepEqual([4.2, 1.2, .3].map(peopleLabel), ["~4 people", "~1 person", "0–1 people"]);
});

test("Home context matches zones and local time windows including overnight", () => {
  assert.equal(homeContextMatches(undefined, null, "12:00"), true);
  assert.equal(homeContextMatches({ zoneId: "gym" }, null, "12:00"), false);
  assert.equal(homeContextMatches({ zoneId: "gym", start: "06:00", end: "08:00" }, "gym", "07:59"), true);
  assert.equal(homeContextMatches({ zoneId: "gym", start: "06:00", end: "08:00" }, "gym", "08:00"), false);
  assert.equal(homeContextMatches({ zoneId: "gym", start: "06:00", end: "08:00" }, "home", "07:00"), false);
  assert.equal(homeContextMatches({ start: "22:00", end: "05:00" }, null, "01:00"), true);
  assert.equal(homeContextMatches({ start: "22:00", end: "05:00" }, null, "12:00"), false);
  const card = restoreHomeLayout([{ id: "headcount", visible: true, studioId: 7, context: { zoneId: "gym", start: "22:00", end: "05:00" }, pinWhenActive: false }])[0];
  assert.equal(card.pinWhenActive, false);
  assert.equal(homeCardMatches(card, "gym", "01:00"), true);
  assert.equal(homeCardMatches(card, null, "01:00"), false);
  assert.equal(homeCardMatches({ ...card, studioId: undefined }, "gym", "01:00"), false);
  assert.equal(defaultHomeLayout.find(card => card.id === "headcount").visible, false);
});

test("repeatable widgets restore independent selections and width while singleton types remain unique", () => {
  const saved = restoreHomeLayout([
    {id:"strength",type:"strength",selection:"Squat",width:"half",visible:true},
    {id:"strength:second",type:"strength",selection:"Bench",width:"full",visible:true},
    {id:"strength:second",type:"strength",selection:"Duplicate"},
    {id:"nutrition",type:"nutrition",visible:false},
    {id:"nutrition:duplicate",type:"nutrition",visible:true},
  ]);
  assert.deepEqual(saved.filter(c=>c.type==="strength").map(c=>[c.id,c.selection,c.width]),[["strength","Squat","half"],["strength:second","Bench","full"]]);
  assert.equal(saved.filter(c=>c.type==="nutrition").length,1);
  assert.equal(saved.find(c=>c.type==="nutrition").visible,false);
  assert.equal(saved.find(c=>c.type==="current-place").visible,false);
  assert.equal(saved.find(c=>c.type==="screen-time").visible,false);
  const needs=homeReadNeeds(saved.filter(c=>c.type==="strength"),{nutrition:true,weight:true,training:true});
  assert.equal(needs.training,true);
  assert.equal(needs.nutritionDay,false);
});
test("shared digital source is requested only when permitted and a digital card is visible", () => {
  const cards=defaultHomeLayout.filter(c=>["screen-time","activity-breakdown"].includes(c.type)).map(c=>({...c,visible:true}));
  assert.equal(homeReadNeeds(cards,{nutrition:false,weight:false,training:false,digital:true}).digital,true);
  assert.equal(homeReadNeeds(cards,{nutrition:false,weight:false,training:false,digital:false}).digital,false);
});

test("Data-driven visibility fails closed when data is missing and loads required sources",()=>{
  assert.equal(dataConditionMatches({condition:"intake-gap"},{}),false);
  assert.equal(dataConditionMatches({condition:"intake-gap",threshold:1000},{remainingKcal:1001}),true);
  assert.equal(dataConditionMatches({condition:"workout-recent",threshold:2},{workoutAgeHours:2.1}),false);
  assert.equal(dataConditionMatches({condition:"weight-missing"},{weightMissing:true}),true);
  assert.equal(homeContextMatches({weekdays:[1,3]},null,"12:00",1),true);
  assert.equal(homeContextMatches({weekdays:[1,3]},null,"12:00",2),false);
  const card=restoreHomeLayout([{id:"strength",type:"strength",context:{weekdays:[1,1,7],condition:"intake-gap",threshold:900}}])[0];
  assert.deepEqual(card.context,{weekdays:[1],condition:"intake-gap",threshold:900});
  assert.equal(homeReadNeeds([card],{nutrition:true,weight:false,training:true}).nutritionDay,true);
  assert.equal(homeReadNeeds([card],{nutrition:false,weight:false,training:true}).nutritionDay,false);
});

test("Home widget models preserve estimated activity evidence and use different visual payloads",async()=>{
 const built=await build({entryPoints:[new URL("../src/features/home/widgetModels.ts",import.meta.url).pathname],bundle:true,write:false,format:"esm",platform:"node"});
 const {widgetView,combinedRanks,nutritionWidgetView}=await import("data:text/javascript;base64,"+Buffer.from(built.outputFiles[0].text).toString("base64"));
 const day="2026-12-14";
 const base={day,today:day,saved:[]};
 const card=(type)=>({type,id:type,width:"half",label:type,visible:true});
 const source={...base,digital:{unique:60*60000,estimatedUnique:69*60000,hasObservations:true,apps:[{name:"brave",milliseconds:50*60000},{name:"rainbowsix",milliseconds:7*60000}],inferredApps:[{name:"brave",milliseconds:6*60000}],categories:[{name:"Browsing",milliseconds:50*60000}],inferredCategories:[{name:"Browsing",milliseconds:6*60000}],deviceTime:60*60000,inferredDeviceTime:9*60000,unknown:12*60000,lanes:[]}};
 assert.deepEqual(combinedRanks(source.digital.apps,source.digital.inferredApps).map(r=>[r.name,r.milliseconds]),[["brave",56*60000],["rainbowsix",7*60000]]);
 const ranks=widgetView(card("top-apps"),source);
 assert.equal(ranks.value,undefined,"rank widget does not duplicate the large screen time metric");
 assert.equal(ranks.rows[0].label,"Brave");
 assert.equal(ranks.rows[0].value,"56m");
 assert.ok(ranks.rows[0].fraction>ranks.rows[1].fraction);
 const breakdown=widgetView(card("activity-breakdown"),source);
 assert.equal(breakdown.segments[0].value,"56m");
 assert.equal(breakdown.segments[0].fraction,1);
 assert.equal(breakdown.value,"100%");
 assert.equal(breakdown.detail,"Browsing · largest category");
 assert.equal(recentWeightChange([{x:1,kg:76},{x:2,kg:76},{x:3,kg:76},{x:8,kg:77},{x:9,kg:77},{x:10,kg:77}],14),1);
 assert.equal(recentWeightChange([{x:1,kg:76}],14),null);
 const brief=widgetView(card("current-session"),{...source,digital:{...source.digital,lanes:[{start:0,end:23000,state:"active",app:"brave",domain:null}]}});
 assert.equal(brief.rows[0].value,"23s");
 const screen=widgetView(card("screen-time"),source);
 assert.equal(screen.value,"1h 9m");
 assert.equal(screen.context,undefined);
 assert.deepEqual(screen.segments.map(item=>[item.label,item.value,item.fraction]),[["Browsing","56m",1]]);
 assert.equal(screen.rows,undefined);
 assert.equal(screen.note,undefined);
 const missing=widgetView(card("screen-time"),base);
 assert.equal(missing.value,"—");
 const remaining=widgetView(card("remaining"),{...base,nutrition:{totals:{kcal:450,protein:7,carbs:103,fat:1},entries:[]},targets:{kcal:4250,protein:180,carbs:579,fat:135}});
 assert.equal(remaining.rows[0].amount,"173");
 assert.equal(remaining.rows[0].secondary,"left");
 assert.equal(remaining.progress,450/4250);
 const intake=nutritionWidgetView("nutrition",{day,nutrition:{totals:{kcal:450,protein:7,carbs:103,fat:1},entries:[]},targets:{kcal:4250,protein:180,carbs:579,fat:135}});
 assert.deepEqual([intake.value,intake.unit,intake.context,intake.delta],["3,800","kcal remaining","450 / 4,250 kcal","11%"]);
 assert.equal(intake.rows[0].value,"7 / 180 g");
 assert.equal(remaining.companion.value,"450");
 const logged=today=>nutritionWidgetView("nutrition",{day,today,nutrition:{totals:{kcal:450},entries:[],partial:true}}).note;
 assert.deepEqual([logged(day),logged("2099-01-01")],[undefined,"Partial food log"]);
 assert.deepEqual(intake.rows.map(r=>r.fraction),remaining.rows.map(r=>r.fraction));
 const day2=(kcal,targets)=>nutritionWidgetView("nutrition",{day,nutrition:{totals:{kcal,protein:7,carbs:null,fat:1},entries:[]},targets});
 const goal={kcal:2000,protein:180,carbs:579,fat:135};
 assert.deepEqual([day2(2300,goal).value,day2(2300,goal).unit,day2(2300,goal).delta,day2(2300,goal).progress],["300","kcal over target","115%",1]);
 assert.deepEqual([day2(450).value,day2(450).unit,day2(450).context,day2(450).progress],["450","kcal eaten",undefined,undefined],"no target, nothing remaining");
 assert.deepEqual([day2(null,goal).value,day2(null,goal).context],["—","Target 2,000 kcal"]);
 assert.equal(day2(450,goal).rows[1].value,"— / 579 g","a missing macro is not zero");
 assert.equal(day2(450).rows[0].value,"7 g");
 assert.equal(intake.rows[0].amount,"7");
 const coverage=widgetView(card("coverage"),base);
 assert.equal(coverage.dates.length,7);
});

test("Discovery Home queries use 60 elapsed calendar days, never today's incomplete records",()=>{
  assert.deepEqual(homeDiscoveryRange("2026-12-14","2026-12-14"),{lastDays:60});
  assert.deepEqual(homeDiscoveryRange("2026-12-13","2026-12-14"),{start:"2026-10-15",end:"2026-12-13"});
  assert.deepEqual(homeDiscoveryRange("2026-01-01","2026-01-02"),{start:"2025-11-03",end:"2026-01-01"});
});
test("Conditional visibility probes do not load hidden widget content or become unrelated widget errors",()=>{
  const available={nutrition:true,weight:true,training:true,analytics:true,digital:true};
  const candidate={...defaultHomeLayout.find(card=>card.id==="top-apps"),visible:true,context:{condition:"intake-gap"}};
  const hidden=homeReadNeeds([],available,[candidate]);
  assert.deepEqual(homeReadSourceKeys(hidden),["nutrition"]);
  const visible=homeReadNeeds([candidate],available,[candidate]);
  assert.deepEqual(homeReadSourceKeys(visible),["nutrition","digital"]);
  const insight={...defaultHomeLayout.find(card=>card.id==="insight"),visible:true,context:{condition:"insight-available"}};
  assert.deepEqual(homeReadSourceKeys(homeReadNeeds([],available,[insight])),["insight"]);
  assert.deepEqual(homeReadSourceKeys(homeReadNeeds([],available,[{...insight,visible:false}])),[]);
  assert.deepEqual(homeReadSourceKeys(homeReadNeeds([defaultHomeLayout.find(card=>card.id==="nutrition")],available,[])),["nutrition"]);
  assert.equal(homeReadNeeds([defaultHomeLayout.find(card=>card.id==="weeks")],available,[]).nutritionSettings,false);
});

test("Next Workout resolves raw Boostcamp position instead of indexing sorted names",async()=>{
 const built=await build({entryPoints:[new URL("../src/features/home/widgetModels.ts",import.meta.url).pathname],bundle:true,write:false,format:"esm",platform:"node"});
 const {widgetView}=await import("data:text/javascript;base64,"+Buffer.from(built.outputFiles[0].text).toString("base64"));
 const today="2026-12-14";
 const card={type:"next-workout",id:"next-workout",width:"half",label:"Next workout",visible:true};
 const workout=(name,providerDay,exercise,weekday="")=>({name,providerDay,weekday,sets:3,slots:[{name:exercise,sets:3,reps:[8,10]}]});
 const days=[workout("Torso A",5,"Bench Press"),workout("Limbs A",0,"Squat"),workout("Limbs A",2,"Leg curl")];
 const get=(nextDay,options={})=>widgetView(card,{day:today,today,saved:[],training:{sessions:[],program:{source:"boostcamp",nextDay,days}},...options});
 assert.equal(get(0).value,"Limbs A");
 assert.equal(get(0).rows[0].label,"Squat");
 assert.equal(get(2).rows[0].label,"Leg curl");
 const exercises=count=>get(0,{training:{sessions:[],program:{source:"boostcamp",nextDay:0,days:[{...days[1],slots:Array.from({length:count},(_,i)=>({name:"Exercise "+i,sets:3,reps:[8,10]}))}]}}}).rows.length;
 assert.deepEqual([6,7,8].map(exercises),[6,7,6],"a single remaining exercise is listed, not counted");
 assert.equal(get(2).detail,"3 sets","the card title is not repeated above the workout");
 assert.equal(get(5).value,"Torso A");
 assert.equal(get(1).value,"—","missing raw position never falls back to array offset");
 assert.equal(get(0,{day:"2026-12-13"}).value,"—","today's pointer is not projected into history");
 const schedule=[workout("Limbs A",0,"Squat","Montag"),workout("Torso A",5,"Bench Press","Mittwoch")];
 const scheduled=(sessions=[])=>get(5,{training:{sessions,program:{source:"boostcamp",nextDay:5,days:schedule}}});
 assert.equal(scheduled().value,"Limbs A");
 assert.equal(scheduled().detail,"Scheduled today · 3 sets");
 assert.equal(scheduled([{day:today,split:"Unrelated",exercises:[]}]).value,"Limbs A");
 assert.equal(scheduled([{day:today,split:"Limbs A",exercises:[]}]).value,"Torso A");
});

const stepsCompiled = await build({ entryPoints: [new URL("../src/features/activity/model.ts", import.meta.url).pathname], bundle: true, write: false, format: "esm", platform: "node" });
const { stepPeriods, recentStepAverage, previousStepWindow } = await import("data:text/javascript;base64," + Buffer.from(stepsCompiled.outputFiles[0].text).toString("base64"));
test("step averages exclude incomplete and missing days, and group calendar weeks and months", () => {
  const day = (date, steps, complete = true) => ({ day: date, steps, buckets: [{ steps, complete }] });
  const history = { from: "2026-11-24", to: "2026-12-03", days: [day("2026-11-26", 6000), day("2026-11-29", 10000), day("2026-11-30", 8000), day("2026-12-01", 12000), day("2026-12-02", 1000, false), day("2026-12-03", 2000, false)] };
  assert.equal(recentStepAverage(history), 9000);
  assert.deepEqual(stepPeriods(history, "weekly"), [{start:"2026-11-23",average:8000,count:2},{start:"2026-11-30",average:10000,count:2}]);
  assert.deepEqual(stepPeriods(history, "monthly"), [{start:"2026-11",average:8000,count:3},{start:"2026-12",average:12000,count:1}]);
  assert.equal(recentStepAverage({...history,days:[]}),null);
  assert.ok(stepPeriods({...history,days:[]},"weekly").every(period=>period.average===null));
});

test("Screen time compares recorded prior days and unions late activity in the account timezone",async()=>{
 const built=await build({entryPoints:[new URL("../src/features/home/widgetModels.ts",import.meta.url).pathname],bundle:true,write:false,format:"esm",platform:"node"});
 const {widgetView,lateDesktopTime}=await import("data:text/javascript;base64,"+Buffer.from(built.outputFiles[0].text).toString("base64"));
 const day="2026-12-14", minute=60000;
 const at=(hhmm)=>Date.parse(day+"T"+hhmm+":00+01:00");
 const lane=(start,end,state="active",inferred=false)=>({start:at(start),end:at(end),state,app:"code",domain:null,...(inferred?{inferred:true}:{})});
 const digital={unique:60*minute,estimatedUnique:70*minute,hasObservations:true,apps:[],categories:[{name:"School",milliseconds:60*minute},{name:"Gaming",milliseconds:20*minute}],inferredCategories:[{name:"School",milliseconds:10*minute}],timezone:"Europe/Vienna",start:at("00:00"),end:at("23:45"),calendarEnd:at("00:00")+86400000,lanes:[lane("21:50","22:10"),lane("22:05","22:25"),lane("22:20","22:30","unknown",true),lane("22:30","22:45","afk"),lane("23:00","23:15","unknown")],previousDaily:[{day:"2026-12-13",unique:60*minute,deviceTime:60*minute,afk:0},{day:"2026-12-12",unique:0,deviceTime:0,afk:60*minute},{day:"2026-12-11",unique:0,deviceTime:0,afk:0},{day:"2026-12-06",unique:100*minute,deviceTime:100*minute,afk:0}]};
 assert.equal(lateDesktopTime(digital),30*minute);
 assert.equal(lateDesktopTime({...digital,lanesTruncated:true}),undefined);
 assert.equal(lateDesktopTime({...digital,hasObservations:false}),undefined);
 assert.equal(lateDesktopTime({...digital,end:at("21:59"),lanes:[]}),0);
 const card={type:"screen-time",id:"screen-time",width:"half",label:"Screen time",visible:true};
 const base={day,today:day,saved:[]};
 const view=widgetView(card,{...base,digital});
 assert.equal(view.context,"40m above average");
 assert.deepEqual(view.rows,[{label:"After 22:00",value:"30m"}]);
 assert.deepEqual(view.segments.map(x=>x.label),["School","Gaming"]);
 assert.equal(view.segments[0].fraction,70/90);
 assert.equal(widgetView(card,{...base,digital:{...digital,hasObservations:false}}).value,"—");
 const none={...digital,estimatedUnique:0,unique:0,categories:[],inferredCategories:[]};
 const running=widgetView(card,{...base,digital:none}),past=widgetView(card,{...base,today:"2026-12-15",digital:none});
 assert.deepEqual([running.value,running.note],["0m","No activity recorded yet."]);
 assert.match(running.context,/^Average /,"a running day is not below the average of whole days");
 assert.match(past.context,/ below average$/);
});

test("Current place shows reverse chronological recorded visits without duplicating the current visit",async()=>{
 const built=await build({entryPoints:[new URL("../src/features/home/widgetModels.ts",import.meta.url).pathname],bundle:true,write:false,format:"esm",platform:"node"});
 const {widgetView,placeHistory}=await import("data:text/javascript;base64,"+Buffer.from(built.outputFiles[0].text).toString("base64"));
 const day="2026-12-14",at=(hhmm)=>Date.parse(day+"T"+hhmm+":00+01:00");
 const span=(zoneId,start,end,type="known")=>({zoneId,start:at(start),end:at(end),type});
 const zones=[{id:"home",name:"Home"},{id:"school",name:"School"}];
 const report={timezone:"Europe/Vienna",start:at("00:00"),end:at("21:00"),current:{zoneId:"home",start:at("18:00"),end:at("20:00"),open:true},spans:[span("home","18:00","20:00"),span("home","06:00","07:00"),span("school","08:00","10:00"),span("school","10:00","12:00"),span("home","12:00","13:00","unknown"),span("missing","14:00","15:00")]};
 assert.deepEqual(placeHistory(report,zones).map(x=>[x.label,x.secondary]),[["School","4h 0m"],["Home","1h 0m"]]);
 const card={type:"current-place",id:"current-place",width:"half",label:"Current place",visible:true};
 const base={day,today:day,saved:[],places:{report,zones}};
 const view=widgetView(card,base);
 assert.equal(view.value,"Home");
 assert.match(view.context,/^Since /);
 assert.equal(view.note,undefined);
 assert.equal(view.timeline.length,2);
 const strip=widgetView(card,{...base,places:{report:{...report,calendarEnd:report.start+86400000},zones}}).daySegments;
 assert.deepEqual(strip.map(x=>[x.kind,Math.round(x.start*10)/10,Math.round(x.width*10)/10]).sort((a,b)=>a[1]-b[1]),[["place",25,4.2],["place",33.3,8.3],["place",41.7,8.3],["current",75,8.3]],"only known places, on a 24-hour scale");
 assert.equal(widgetView(card,{...base,places:{report:{...report,current:null},zones}}).timeline.length,3);
 assert.equal(widgetView(card,{...base,day:"2026-12-13"}).timeline,undefined);
});


test("settings registry groups integrations and respects module grants", async () => {
  const built = await build({ entryPoints: [new URL("../src/shared/settings.ts", import.meta.url).pathname], bundle: true, write: false, format: "esm", platform: "node" });
  const { settingsGroups, integrationGroups, visibleSettingsGroups, settingsParent, settingsHref, settingsEntry, canonicalSettings } = await import("data:text/javascript;base64," + Buffer.from(built.outputFiles[0].text).toString("base64"));
  const keys = groups => groups.flatMap(group => group.rows.map(row => row.key));
  assert.deepEqual(keys(settingsGroups).filter(key => keys(integrationGroups).includes(key)), []);
  assert.ok(keys(integrationGroups).includes("skiline"));
  assert.ok(keys(integrationGroups).includes("notion"));
  assert.equal(settingsParent("skiline"), "integrations");
  assert.equal(settingsParent("account"), "all");
  assert.deepEqual(settingsGroups.find(group => group.label === "Personal").rows.map(row => row.key), ["account", "appearance", "workspace"]);
  for (const legacy of ["/account", "/account#security", "/account#account-security", "/more?settings=profile", "/more?settings=general", "/more?settings=security"]) {
    const result = canonicalSettings(new URL(legacy, "https://app.dacho.me"));
    assert.equal(result.pathname + result.search, "/more?settings=account");
  }
  assert.deepEqual(keys(visibleSettingsGroups(integrationGroups, () => false)), ["assistant-guide", "notion", "mcp"]);
  assert.equal(settingsHref(settingsEntry("owntracks")), "/more?settings=owntracks");
  assert.equal(canonicalSettings(new URL("https://app.dacho.me/more?settings=journal")).search, "?settings=journal");
  assert.deepEqual(settingsGroups.flatMap(group=>group.rows.map(row=>row.key)), ["account","appearance","workspace","preferences","places","activity-rules","journal","integrations","data"]);
  assert.equal(canonicalSettings(new URL("https://app.dacho.me/more?settings=body")).pathname, "/goals");
  assert.equal(canonicalSettings(new URL("https://app.dacho.me/more?settings=nutrition")).search, "?settings=preferences");
});

test("Movement uses seven previous calendar days, including the oldest day but never the anchor", () => {
  const day = (date, steps, complete = true) => ({ day: date, steps, buckets: [{ steps, complete }] });
  const anchor = "2026-12-03";
  const dates = ["2026-11-26", "2026-11-27", "2026-11-28", "2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02"];
  const days = [
    day("2026-11-25", 99000),
    ...dates.map((date, index) => day(date, index * 1000)),
    day(anchor, 99000),
    day("2026-12-04", 99000),
  ];
  const complete = previousStepWindow(days, anchor);
  assert.deepEqual(complete, { dates, values: [0, 1000, 2000, 3000, 4000, 5000, 6000], count: 7, average: 3000 });
  assert.equal(recentStepAverage({ to: anchor, days }), complete.average);
  const partial = previousStepWindow(days.filter(d => d.day !== dates[1]).map(d => d.day === dates[6] ? day(d.day, 6000, false) : d), anchor);
  assert.deepEqual(partial.values, [0, null, 2000, 3000, 4000, 5000, null]);
  assert.equal(partial.count, 5);
  assert.equal(partial.average, 2800);
  assert.deepEqual(previousStepWindow([], anchor), { dates, values: Array(7).fill(null), count: 0, average: null });
});

test("the sleep check is a contextual card that stays editable", () => {
  const available = { nutrition: false, weight: false, training: true };
  const added = restoreHomeLayout([{ id: "nutrition", type: "nutrition", visible: true }]).find(card => card.id === "sleep");
  assert.deepEqual([added.visible, added.pinWhenActive, added.context], [true, true, { condition: "sleep-check" }]);
  assert.equal(homeReadNeeds([], available, [added]).sleep, true);
  assert.equal(homeReadNeeds([], { ...available, training: false }, [added]).sleep, false);
  assert.equal(dataConditionMatches(added.context, {}), false);
  assert.equal(dataConditionMatches(added.context, { sleepCheck: true }), true);
  // Removing the rule keeps the card on Home all day; hiding it keeps it hidden.
  const saved = restoreHomeLayout([{ id: "sleep", type: "sleep", visible: false, pinWhenActive: false }])[0];
  assert.deepEqual([saved.visible, saved.pinWhenActive, saved.context], [false, false, undefined]);
});
test("an association without a score is not a ranked insight", () => {
  const unranked = { id: "curated", score: null }, ranked = { id: "ranked", score: 0.4 };
  assert.equal(rankedInsight(undefined), undefined);
  assert.equal(rankedInsight({ insights: [] }), undefined);
  assert.equal(rankedInsight({ insights: [unranked] }), undefined);
  assert.equal(rankedInsight({ insights: [unranked, ranked] }), ranked);
});
test("quick add loads the day and the goal it compares an amount with", () => {
  const needs = homeReadNeeds([{ id: "quick-food", type: "quick-food", label: "", width: "full", visible: true }], { nutrition: true, weight: false, training: false });
  assert.equal(needs.foods, true);
  assert.equal(needs.nutritionDay, true);
});
test("the foods of quick add survive a reload, and damaged settings do not", () => {
  const restore = quickFood => restoreHomeLayout([{ id: "quick-food", visible: true, quickFood }])[0].quickFood;
  const saved = { source: "fixed", count: 8, foodIds: ["b", "a"] };
  assert.deepEqual(restore(saved), saved);
  assert.deepEqual(restore({ source: "most-logged", count: 99, foodIds: ["a", "a", 7, ""] }), { source: "most-logged", foodIds: ["a"] });
  assert.equal(restore({ source: "fixed", foodIds: Array.from({ length: 20 }, (_, i) => "food" + i) }).foodIds.length, 12);
  assert.equal(restore({ source: "other" }), undefined);
  assert.equal(restore(undefined), undefined);
  assert.equal(restoreHomeLayout([{ id: "weight", visible: true, quickFood: saved }])[0].quickFood, undefined);
});

test("the Weight card and page describe an average, a single weight, a range and a reached goal alike", async () => {
  const summaryBuild = await build({ entryPoints: [new URL("../src/features/weight/summary.ts", import.meta.url).pathname], bundle: true, write: false, format: "esm", platform: "node" });
  const { weightSummary } = await import("data:text/javascript;base64," + Buffer.from(summaryBuild.outputFiles[0].text).toString("base64"));
  const entry = (day, kg) => ({ id: day, day, kg, time: "", stamp: day, recordedAt: day, revision: "", source: "" });
  const describe = (entries, settings) => weightSummary(weightOverview(entries, "2026-12-10", settings?.target), "2026-12-10", "2026-12-10", settings);
  const week = ["2026-12-08", "2026-12-09", "2026-12-10"].map(day => entry(day, 80));
  assert.deepEqual([describe([]).value, describe([]).rate, describe([]).gap, describe([]).goal], [undefined, "", null, ""]);
  const single = describe([entry("2026-12-10", 80)], { target: 82 });
  assert.deepEqual([single.context, single.rate, single.gap], ["Today", "", 2]);
  const range = { target: 75, activeGoal: { targetMax: 78 } };
  assert.equal(describe(week, range).gap, -2, "the nearer end of the range counts");
  assert.equal(describe(week, { target: 78, direction: "gain" }).goal, "At target");
  // Two full weeks without a long enough trend fall back to the difference of the averages.
  const fallback = describe([...["2026-12-01", "2026-12-02", "2026-12-03"].map(day => entry(day, 80.5)), ...week]);
  assert.match(fallback.rate, /^−0[.,]5 kg$/);
  assert.match(describe([...["2026-12-01", "2026-12-02", "2026-12-03"].map(day => entry(day, 80)), ...week]).rate, /^±0 kg$/);
});
