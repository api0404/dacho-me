import assert from 'node:assert/strict';
import test from 'node:test';
import { enteredStart, goalsByProximity, remainingLabel, shownProgress, targetLabel } from '../src/features/goals/model.ts';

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

test('a start entered by hand uses the measure of its goal type',()=>{
 const start={mode:'own',day:'2026-11-01',value:'82,5',reps:''};
 const goal={type:'body_weight',exercise:'',reps:'8',sets:'3'};
 assert.deepEqual(enteredStart(start,goal),{value:82.5,day:'2026-11-01',label:'82.5 kg'});
 const lift={...goal,type:'weight_reps',exercise:JSON.stringify(['press','id','dumbbell',false])};
 assert.equal(enteredStart(start,lift),undefined,'an unfinished entry is not saved');
 const lifted=enteredStart({...start,value:'30',reps:'10'},lift);
 assert.equal(lifted.value,40);assert.equal(lifted.label,'30 kg/hand × 10');
 const sets={...goal,type:'sets_reps'};
 assert.deepEqual(enteredStart({...start,reps:'9, 7, 6, 5'},sets),{value:21,day:'2026-11-01',label:'9/7/6 reps'},'repetitions above the target and extra sets do not count');
 assert.equal(enteredStart({...start,reps:'none'},sets),undefined);
});

test('progress counts from the start and is missing without one',()=>{
 assert.equal(shownProgress({progress:6.4}),6);
 assert.equal(shownProgress({progress:-12}),0);
 assert.equal(shownProgress({progress:130}),100);
 assert.equal(shownProgress({progress:null}),null);
});

test('the remaining distance uses the unit of the goal',()=>{
 const weight={type:'body_weight',target:82,targetMax:null,targetValue:82,current:{value:79.3,day:'2026-12-10',label:''}};
 assert.match(remainingLabel(weight),/^2[.,]7 kg to go$/);
 assert.equal(remainingLabel({...weight,weightDirection:'gain',current:{...weight.current,value:82.4}}),'At target');
 assert.equal(remainingLabel({...weight,targetMax:84,current:{...weight.current,value:83}}),'At target','inside a target range nothing is left');
 const pullUps={type:'sets_reps',unit:'reps',target:0,targetMax:null,sets:1,reps:12,targetValue:12,current:{value:9,day:'2026-12-10',label:''}};
 assert.match(remainingLabel(pullUps),/^3 .*reps.* to go$/);
 const bench={type:'weight_reps',unit:'kg e1RM',exercise:'',target:80,targetMax:null,sets:1,reps:8,targetValue:100,current:{value:101,day:'2026-12-10',label:''}};
 assert.match(remainingLabel(bench),/still to be performed$/,'estimated strength alone does not reach the goal');
 assert.equal(remainingLabel({...weight,current:null}),'');
});
