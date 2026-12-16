import test from "node:test";
import assert from "node:assert/strict";
import {bounds,eventTime,eventOnDay,unionIntervals} from "../dist/src/domains/timeline/model.js";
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
