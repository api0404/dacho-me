import assert from "node:assert/strict";
import {test} from "node:test";
process.env.BETTER_AUTH_SECRET="synthetic-digital-activity-tests";
const {sweep,summarize}=await import("../dist/src/domains/digital-activity/analytics.js");
const {activityCalendar}=await import("../dist/src/domains/activity/model.js");
const row=(device,stream,start,end,fields)=>({device,stream,start,end,app:null,domain:null,afk:null,...fields});
test("Digital Activity intersects AFK, merges heartbeats, and does not double count concurrent devices",()=>{
  const data=[row("a","window",0,100,{app:"chrome.exe"}),row("a","window",20,80,{app:"chrome.exe"}),row("a","afk",0,75,{afk:"not-afk"}),row("a","afk",75,90,{afk:"afk"}),row("a","browser",10,50,{app:"chrome",domain:"example.com"}),row("a","browser",20,30,{app:"chrome",domain:"other.com"}),row("a","browser",50,75,{app:"firefox",domain:"wrong.com"}),row("b","window",30,90,{app:"code.exe"}),row("b","afk",30,90,{afk:"not-afk"})];
  const spans=sweep(data,0,100);const s=summarize(spans,0,100);
  assert.equal(s.unique,90);assert.equal(s.deviceTime,135);assert.equal(s.afk,15);assert.equal(s.unknown,10);
  assert.equal(s.apps.reduce((n,r)=>n+r.milliseconds,0),135);
  assert.deepEqual(s.domains,[{name:"example.com",milliseconds:30}]);
  assert.ok(spans.some(s=>s.device==="a"&&s.start===20&&s.end===30&&s.domain===null));
  assert.equal(s.sessions,2);
});
test("Digital Activity handles unknown AFK, conflicts and DST day lengths without extrapolation",()=>{
  const spans=sweep([row("a","window",0,100,{app:"code"}),row("a","window",20,40,{app:"other"}),row("a","afk",10,80,{afk:"not-afk"}),row("a","afk",60,70,{afk:"afk"})],0,200);
  const s=summarize(spans,0,200);assert.equal(s.unique,40);assert.equal(s.unknown,60);
  const calendar=activityCalendar("Europe/Vienna");
  assert.equal(calendar.startOfDay("2026-03-30")-calendar.startOfDay("2026-03-29"),23*3600000);
  assert.equal(calendar.startOfDay("2026-10-26")-calendar.startOfDay("2026-10-25"),25*3600000);
});
