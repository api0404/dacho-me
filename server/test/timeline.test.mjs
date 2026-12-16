import test from "node:test";
import assert from "node:assert/strict";
import {bounds,eventTime,recordedTime,eventOnDay,unionIntervals,activityWindows,consolidatePlaces} from "../dist/src/domains/timeline/model.js";
test("local day bounds follow daylight saving",()=>{
  assert.equal((bounds("2026-03-29","2026-03-29","Europe/Vienna")[0].end-bounds("2026-03-29","2026-03-29","Europe/Vienna")[0].start)/3600000,23);
  const [day]=bounds("2026-10-25","2026-10-25","Europe/Vienna");assert.equal((day.end-day.start)/3600000,25);
  assert.throws(()=>bounds("2026-01-01","2026-01-08","Europe/Vienna"));
});
test("date-only and one-boundary events retain precision",()=>{
  assert.deepEqual(eventTime("2026-12-16",null,null),{kind:"date",day:"2026-12-16"});
  assert.deepEqual(eventTime("2026-12-16",null,"2026-12-16T10:00:00Z"),{kind:"instant",at:"2026-12-16T10:00:00.000Z",boundary:"end"});
});
test("clip across midnight without changing source identity",()=>{
  const [day]=bounds("2026-12-16","2026-12-16","Europe/Vienna");
  const e={id:"source:1",time:eventTime("2026-12-15","2026-12-15T20:00:00Z","2026-12-16T04:00:00Z")};
  const item=eventOnDay(e,day);assert.equal(item.id,e.id);assert.equal(Date.parse(item.time.start),day.start);
});
test("overlapping devices do not inflate time or bridge gaps",()=>{
  assert.deepEqual(unionIntervals([{start:0,end:10},{start:5,end:15},{start:16,end:20}]),[{start:0,end:15},{start:16,end:20}]);
});

test("dense foreground switches become a few windows with actual gaps preserved",()=>{
 const items=Array.from({length:2000},(_,i)=>({start:i*1000,end:i*1000+700}));
 const groups=activityWindows([...items,{start:3_000_000,end:3_001_000}]);
 assert.equal(groups.length,2);
 assert.equal(groups[0].length,2000);
 assert.equal(unionIntervals(groups[0]).reduce((n,s)=>n+s.end-s.start,0),1_400_000);
 assert.equal(activityWindows([{start:0,end:100},{start:300_101,end:301_000}]).length,2);
});
test("contiguous visits consolidate without losing reconstructed evidence",()=>{
 const event=(start,end,evidence)=>({id:"places:"+start,source:"places",kind:"known",title:"Home",time:{kind:"interval",start:new Date(start).toISOString(),end:new Date(end).toISOString()},evidence,references:[{domain:"places-zone",id:"home"}],evidenceSegments:[{start:new Date(start).toISOString(),end:new Date(end).toISOString(),evidence}],metrics:{}});
 const groups=consolidatePlaces([event(0,1000,"observed"),event(1000,2000,"reconstructed"),event(3000,4000,"observed")]);
 assert.equal(groups.length,2);assert.equal(groups[0].evidenceSegments.length,2);
 assert.equal(groups[0].evidence,"reconstructed");
});

test("creation time is a same-day fallback, not a new effective date",()=>{
 const tz="Europe/Vienna",day="2026-12-16",created="2026-12-16T18:20:00Z";
 assert.deepEqual(recordedTime(day,null,created,tz),{kind:"instant",at:"2026-12-16T18:20:00.000Z",basis:"created"});
 assert.deepEqual(recordedTime(day,"2026-12-16T12:00:00Z",created,tz),{kind:"instant",at:"2026-12-16T12:00:00.000Z"});
 assert.deepEqual(recordedTime("2026-12-15",null,created,tz),{kind:"date",day:"2026-12-15"});
 assert.deepEqual(recordedTime(day,null,"2026-12-16T23:30:00Z",tz),{kind:"date",day});
 assert.deepEqual(recordedTime("2026-12-17",null,"2026-12-16T23:30:00Z",tz),{kind:"instant",at:"2026-12-16T23:30:00.000Z",basis:"created"});
 assert.deepEqual(recordedTime(day,null,null,tz),{kind:"date",day});
});
