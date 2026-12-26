import assert from "node:assert/strict";
import {test} from "node:test";
const {sweep,summarize,spanCategory}=await import("../dist/src/domains/digital-activity/analytics.js");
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

test("AFK duplicate states preserve foreground evidence and bound inference to real switches",()=>{
  const minute=60_000, end=40*minute, split=20*minute;
  const rows=[
    row("a","afk",0,end,{afk:"afk"}),
    row("a","afk",0,end,{afk:"not-afk"}),
    row("a","window",0,split,{app:"rainbowsix.exe"}),
    row("a","window",split+1000,end,{app:"brave.exe"}),
    row("a","browser",split+1000,end,{app:"brave",domain:"example.com"}),
    row("b","window",18*minute,22*minute,{app:"code"}),
    row("b","afk",18*minute,22*minute,{afk:"not-afk"}),
  ];
  const spans=sweep(rows,0,end);
  const s=summarize(spans,0,end);
  assert.equal(s.unique,4*minute);
  assert.equal(s.unknown,end);
  assert.equal(s.inferredDeviceTime,10*minute-1000);
  assert.equal(s.estimatedUnique,10*minute);
  assert.equal(s.foregroundDeviceTime,end-1000+4*minute);
  assert.equal(s.inferredApps.reduce((n,x)=>n+x.milliseconds,0),s.inferredDeviceTime);
  assert.ok(spans.some(x=>x.reason==="afk_conflict"&&x.app==="rainbowsix"&&x.inferred));
  assert.ok(spans.some(x=>x.reason==="afk_conflict"&&x.app==="rainbowsix"&&!x.inferred));
  assert.ok(spans.some(x=>x.reason==="afk_conflict"&&!x.app&&!x.inferred));
  assert.deepEqual(s.uncertainty,[{name:"afk_conflict",milliseconds:end}]);
  assert.deepEqual(summarize(sweep([...rows].reverse(),0,end),0,end),s);
});
test("Static foreground, missing AFK, and conflicting windows are not inferred",()=>{
  const end=3600000;
  const conflict=[row("a","afk",0,end,{afk:"afk"}),row("a","afk",0,end,{afk:"not-afk"})];
  const windows=[row("a","window",0,end,{app:"rainbowsix.exe"})];
  assert.equal(summarize(sweep([...conflict,...windows],0,end),0,end).inferredDeviceTime,0);
  assert.equal(sweep(windows,0,end)[0].reason,"afk_missing");
  assert.equal(sweep([row("a","afk",0,end,{afk:"not-afk"})],0,end)[0].reason,"window_missing");
  const conflicting=sweep([...windows,row("a","window",0,end,{app:"code"}),row("a","afk",0,end,{afk:"not-afk"})],0,end);
  assert.equal(conflicting[0].reason,"window_conflict");
  assert.equal(summarize(conflicting,0,end).estimatedUnique,0);
});

test("Category rules keep first-match order, exact precedence and domain boundaries",()=>{
  const at=(app,domain=null)=>({device:"d",start:0,end:1,state:"active",app,domain});
  const rules=[
    {kind:"domain_suffix",pattern:"example.com",category:"Parent"},
    {kind:"domain_suffix",pattern:"docs.example.com",category:"Child"},
    {kind:"domain",pattern:"docs.example.com",category:"Exact"},
    {kind:"app",pattern:"Code.exe",category:"Editor"},
    {kind:"app",pattern:"code",category:"Later"},
  ];
  assert.equal(spanCategory(at("brave","a.docs.example.com"),rules),"Parent");
  assert.equal(spanCategory(at("brave","example.com"),rules),"Parent");
  assert.equal(spanCategory(at("code","docs.example.com"),rules),"Exact");
  assert.equal(spanCategory(at("code"),rules),"Editor");
  assert.equal(spanCategory(at("brave","notexample.com"),rules),"Browser");
  assert.equal(spanCategory(at("other"),rules),"Uncategorized");
  assert.equal(spanCategory(at("code")),"Development");
  // Compare with a plain ordered scan over generated rules.
  const domains=["a.com","b.a.com","c.b.a.com","x.com"],apps=["code","brave"];
  let seed=7;const pick=(list)=>list[Math.floor((seed=(seed*1103515245+12345)%2147483648)/65536)%list.length];
  for(let round=0;round<500;round++){
    const list=Array.from({length:6},(_,i)=>{const kind=pick(["app","domain","domain_suffix"]);return{kind,pattern:pick(kind==="app"?apps:domains),category:"c"+i};});
    const s=at(pick(apps),pick([null,...domains]));
    const expected=list.find(r=>r.kind==="app"?r.pattern===s.app:r.kind==="domain"&&r.pattern===s.domain)
      ??list.find(r=>r.kind==="domain_suffix"&&s.domain&&(s.domain===r.pattern||s.domain.endsWith("."+r.pattern)));
    assert.equal(spanCategory(s,list),expected?.category??(s.app==="code"?"Development":"Browser"));
  }
});
