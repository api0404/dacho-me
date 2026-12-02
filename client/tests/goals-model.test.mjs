import assert from 'node:assert/strict';
import test from 'node:test';
import { goalsByProximity, targetLabel } from '../src/features/goals/model.ts';

test('sort goals by lowest target percentage first, before limiting the Home summary',()=>{
 const goals=[{id:'complete',proximity:100},{id:'missing',proximity:null},{id:'near',proximity:94},
  {id:'start',proximity:0},{id:'pullups',proximity:58},{id:'bench',proximity:77}];
 const sorted=goalsByProximity(goals);
 assert.deepEqual(sorted.map(goal=>goal.id),['start','pullups','bench','near','complete','missing']);
 assert.deepEqual(sorted.slice(0,4).map(goal=>goal.id),['start','pullups','bench','near']);
 assert.equal(goals[0].id,'complete','does not mutate cached goal data');
 assert.deepEqual(goalsByProximity([{id:'first',proximity:58},{id:'second',proximity:58}]).map(goal=>goal.id),['first','second']);
});

test('fractional weight targets retain the same precision as Body',()=>{
 const weighted={type:'weight_reps',target:62.25,targetMax:null,reps:8,sets:1};
 assert.match(targetLabel(weighted),/62[.,]25/);
 assert.match(targetLabel({...weighted,type:'body_weight',target:82.25}),/82[.,]25/);
});
