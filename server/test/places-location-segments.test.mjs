import test from "node:test";
import assert from "node:assert/strict";
import { municipalityIndex } from "../dist/src/domains/places/geography.js";
import { locationSegments } from "../dist/src/domains/places/location-segments.js";
import { timeline } from "../dist/src/domains/places/timeline.js";
const min=60000;
const polygon=(x,y)=>[[[x,y],[x+0.1,y],[x+0.1,y+0.1],[x,y+0.1],[x,y]]];
const lookup=municipalityIndex({features:[
 {properties:{id:"40101",name:"Linz"},geometry:{type:"Polygon",coordinates:polygon(14.2,48.2)}},
 {properties:{id:"41001",name:"Other"},geometry:{type:"Polygon",coordinates:polygon(14.3,48.2)}}
]});
const fix=(stamp,lon,accuracy=10,device_id="a")=>({kind:"location",stamp,lat:48.25,lon,accuracy,device_id});
test("local polygons distinguish municipalities and unknown coordinates",()=>{
 assert.equal(lookup(48.25,14.25)?.name,"Linz");
 assert.equal(lookup(48.25,14.35)?.name,"Other");
 assert.equal(lookup(0,0),undefined);
});
test("movement and stationary fixes outside saved zones; no long-gap interpolation",()=>{
 const points=[fix(0,14.21),fix(5*min,14.22),fix(10*min,14.22),fix(40*min,14.22)];
 const segments=locationSegments(new Map([["a",points]]),[],lookup);
 assert.deepEqual(segments.map(s=>[s.type,s.area?.name,s.start,s.end]),[
 ["movement","Linz",0,5*min],["unclassified","Linz",5*min,10*min]]);
 const spans=timeline(0,60*min,[],[],segments,points);
 assert.deepEqual(spans.map(s=>s.type),["movement","unclassified","uncertain"]);
 assert.equal(spans[2].sampleCount,2);
});
test("deletion and device boundaries are not bridged",()=>{
 const a=fix(0,14.21), b=fix(5*min,14.22);
 assert.equal(locationSegments(new Map([["a",[a,b]]]),[{start:min,end:2*min}],lookup).length,0);
 assert.equal(locationSegments(new Map([["a",[a]],["b",[fix(5*min,14.22,10,"b")]]]),[],lookup).length,0);
});
test("personal zones take precedence and uncovered periods stay unknown",()=>{
 const points=[fix(0,14.21),fix(5*min,14.22)];
 const segments=locationSegments(new Map([["a",points]]),[],lookup);
 const spans=timeline(0,10*min,[{start:min,end:3*min,zoneId:"home",method:"confirmed",reconstructed:[]}],[],segments,points);
 assert.deepEqual(spans.map(s=>s.type),["movement","known","movement","uncertain"]);
 assert.equal(spans.reduce((sum,s)=>sum+s.end-s.start,0),10*min);
});

test("a plausible long cross-town gap is reconstructed and short intermediate stops are grouped", () => {
  const points = [fix(0,14.21),fix(3*min,14.22),fix(4*min,14.22),fix(26*min,14.32),fix(31*min,14.33),fix(36*min,14.33)];
  const segments = locationSegments(new Map([["a",points]]),[],lookup);
  assert.deepEqual(segments.map(s=>[s.type,s.area?.name,s.destination?.name,s.start,s.end]),[
    ["movement","Linz","Other",0,26*min],
    ["movement","Other",undefined,26*min,31*min],
    ["unclassified","Other",undefined,31*min,36*min],
  ]);
  assert.equal(segments[0].reconstructedMilliseconds,22*min);
  assert.equal(segments[0].parts.length,3);
  assert.equal(segments[0].parts[1].type,"unclassified");
  const spans=timeline(10*min,26*min,[],[],segments,points);
  assert.equal(spans[0].reconstructedMilliseconds,16*min);
  assert.equal(spans[0].area,undefined);
});
test("same-town movement absorbs brief stops but not a five-minute stay", () => {
  const points=[fix(0,14.21),fix(2*min,14.22),fix(3*min,14.22),fix(6*min,14.23),fix(11*min,14.23),fix(14*min,14.24)];
  const segments=locationSegments(new Map([["a",points]]),[],lookup);
  assert.deepEqual(segments.map(s=>[s.type,s.start,s.end]),[["movement",0,6*min],["unclassified",6*min,11*min],["movement",11*min,14*min]]);
  assert.equal(segments[0].parts.length,3);
  assert.equal(segments[0].reconstructedMilliseconds,0);
});
test("long gaps, impossible speed and deletion are not promoted to travel", () => {
  for (const [points,deleted] of [
    [[fix(0,14.21),fix(61*min,14.32)],[]],
    [[fix(0,14.21),fix(30*min,14.32)],[{start:min,end:2*min}]],
    [[fix(0,14.21),fix(30*min,17.8)],[]],
    [[fix(0,14.21),fix(30*min,14.21)],[]],
  ]) assert.equal(locationSegments(new Map([["a",points]]),deleted,lookup).length,0);
});
test("a reliable intermediate fix cannot be skipped to create a longer reconstructed journey",()=>{
 const points=[fix(0,14.21),fix(25*min,14.21),fix(50*min,14.32)];
 const segments=locationSegments(new Map([["a",points]]),[],lookup);
 assert.equal(segments.length,1);
 assert.equal(segments[0].start,25*min);
});
