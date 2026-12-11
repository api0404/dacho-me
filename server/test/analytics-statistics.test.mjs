import assert from "node:assert/strict";
import { test } from "node:test";
import { aggregate, pearson, spearman, ranks, intersection, duration } from "../dist/src/domains/analytics/statistics.js";

test("correlation handles direction, ties, constants and missing samples", () => {
  assert.equal(pearson([]), null);
  assert.equal(pearson([{x:1,y:1},{x:1,y:2},{x:1,y:3}]), null);
  const pairs=[{x:1,y:2},{x:2,y:4},{x:3,y:6},{x:4,y:8}];
  assert.ok(Math.abs(pearson(pairs)-1)<1e-12);
  assert.ok(Math.abs(spearman(pairs.map(p=>({x:p.x,y:-p.y})))+1)<1e-12);
  assert.deepEqual(ranks([4,1,1,9]),[3,1.5,1.5,4]);
  assert.equal(aggregate([], "sum"), null);
  assert.equal(aggregate([0], "sum"), 0);
});
test("overlapping sources do not multiply interval duration", () => {
  const spans=intersection([{start:0,end:10},{start:5,end:15}],[{start:8,end:12},{start:9,end:20}]);
  assert.deepEqual(spans,[{start:8,end:15}]);
  assert.equal(duration(spans,10,20),5);
});
