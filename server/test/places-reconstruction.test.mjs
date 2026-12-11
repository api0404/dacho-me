import assert from "node:assert/strict";
import { test } from "node:test";
const build = process.env.DACHO_TEST_BUILD_DIR || "../dist";
const { deriveDevice, resolveOverlaps, tripsFrom } = await import(build + "/src/domains/places/visits.js");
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

test("a recent unmatched exit closes a reconstructed stay at the geofence boundary", () => {
  const home = { ...zone, radius: 50 };
  const destination = { ...home, id: "destination", name: "Destination", category: "Social", lon: 14.004,
    waypoint_stamp: 43, waypoint_name: "Destination [D-test]" };
  const departure = 89 * minute + 18_000;
  const arrival = 91 * minute + 25_000;
  const at = (stamp, lon, extra = {}) => ({ ...fix(stamp / minute), stamp, lon, ...extra });
  const leave = at(departure, 14.0016, { kind: "transition", transition: "leave",
    region: home.waypoint_name, waypoint_stamp: home.waypoint_stamp });
  const enter = at(arrival, 14.004, { kind: "transition", transition: "enter",
    region: destination.waypoint_name, waypoint_stamp: destination.waypoint_stamp });
  const events = [at(0, 14), at(5*minute, 14),
    at(60*minute+1_000, 14, { accuracy: null, sourceKind: "shortcut" }),
    leave, at(departure, 14.0016), { ...leave, stamp: departure+2_000 },
    at(departure+2_000, 14.0016), enter, at(arrival, 14.004),
    at(arrival+53_000, 14.004, { accuracy: null, sourceKind: "shortcut" }),
    at(arrival+156_000, 14.004)];
  const zones = [home, destination];
  const visits = resolveOverlaps(deriveDevice(events, zones, arrival+157_000, config), zones);
  assert.equal(visits.length, 2);
  assert.equal(visits[0].end, departure, "Use first leave, not last in-zone fix or duplicate");
  assert.equal(visits[0].method, "inferred");
  assert.ok(visits[0].reconstructed.some(gap => gap.end === departure));
  assert.equal(visits[1].start, arrival);
  const trips = tripsFrom(visits, new Map([["phone", events]]), zones);
  assert.deepEqual(trips, [{ start: departure, end: arrival, from: home.id, to: destination.id, commute: false }]);
  assert.equal(trips[0].end - trips[0].start, 127_000);
  // Transitions alone are sufficient when coordinates are absent.
  const boundaries = [leave, enter].map(event => ({ ...event, lat: null, lon: null, accuracy: null }));
  assert.deepEqual(tripsFrom(visits, new Map([["phone", boundaries]]), zones), trips);
});

test("sparse GPS movement does not convert an entire gap between visits into travel", () => {
  const destination = { ...zone, id: "destination", lat: 48.01 };
  const zones = [zone, destination];
  const events = [fix(0), fix(5), fix(60,48.003), fix(64,48.006), fix(90,48.01), fix(95,48.01)];
  const visits = resolveOverlaps(deriveDevice(events, zones, 96*minute, config), zones);
  assert.equal(visits.length, 2);
  const trips = tripsFrom(visits, new Map([["phone", events]]), zones);
  assert.equal(trips.length, 1);
  assert.equal(trips[0].start, 60*minute);
  assert.equal(trips[0].end, 64*minute);
});

test("duplicate exit and its stale companion fix cannot reopen a closed stay", () => {
  const first = transition(15, "leave");
  const events = [fix(0), fix(10), first, fix(15), { ...first, stamp: first.stamp+2000 },
    { ...fix(15), stamp: first.stamp+2000 }];
  const visits = deriveDevice(events, [zone], 16*minute, config);
  assert.equal(visits.length, 1);
  assert.equal(visits[0].end, 15*minute);
  assert.equal(visits[0].open, false);
});

test("repeat Shortcut points reconstruct an overnight visit from the first inner fix", () => {
  const home = { ...zone, radius: 50 };
  const shortcut = (m, lat = 48) => fix(m, lat, { sourceKind: "shortcut", accuracy: null });
  const points = [shortcut(-40, 48.00027), shortcut(0), shortcut(120), shortcut(240), shortcut(490)];
  const visit = deriveDevice(points, [home], 495 * minute, config)[0];
  assert.deepEqual(visit, {
    start: 0, end: 490 * minute, zoneId: home.id, deviceId: "phone", method: "inferred", open: true,
    reconstructed: [{ start: 0, end: 120 * minute }, { start: 120 * minute, end: 240 * minute },
      { start: 240 * minute, end: 490 * minute }],
  });
  const closed = deriveDevice([...points, shortcut(510, 48.001)], [home], 515 * minute, config)[0];
  assert.equal(closed.open, false);
  assert.equal(closed.end, 490 * minute);
});

test("Shortcut points cannot establish a stay across ambiguous evidence or boundaries", () => {
  const shortcut = (m, lat = 48) => fix(m, lat, { sourceKind: "shortcut", accuracy: null });
  for (const [events, zones, settings, deleted] of [
    [[shortcut(0), shortcut(2)], [zone], config, []],
    [[shortcut(0), shortcut(60)], [zone], { ...config, bridgeMinutes: 30 }, []],
    [[shortcut(0), shortcut(60)], [zone, { ...zone, id: "overlap" }], config, []],
    [[shortcut(0), shortcut(10, 48.02), shortcut(20)], [zone], config, []],
    [[shortcut(0), fix(10, 48.02), shortcut(20)], [zone], config, []],
    [[shortcut(0), transition(10, "leave"), shortcut(20)], [zone], config, []],
    [[shortcut(0), shortcut(20)], [zone], config, [{ start: 5 * minute, end: 15 * minute }]],
  ]) assert.deepEqual(deriveDevice(events, zones, 70 * minute, settings, deleted), []);
});
