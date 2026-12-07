import assert from "node:assert/strict";
import { test } from "node:test";
const build = process.env.DACHO_TEST_BUILD_DIR || "../dist";
const { deriveDevice, resolveOverlaps } = await import(build + "/src/domains/places/visits.js");
const minute=60_000;
const zone={id:"home",name:"Home",category:"Home",lat:48,lon:14,radius:150,enabled:true,waypoint_stamp:42,waypoint_name:"Home [D-test]"};
const fix=(m,lat=48,extra={})=>({id:m+1,device_id:"phone",kind:"location",stamp:m*minute,lat,lon:14,accuracy:10,...extra});
const transition=(m,event)=>({ ...fix(m),kind:"transition",transition:event,waypoint_stamp:42,region:zone.waypoint_name });
const config={bridgeMinutes:1440,ongoingMinutes:360,geofenceHours:24};
const sparse=[...Array.from({length:16},(_,i)=>fix(i*10)),fix(155),fix(234),fix(244)];
test("same-zone gaps are reconstructed and clipped, not projected past evidence",()=>{
  const visits=resolveOverlaps(deriveDevice(sparse,[zone],245*minute,config),[zone]);
  assert.equal(visits.length,1);
  assert.equal(visits[0].end,244*minute);
  assert.equal(visits[0].open,true);
  assert.equal(visits[0].reconstructed.reduce((sum,gap)=>sum+gap.end-gap.start,0),79*minute);
  assert.equal(deriveDevice(sparse,[zone],605*minute,config)[0].open,false);
  const dense=[fix(0),fix(10),fix(20),fix(99),fix(109)];
  const strict=deriveDevice(dense,[zone],110*minute,{...config,bridgeMinutes:30});
  assert.equal(strict.length,2);
  assert.equal(strict.flatMap(v=>v.reconstructed).length,0);
});
test("outside fixes, unmatched exits and deleted ranges prevent bridging",()=>{
  const base=[fix(0),fix(10),fix(90),fix(100)];
  for(const [events,deleted] of [[ [...base,fix(50,48.02)],[] ],[[...base,transition(50,"leave")],[]],[base,[{start:40*minute,end:60*minute}]]]){
    const visits=deriveDevice(events,[zone],101*minute,config,deleted);
    assert.deepEqual(visits.map(v=>[v.start/minute,v.end/minute]),[[0,10],[90,100]]);
    assert.equal(visits.flatMap(v=>v.reconstructed).length,0);
  }
});
test("matched geofences confirm stays within the configured maximum",()=>{
  const events=[transition(0,"enter"),fix(10),transition(180,"leave")];
  const confirmed=resolveOverlaps(deriveDevice(events,[zone],181*minute,config),[zone]);
  assert.equal(confirmed.length,1);
  assert.equal(confirmed[0].method,"confirmed");
  assert.equal(confirmed[0].end,180*minute);
  assert.deepEqual(confirmed[0].reconstructed,[]);
  assert.ok(deriveDevice(events,[zone],181*minute,{...config,geofenceHours:1}).every(v=>v.method!=="confirmed"));
});

test("direct evidence from another device takes priority over a reconstructed interval",()=>{
  const inferred=deriveDevice(sparse,[zone],245*minute,config)[0];
  const other={...zone,id:"other",name:"Other",lat:49};
  const direct={start:180*minute,end:200*minute,zoneId:other.id,deviceId:"second-phone",method:"inferred",open:false,reconstructed:[]};
  const resolved=resolveOverlaps([inferred,direct],[zone,other]);
  assert.equal(resolved.find(visit=>visit.zoneId===other.id).end-resolved.find(visit=>visit.zoneId===other.id).start,20*minute);
  assert.equal(resolved.flatMap(visit=>visit.reconstructed).reduce((sum,gap)=>sum+gap.end-gap.start,0),59*minute);
});
