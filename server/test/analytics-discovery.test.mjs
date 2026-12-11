import assert from "node:assert/strict";
import {test} from "node:test";
const build=process.env.DACHO_TEST_BUILD_DIR||"../dist";
const {assess}=await import(build+"/src/domains/analytics/discovery-policy.js");
const day=i=>new Date(Date.UTC(2026,0,i+1)).toISOString().slice(0,10);
test("discovery guards low coverage, trends, constant inputs and unstable halves",()=>{
 const pairs=Array.from({length:60},(_,i)=>({day:day(i),x:(i*17)%23,y:2*((i*17)%23)}));
 const good=assess(pairs,60,day(0),day(59));
 assert.ok(good.score>0.8);
 assert.equal(good.reasons.length,0);
 assert.ok(assess(pairs.slice(0,15),60,day(0),day(59)).reasons.includes("insufficient_pairs"));
 assert.ok(assess(pairs,200,day(0),day(59)).reasons.includes("low_coverage"));
 assert.ok(assess(pairs.map((p,i)=>({...p,x:i,y:i*2})),60,day(0),day(59)).reasons.includes("trend_sensitive_or_unverified"));
 assert.ok(assess(pairs.map((p,i)=>({...p,y:i<30?p.y:-p.y})),60,day(0),day(59)).reasons.includes("unstable_temporal_halves"));
 assert.equal(assess(pairs.map(p=>({...p,y:1})),60,day(0),day(59)).score,null);
});
