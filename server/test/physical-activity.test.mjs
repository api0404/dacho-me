import assert from "node:assert/strict";
import {test} from "node:test";
import {snapshotSchema,graphProfile,snapshotStats} from "../dist/src/integrations/providers/skiline-model.js";
import {manualInput} from "../dist/src/domains/physical-activity/model.js";
const day=id=>({id,date:"2026-01-03T00:00:00Z",duration:3600,resortId:"001:2",resort:{name:"Fixture",timeZoneId:"Europe/Vienna"},liftCount:1,verticalMeters:1000,slopeDistance:2000});
const graph=id=>({detail:{skiingDayId:id,minY:1000,maxY:2000,skiingDay:{id:Number(id)},graphData:[{x:3240,y:1000,time:"09:00",lift:"Fixture lift",sectionId:1},{x:3270,y:0,time:"09:05"}]}});
const fixture=()=>({accountId:7,tickets:[],seasons:[{season:2025,days:[day("1"),day("2")],graphs:[graph("1"),graph("2")]}]});
test("Skiline IDs, exact duplicate evidence and graph scaling",()=>{
  const parsed=snapshotSchema.parse(fixture());
  assert.equal(parsed.accountId,"7");
  assert.equal(parsed.seasons[0].days[0].resortId,"001:2");
  assert.equal(snapshotStats(parsed).duplicateProfiles,1);
  assert.deepEqual(graphProfile(parsed.seasons[0].graphs[0].detail).map(x=>[x.seconds,x.altitude]),[[32400,1000],[32700,2000]]);
  const invalid=fixture();invalid.seasons[0].graphs[0].detail.skiingDay.id=9;
  assert.equal(snapshotSchema.safeParse(invalid).success,false);
});
test("Manual activity supports date-only and rejects mismatched interval",()=>{
  const input={requestId:"95a7c3ec-0e61-4726-9aef-f1a733dcf70f",sport:"Bouldering",day:"2026-01-03"};
  assert.equal(manualInput.safeParse(input).success,true);
  assert.equal(manualInput.safeParse({...input,startedAt:"2026-01-03T10:00:00Z"}).success,false);
  assert.equal(manualInput.safeParse({...input,startedAt:"2026-01-03T10:00:00Z",completedAt:"2026-01-03T11:00:00Z",timezone:"Europe/Vienna",durationSeconds:120}).success,false);
});

import {skilineSeasons,nextSeason} from "../dist/src/integrations/providers/skiline-discovery.js";
import {skilineAdapter} from "../dist/src/integrations/providers/skiline.js";
test("Skiline discovery includes empty years and resumes failed seasons without starving later work",()=>{
  const now=new Date("2026-12-14T12:00:00Z");
  const years=skilineSeasons(now);
  assert.deepEqual(years,Array.from({length:18},(_,i)=>2026-i));
  assert.equal(skilineSeasons(new Date("2026-09-30T12:00:00Z"))[0],2025);
  assert.equal(skilineSeasons(new Date("2026-10-01T12:00:00Z"))[0],2026);
  const state={since:now.toISOString(),completed:[],attempted:{}};
  assert.equal(nextSeason(state,now).season,2026);
  state.attempted[2026]=now.getTime();
  assert.equal(nextSeason(state,now).season,2025);
  state.completed=years.filter(s=>s!==2026);
  assert.equal(nextSeason(state,now).season,2026);
  assert.equal(nextSeason(state,now).history,true);
  state.completed=years;
  assert.equal(nextSeason(state,now).history,false);
  assert.equal(nextSeason(state,new Date("2027-10-01T12:00:00Z")).season,2027);
});
test("Skiline pulls historical summaries and missing profiles directly through the provider API",async t=>{
  const token="e30."+Buffer.from(JSON.stringify({exp:Math.floor(Date.now()/1000)+3600})).toString("base64url")+".signature";
  const calls=[];
  t.mock.method(globalThis,"fetch",async raw=>{
    const url=new URL(raw),route=url.pathname.split("/").at(-1);
    calls.push({route,season:url.searchParams.get("season"),day:url.searchParams.get("skiingDayId")});
    assert.equal(url.searchParams.get("config"),"skiline");
    if(route==="getUser")return Response.json({user:{id:7}});
    if(route==="getTickets")return Response.json({tickets:[]});
    if(route==="getData")return Response.json({
      items:[1,2].map(n=>({id:n,type:"SkiingDay",date:"2026-01-03T00:00:00Z",duration:3600,origin:42,data:JSON.stringify({liftCount:1})})),
      skiingDays:[{id:1,ticketId:5},{id:2,ticketId:5}],resorts:[{id:42,name:"Fixture",timeZoneId:"Europe/Vienna"}],
    });
    if(route==="getTicketGraph")return Response.json({ticketGraph:{...graph(url.searchParams.get("skiingDayId")).detail}});
    assert.fail("Unexpected upstream route");
  });
  const result=await skilineAdapter.pull(token,"7",{season:2025,refreshSince:"2026-12-01T00:00:00Z",graphReads:[{id:"1",at:"2026-12-02T00:00:00Z"}]});
  assert.equal(result.partial,false);
  assert.equal(result.value.seasons[0].days.length,2);
  assert.deepEqual(result.value.seasons[0].graphs.map(g=>g.detail.skiingDayId),["2"]);
  assert.deepEqual(calls.map(c=>c.route),["getUser","getTickets","getData","getTicketGraph"]);
  assert.equal(calls[2].season,"2025");
});
