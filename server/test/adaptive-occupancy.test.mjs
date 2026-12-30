import test from "node:test";
import assert from "node:assert/strict";
import { adaptiveOccupancy } from "../dist/src/domains/occupancy/adaptive-model.js";

const m = 60_000;
const t = Date.UTC(2026, 11, 13, 19, 20);
const frame = (at, percentage, capacity = 25) => ({
  at, capacity, samples: [{ sampledAt: at - 1000, percentage }],
});
const label = (at, percentage, people, visitStartedAt = t - 120*m, capacity = 25) => ({
  ...frame(at, percentage, capacity), people, visitStartedAt,
});

test("observations update weights; score is measured before training on each label", () => {
  const a = label(t - 65*m, 40, 8);
  const b = label(t - 48*m, 48, 9);
  const c = label(t, 60, 4);
  const before = adaptiveOccupancy(frame(c.at, 60), [a,b]);
  const after = adaptiveOccupancy(frame(c.at+1, 60), [a,b,c]);
  assert.equal(after.observations, 3);
  assert.equal(after.visits, 1);
  assert.equal(after.evaluation.provider.mae, 16/3);
  assert.equal(after.comparisons.at(-1).estimated, before.estimatedPeople);
  assert.ok(after.estimatedPeople < before.estimatedPeople);
  assert.ok(Math.abs(after.weights.reduce((sum,w)=>sum+w.weight,0)-1)<1e-10);
  assert.ok(after.plausibleRange.low <= after.estimatedPeople);
});

test("replay is independent of order and never uses future or different-capacity labels", () => {
  const f = frame(t, 48);
  const a = label(t-90*m, 80, 5);
  const b = label(t-20*m, 40, 3);
  const result = adaptiveOccupancy(f,[a,b]);
  assert.deepEqual(result, adaptiveOccupancy(f,[b,a,label(t,48,100),label(t+1,48,100),label(t-1,48,100,t-100*m,50)]));
});

test("missing and stale provider readings do not generate live estimates", () => {
  assert.equal(adaptiveOccupancy({ at:t, capacity:25, samples:[] }, []).estimatedPeople,null);
  assert.equal(adaptiveOccupancy({ at:t, capacity:25, samples:[{sampledAt:t-11*m,percentage:40}] },[]).estimatedPeople,null);
});

test("same provider count with younger inferred cohorts has higher survival estimate", () => {
  const samples = (recent) => Array.from({length:61},(_,i)=>({
    sampledAt:t-(60-i)*5*m,
    percentage: i < (recent ? 56 : 42) ? 5 : 40,
  }));
  const old = adaptiveOccupancy({at:t,capacity:25,samples:samples(false)},[]);
  const young = adaptiveOccupancy({at:t,capacity:25,samples:samples(true)},[]);
  assert.ok(young.estimatedPeople > old.estimatedPeople);
});

test("a future provider sample cannot leak into a prediction", () => {
  const f=frame(t,40);
  assert.deepEqual(adaptiveOccupancy(f,[]),adaptiveOccupancy({
    ...f,samples:[...f.samples,{sampledAt:t+1,percentage:100}],
  },[]));
});

test("headcounts teach how many people a provider percentage stands for", () => {
  const f = frame(t, 60);
  const prior = adaptiveOccupancy(f, []).peopleScale;
  const low = adaptiveOccupancy(f, [label(t-90*m, 80, 5), label(t-60*m, 60, 4, t-400*m), label(t-20*m, 40, 3, t-800*m)]);
  const high = adaptiveOccupancy(f, [label(t-90*m, 80, 20), label(t-60*m, 60, 15, t-400*m), label(t-20*m, 40, 10, t-800*m)]);
  assert.ok(low.peopleScale < prior && high.peopleScale > prior);
  assert.ok(low.peopleScale >= 0.4 && high.peopleScale <= 1);
  // It stays available for the forecasts when there is no current reading.
  const stale = adaptiveOccupancy({ at: t, capacity: 25, samples: [] }, [label(t-90*m, 80, 5)]);
  assert.equal(stale.estimatedPeople, null);
  assert.ok(stale.peopleScale > 0);
});
