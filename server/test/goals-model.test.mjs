import assert from 'node:assert/strict';
import test from 'node:test';
const root=process.env.DACHO_TEST_BUILD_DIR||'../dist';
const {evaluateGoal,historyFor,epley}=await import(`${root}/src/domains/goals/model.js`);
const {readLegacy,matchLegacy}=await import(`${root}/src/domains/goals/legacy.js`);
const goal=(overrides={})=>({id:'goal',name:'Bench',type:'weight_reps',exercise:'bench-series',target:60,targetMax:null,reps:8,sets:1,milestone:null,deadline:'2026-12-31',createdAt:'2026-11-25T10:00:00Z',baseline:{value:epley(45,9),day:'2026-11-24',label:'45 kg × 9'},achievedAt:null,origin:'',...overrides});
const session=(day,sets,series='bench-series',mode='barbell')=>({id:'session-'+day,day,exercises:[{series,mode,name:'Bench',sets:sets.map(([load,reps],i)=>({id:String(i),load,reps,order:i+1}))}]});
const weight=(day,kg)=>({id:day,day,kg});

test('e1RM proximity never substitutes for performing the prescribed load and repetitions',()=>{
 const result=evaluateGoal(goal(),undefined,[],[session('2026-12-01',[[70,5]])],'2026-12-01');
 assert.equal(result.proximity,100);assert.equal(result.requiredWeekly,0);assert.equal(result.achievedAt,null);assert.equal(result.status,'active');
 const reached=evaluateGoal(goal(),undefined,[],[session('2026-12-01',[[60,8]])],'2026-12-01');assert.equal(reached.achievedAt,'2026-12-01');
});
test('achievement date survives a regression or deletion from the current log',()=>{
 const result=evaluateGoal(goal({achievedAt:'2026-11-30'}),undefined,[],[session('2026-12-01',[[40,6]])],'2026-12-01');
 assert.equal(result.achievedAt,'2026-11-30');assert.equal(result.status,'achieved');
});
test('required sets must be completed in one compatible session',()=>{
 const g=goal({type:'sets_reps',target:0,sets:3,reps:12,baseline:{value:21,day:'2026-11-24',label:'8/7/6'}});
 const almost=evaluateGoal(g,undefined,[],[session('2026-12-01',[[0,12],[0,12],[0,11]],'bench-series','bodyweight')],'2026-12-01');
 assert.equal(almost.achievedAt,null);assert.equal(almost.current.value,35);
 const reached=evaluateGoal(g,undefined,[],[session('2026-12-01',[[0,12],[0,12],[0,12]],'bench-series','bodyweight')],'2026-12-01');assert.equal(reached.achievedAt,'2026-12-01');
 const separate=evaluateGoal(g,undefined,[],['2026-11-29','2026-11-30','2026-12-01'].map(day=>session(day,[[0,12]],'bench-series','bodyweight')),'2026-12-01');assert.equal(separate.achievedAt,null);assert.equal(separate.current.value,12);
});
test('different equipment IDs, assistance and missing repetitions do not count',()=>{
 const wrong=historyFor(goal(),[],[session('2026-12-01',[[60,8]],'other-series'),session('2026-11-30',[[60,8]],'bench-series','assisted'),session('2026-11-29',[[60,null]])],'2026-12-01');assert.deepEqual(wrong,[]);
});
test('body weight uses daily medians and the existing minimum-three-observation rolling average',()=>{
 const g=goal({type:'body_weight',target:82,baseline:{value:76,day:'2026-11-24',label:'76 kg'}});
 const records=[weight('2026-11-29',76),weight('2026-11-29',100),weight('2026-11-29',76),weight('2026-11-30',77),weight('2026-12-01',78),weight('2026-12-02',82)];
 const result=evaluateGoal(g,undefined,records,[],'2026-12-01');assert.equal(result.current.value,77);assert.ok(result.proximity>90);assert.ok(Math.abs(result.progress-100/6)<1e-10);assert.equal(result.achievedAt,null);assert.equal(result.records.length,5);
 const missing=evaluateGoal(g,undefined,records.slice(0,3),[],'2026-12-01');assert.equal(missing.current,null);
});
test('weight loss, range achievement, and baseline progress are direction-aware',()=>{
 const g=goal({type:'body_weight',target:80,baseline:{value:90,day:'2026-11-24',label:'90 kg'}});
 const result=evaluateGoal(g,undefined,['2026-11-29','2026-11-30','2026-12-01'].map(day=>weight(day,86)),[],'2026-12-01');assert.equal(result.progress,40);assert.ok(result.requiredWeekly<0);
 const range=goal({type:'body_weight',target:81,targetMax:82,baseline:{value:76,day:'2026-11-24',label:'76 kg'}});
 assert.equal(evaluateGoal(range,undefined,['2026-11-29','2026-11-30','2026-12-01'].map(day=>weight(day,83)),[],'2026-12-01').achievedAt,null);
 assert.equal(evaluateGoal(range,undefined,['2026-11-29','2026-11-30','2026-12-01'].map(day=>weight(day,81.5)),[],'2026-12-01').achievedAt,'2026-12-01');
});
test('missing, old, future and overdue data never produce false projections',()=>{
 assert.equal(evaluateGoal(goal(),undefined,[],[],'2026-12-01').progress,null);
 const stale=evaluateGoal(goal(),undefined,[],[session('2026-10-01',[[45,8]])],'2026-12-01');assert.equal(stale.status,'outdated');assert.equal(stale.requiredWeekly,null);
 assert.equal(evaluateGoal(goal(),undefined,[],[session('2026-12-02',[[60,8]])],'2026-12-01').current,null);
 const overdue=evaluateGoal(goal({deadline:'2026-11-30'}),undefined,[],[session('2026-12-01',[[45,8]])],'2026-12-01');assert.equal(overdue.status,'overdue');assert.equal(overdue.requiredWeekly,null);
});
test('milestones provide shared deadlines and required progression stays distinct from the recorded series',()=>{
 const result=evaluateGoal(goal(),{id:'m',name:'Winter',deadline:'2027-02-13'},[],[session('2026-12-01',[[50,8]])],'2026-12-01');
 assert.equal(result.deadline,'2027-02-13');assert.equal(result.requiredLine[0].day,'2026-11-25');assert.equal(result.requiredLine.at(-1).value,epley(60,8));assert.equal(result.history.length,1);
});
test('legacy checklist import keeps stable origins and decimal/range prescriptions',async()=>{
 const rt=s=>[{plain_text:s}];
 const notion={page:async()=>({created_time:'2026-11-29T12:00:00Z',properties:{title:{title:rt('Goals — 13.02.2027')}}}),request:async()=>({has_more:false,results:[{id:'intro',type:'paragraph',paragraph:{rich_text:rt('Stichtag: 2027-02-13 · Ausgangsstand: 2026-11-29')}},...['81–82 kg Körpergewicht','Incline Bench Press: 52,5 kg × 10','Neutral Grip Pull-ups: 3 × 12'].map((name,i)=>({id:'block-'+i,type:'to_do',to_do:{rich_text:rt(name)}}))]})};
 const result=await readLegacy(notion,'legacy');assert.equal(result.deadline,'2027-02-13');assert.equal(result.goals.length,3);assert.equal(result.goals[0].targetMax,82);assert.equal(result.goals[1].target,52.5);assert.equal(result.goals[2].sets,3);assert.equal(result.goals[1].origin,'block-1');
 assert.equal(matchLegacy('High-Bar Squat',[{name:'High-Bar Squat (Barbell)',series:'squat',mode:'barbell'}]),'squat');
 assert.equal(matchLegacy('Dumbbell Overhead Press',[{name:'Overhead Press (Dumbbell)',series:'db',mode:'dumbbell'},{name:'Overhead Press (Barbell)',series:'bb',mode:'barbell'}]),'db');
 assert.equal(matchLegacy('Neutral Grip Pull-ups',[{name:'Pull-Up (Neutral Grip)',series:'pullups',mode:'bodyweight'}]),'pullups');
 assert.equal(matchLegacy('Bench',[{name:'Bench',series:'a'},{name:'Bench',series:'b'}]),'');
});

test('duplicated set ordinals never fabricate a sets/repetitions achievement',()=>{
 const g=goal({type:'sets_reps',target:0,sets:3,reps:12});
 const recorded=session('2026-12-01',[[0,12],[0,12],[0,12]],'bench-series','bodyweight');
 recorded.exercises[0].sets.forEach(set=>{set.order=1;});
 const result=evaluateGoal(g,undefined,[],[recorded],'2026-12-01');assert.equal(result.achievedAt,null);assert.equal(result.current.value,12);
});

test('schedule references separate proximity, baseline change and expected progress',()=>{
 const g=goal({type:'sets_reps',target:0,sets:3,reps:10,createdAt:'2026-11-01T10:00:00Z',deadline:'2026-12-01',baseline:{value:10,day:'2026-11-01',label:'10 reps'}});
 const at=(reps,today='2026-11-16')=>evaluateGoal(g,undefined,[],[session('2026-11-16',[[0,reps],[0,reps],[0,reps]],'bench-series','bodyweight')],today);
 const on=at(7);assert.equal(on.proximity,70);assert.ok(Math.abs(on.progress-55)<1e-8);assert.equal(on.schedule.expectedProgress,50);assert.equal(on.schedule.status,'on-track');
 assert.equal(at(8).schedule.status,'ahead');
 assert.equal(at(5).schedule.status,'behind');
 assert.equal(at(8,'2026-12-02').schedule.status,'behind','overdue unachieved goals do not appear on track');
 const stale=at(7,'2027-01-01');assert.equal(stale.schedule.status,'insufficient');assert.equal(stale.schedule.expectedProgress,null);
 assert.equal(evaluateGoal({...g,baseline:null},undefined,[],[],'2026-11-16').schedule.status,'insufficient');
 const fresh=goal({createdAt:'2026-12-01T09:00:00Z',baseline:{value:50,day:'2026-12-01',label:'start'}});
 assert.equal(evaluateGoal(fresh,undefined,[],[session('2026-12-01',[[50,8]])],'2026-12-01').schedule.status,'insufficient');
});
test('weight-loss schedule works in the decreasing direction and target selection supports milestones',async()=>{
 const {scheduleComparison,relevantWeightGoal}=await import(`${root}/src/domains/goals/model.js`);
 const baseline={day:'2026-11-01',value:90,label:'90 kg'};
 const current={day:'2026-11-16',value:85,label:'85 kg',id:'w',achieved:false};
 const reference=scheduleComparison(baseline,current,80,'2026-11-01','2026-12-01','2026-11-16',false,false);
 assert.equal(reference.actualProgress,50);assert.equal(reference.status,'on-track');assert.equal(reference.expectedValue,85);
 const options=[{id:'overdue',type:'body_weight',target:80,deadline:'2026-11-20',achievedAt:null},{id:'next',type:'body_weight',target:82,deadline:'2027-02-13',achievedAt:null},{id:'later',type:'body_weight',target:85,deadline:'2027-06-01',achievedAt:null}];
 assert.equal(relevantWeightGoal(options,'2026-12-01').id,'next');
 assert.equal(relevantWeightGoal(options.map(g=>g.id==='next'?{...g,achievedAt:'2026-11-30'}:g),'2026-12-01').id,'later');
 assert.equal(relevantWeightGoal([],'2026-12-01'),undefined);
});


test('a lighter recovery session does not erase the best squat performance',()=>{
 const g=goal({target:120,reps:8,baseline:{value:epley(95,9),day:'2026-11-24',label:'95 kg × 9'}});
 const sessions=[session('2026-11-05',[[140,5]]),session('2026-12-06',[[110,5]]),session('2026-12-08',[[90,10]])];
 const result=evaluateGoal(g,undefined,[],sessions,'2026-12-09');
 assert.equal(result.current.value,epley(110,5));
 assert.equal(result.bestSinceStart.day,'2026-12-06');
 assert.equal(result.recentBest.day,'2026-12-06');
 assert.equal(result.latest.value,epley(90,10));
 assert.ok(Math.abs(result.proximity-100*epley(110,5)/epley(120,8))<1e-8);
 assert.equal(result.history.length,3);
 assert.equal(result.records.length,3);
 assert.equal(result.achievedAt,null);
 assert.equal(result.schedule.actualProgress,result.progress);
});
test('historical progress is retained while recent strength and freshness reflect later training',()=>{
 const g=goal({deadline:'2027-02-13'});
 const sessions=[session('2026-12-01',[[55,8]]),session('2027-01-05',[[45,8]])];
 const result=evaluateGoal(g,undefined,[],sessions,'2027-01-06');
 assert.equal(result.current.value,epley(55,8));
 assert.equal(result.recentBest.value,epley(45,8));
 assert.equal(result.stale,false);
 assert.ok(result.schedule.actualProgress<result.progress);
 assert.ok(Math.abs(result.requiredWeekly-(result.targetValue-result.recentBest.value)*7/result.remainingDays)<1e-8);
 const stale=evaluateGoal(g,undefined,[],sessions,'2027-02-06');
 assert.equal(stale.current.value,epley(55,8));
 assert.equal(stale.recentBest,null);
 assert.equal(stale.status,'outdated');
 assert.equal(stale.requiredWeekly,null);
});
test('sets and reps goals retain their best complete session without merging separate sessions',()=>{
 const g=goal({type:'sets_reps',target:0,sets:3,reps:12});
 const result=evaluateGoal(g,undefined,[],[session('2026-12-01',[[0,11],[0,10],[0,9]],'bench-series','bodyweight'),session('2026-12-05',[[0,8],[0,7]],'bench-series','bodyweight')],'2026-12-06');
 assert.equal(result.current.value,30);
 assert.equal(result.latest.value,15);
 assert.equal(result.achievedAt,null);
});
test('before goal creation only the latest compatible session is used as fallback',()=>{
 const result=evaluateGoal(goal(),undefined,[],[session('2026-11-21',[[70,8]]),session('2026-11-24',[[45,9]])],'2026-11-25');
 assert.equal(result.bestSinceStart,null);
 assert.equal(result.current.value,epley(45,9));
 assert.equal(result.achievedAt,null);
});
