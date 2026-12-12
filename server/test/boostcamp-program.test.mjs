import test from "node:test";
import assert from "node:assert/strict";
import { nextPlanVersion, planHash, currentProgramSlots } from "../dist/src/domains/training/boostcamp-program.js";
const set = {target:8,targetMin:6,targetMax:8,targetType:"reps",targetUnit:"reps",intensity:[1,2],intensityUnit:"RIR",source:"",from:""};
const exercise={id:"e",key:"k",name:"Squat",type:"",muscles:["Quads"],note:"",alternatives:[],sets:[set]};
const plan={programId:"p",enrollmentId:"a",week:1,day:1,snapshot:{title:"Plan",variation:"Default",variationIndex:0,workouts:[{id:"w",week:1,day:1,name:"A",exercises:[exercise]}]}};
test("first import v1.0; progress is not a revision; prescription changes are",()=>{
 const initial=nextPlanVersion(undefined,plan);
 assert.deepEqual([initial.major,initial.minor,initial.changed],[1,0,true]);
 const prior={major:1,minor:0,program_id:"p",content_hash:planHash(plan.snapshot)};
 assert.equal(nextPlanVersion(prior,{...plan,week:2,enrollmentId:"b"}).changed,false);
 const modified=structuredClone(plan); modified.snapshot.workouts[0].exercises[0].sets[0].targetMax=9;
 assert.equal(nextPlanVersion(prior,modified).minor,1);
 assert.equal(nextPlanVersion(prior,{...plan,programId:"q"}).major,2);
});
test("projection keeps explicit targets and does not invent weekdays",()=>{
 const slots=currentProgramSlots({snapshot:plan.snapshot,current_week:1,observed_at:new Date("2026-12-12")});
 assert.deepEqual(slots[0].reps,[6,8]);
 assert.deepEqual(slots[0].rir,[1,2]);
 assert.equal(slots[0].weekday,"");
});
