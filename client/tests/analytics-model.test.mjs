import assert from "node:assert/strict";
import {test} from "node:test";
import {lineSegments,scatter,payload,matrixCell,readSaved,storageKey} from "../src/features/analytics/model.ts";
test("analytics plots preserve missing observations and constant axes",()=>{
 const line=lineSegments([3,null,3,4]);assert.equal(line.segments.length,2);
 assert.ok(line.lo<3&&line.hi>4);
 const plot=scatter([{key:"a",day:"2026-01-01",x:4,y:4}]);assert.ok(Number.isFinite(plot.points[0].cx));assert.ok(Number.isFinite(plot.points[0].cy));
});
test("query definitions retain only explicit filters and scoped saved keys",()=>{
 const d={mode:"query",start:"2026-01-01",end:"2026-01-31",grain:"day",x:{metric:"body.weight",filters:{category:""}},y:{metric:"nutrition.calories"},second:false,groupBy:"",discoveryMetrics:[],exerciseVariantId:""};
 assert.deepEqual(payload(d).metrics,[{metric:"body.weight",lagDays:0}]);
 assert.notEqual(storageKey("a"),storageKey("b"));
 assert.deepEqual(readSaved({getItem:()=>"{bad"},"a"),[]);
 assert.equal(matrixCell([{x:"a",y:"b"}],"b","a").x,"a");
});
