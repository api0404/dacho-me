import test from "node:test";
import assert from "node:assert/strict";
import {position,tracks,weekStart} from "../src/features/timeline/model.ts";
test("week starts Monday",()=>assert.equal(weekStart("2026-12-16"),"2026-12-14"));
test("date-only items have no position, overlapping intervals use different tracks",()=>{
 const day={start:Date.parse("2026-12-16T00:00:00Z"),end:Date.parse("2026-12-17T00:00:00Z")};
 const a={time:{kind:"interval",start:"2026-12-16T06:00:00Z",end:"2026-12-16T12:00:00Z"}};
 assert.deepEqual(position(a,day),{left:25,width:25});
 assert.equal(position({time:{kind:"date",day:"2026-12-16"}},day),null);
 assert.equal(tracks([a,a],day).length,2);
});

test("two thousand sequential short events do not produce artificial overlap rows",()=>{
 const day={start:Date.parse("2026-12-16T00:00:00Z"),end:Date.parse("2026-12-17T00:00:00Z")};
 const items=Array.from({length:2000},(_,i)=>({time:{kind:"interval",start:new Date(day.start+i*1000).toISOString(),end:new Date(day.start+i*1000+500).toISOString()}}));
 assert.equal(tracks(items,day).length,1);
});
