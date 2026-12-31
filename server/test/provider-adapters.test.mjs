import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
const build=process.env.DACHO_TEST_BUILD_DIR||"../dist";
const load=name=>import(build+"/src/integrations/providers/"+name+".js");
const {syncBoostcamp,validateHistory,validateDurations}=await load("boostcamp");
const {prepareWorkouts,boostcampDigest}=await load("boostcamp-normalize");
const {readProgram}=await load("boostcamp-program");
const {shape,detailCandidates,pullProgramSections}=await load("boostcamp-audit");
const {normalizeRenpho,fetchRenpho,connectRenpho,encryptRenpho,decryptRenpho}=await load("renpho");
const {parseProviderJson,transport,ProviderHttpError}=await load("http");
const now=Date.parse("2026-12-17T12:00:00Z");
const day="2026-11-29";
const exercise=(name="High-Bar Squat (Barbell)")=>({name,exercise_id:name,sets:[
  {id:name+"-1",archived_reps:8,archived_weight:220.4622622,archived_weight_unit:"lb",archived_rir:1},
  {id:name+"-warmup",isWarmup:true,archived_reps:10,archived_weight:40},
]});
const workout=(id="one")=>({id,finished_at:day+"T12:00:00Z",title:"A",records:[exercise(),{type:"Superset",supersets:[exercise("Leg Extension"),exercise("Hanging Leg Raise")]}]});
const history=()=>({[day]:[workout()]});
const durations=(updated,hasMore=false)=>({data:{paged:{program_workout_log:{updated,hasMore}}}});
function planFixture(){
  const ex={id:"squat",name:"Squat",uniq:"a",muscles:["quads"],sets:[{target_min:6,target_max:8,target_type:"reps",intensity:[1,2],intensity_unit:"RIR"}]};
  const workouts=[1,2].map(week=>({id:"w"+week,week,day:1,name:"A",exercises:[structuredClone(ex)]}));
  const variant={name:"Default",weeks:[{days:[{}]},{days:[{}]}],workouts};
  const own={id:"p",title:"Plan",variations:JSON.stringify([variant])};
  return {pull:{data:{paged:{user_program:{hasMore:false,updated:[own]}}}},home:{data:[{status:"doing",program_id:"p",program_log_id:"e",nextWorkout:{week:2,day:1,exercises:[structuredClone(ex)]}}]},own,variant};
}
test("Boostcamp retains Python JSON-based identifiers and ordered normalized sets",()=>{
  const [w]=prepareWorkouts(history(),"2026-11-20",[],()=>{},now);
  assert.equal(w.key,"id-"+createHash("sha256").update('["one"]').digest("hex").slice(0,32));
  assert.equal(boostcampDigest("p","1","2"),createHash("sha256").update('["p", "1", "2"]').digest("hex").slice(0,32));
  assert.deepEqual(w.sets.map(s=>[s.exercise_order,s.number,s.weight,s.reps,s.rir]),[[1,1,100,8,1],[2,1,100,8,1],[3,1,100,8,1]]);
  assert.equal(w.fully_mapped,true);
  assert.equal(w.started,"2026-11-29T12:00:00.000Z");
  const duplicate={...history(),[day]:[workout(),workout()]};
  const reports=[];assert.deepEqual(prepareWorkouts(duplicate,day,[],code=>reports.push(code),now),[]);
  assert.equal(reports.filter(code=>code==="workout_identity_collision").length,2);
});
test("The import cutoff is a day in the account calendar",()=>{
  const late={[day]:[{...workout(),finished_at:"2026-11-29T02:00:00Z"}]};
  assert.equal(prepareWorkouts(late,day,[],()=>{},now).length,1);
  assert.equal(prepareWorkouts(late,day,[],()=>{},now,"America/New_York").length,0);
});
test("A per-side note only splits exercises that can be done one side at a time",()=>{
  const noted=(name,notes)=>({...exercise(name),notes});
  const [w]=prepareWorkouts({[day]:[{...workout(),records:[
    noted("Seated Row (Machine)","Per side"),noted("Single Arm Row (Cable)","Per side"),
    noted("Seated Row (Machine)","Per side, slow on the way back"),
  ]}]},day,[],()=>{},now);
  assert.deepEqual(w.sets.map(s=>s.note.split("\n").slice(1).join("|")),["","Per side","slow on the way back"]);
});
test("Boostcamp validates history, durations and rejects partial or duplicate results",()=>{
  assert.deepEqual(validateHistory({data:history()}),history());
  for(const payload of [{},{data:{"2026-02-30":[]}}, {data:{[day]:[null]}}])assert.throws(()=>validateHistory(payload));
  const result=validateDurations(durations([5633,0,-1,true,"60",12.5,null].map((duration,i)=>({id:String(i),status:"done",duration}))));
  assert.deepEqual([...result.durations],[["0",5633]]);
  for(const payload of [{},durations([],true),durations([{id:"a"},{id:"a"}]),durations([null])])assert.throws(()=>validateDurations(payload));
});
test("Boostcamp login and sync use the same verified token for history and enrichment",async()=>{
  let loginCalled=false;
  const connected=await syncBoostcamp({operation:"connect",email:"test@example.invalid",password:"synthetic"},async(url,body)=>{
    loginCalled=true;assert.match(url,/verifyPassword/);assert.equal(body.returnSecureToken,true);return {idToken:"id",refreshToken:"refresh"};
  });
  assert.equal(loginCalled,true);assert.deepEqual(connected,{ok:true,refreshToken:"refresh"});
  const {pull,home}=planFixture();pull.data.paged.program_workout_log={hasMore:false,updated:[{id:"one",duration:5633,status:"done",program_id:"p",program_log_id:"e",week:0,day:0}]};
  const seen=[];
  const result=await syncBoostcamp({operation:"sync",cutoff:"2026-11-20",refreshToken:"old",exercises:[]},async(url,body,headers={})=>{
    seen.push(url);
    if(url.includes("securetoken")){assert.equal(new URLSearchParams(body).get("refresh_token"),"old");return {id_token:"fresh",refresh_token:"rotated"};}
    if(url.endsWith("/programs/history")){assert.equal(headers.Authorization,"FirebaseIdToken:fresh");return {data:history()};}
    if(url.endsWith("/sync/v3/pull")){assert.equal(headers.Authorization,"Bearer fresh");return pull;}
    if(url.endsWith("/home/programs"))return home;
    throw Error("Unexpected request");
  },now);
  assert.equal(result.ok,true);assert.equal(result.refreshToken,"rotated");assert.equal(result.workouts[0].duration_seconds,5633);
  assert.deepEqual(result.workouts[0].program_context,{programId:"p",enrollmentId:"e",week:0,day:0});
  assert.equal(result.programResult.state,"verified");assert.equal(seen.length,4);
});
test("Boostcamp imports the current plan without history and preserves rotated tokens on failure",async()=>{
  const {pull,home}=planFixture();
  const result=await syncBoostcamp({operation:"sync",cutoff:day,refreshToken:"old"},async url=>{
    if(url.includes("securetoken"))return {id_token:"fresh",refresh_token:"new"};
    if(url.endsWith("/programs/history"))return {data:{}};
    if(url.endsWith("/sync/v3/pull"))return pull;
    if(url.endsWith("/home/programs"))return home;
    throw Error("Unexpected request");
  },now);
  assert.equal(result.ok,true);assert.deepEqual(result.workouts,[]);assert.equal(result.programResult.state,"verified");
  const failed=await syncBoostcamp({operation:"sync",cutoff:day,refreshToken:"old"},async url=>{
    if(url.includes("securetoken"))return {id_token:"fresh",refresh_token:"new"};
    throw new ProviderHttpError(503);
  },now);
  assert.deepEqual(failed,{ok:false,code:"http_503",refreshToken:"new"});
});
test("Boostcamp requires a uniquely verified own program and handles scalar RPE",()=>{
  const fixture=planFixture();
  const {pull,home,own,variant}=fixture;
  variant.workouts[0].exercises[0].sets=[{target:8,intensity:8.5,intensity_unit:"RPE"}];
  variant.workouts[1].exercises[0].sets=[{target:0,target_min:6,target_max:8,intensity:[8,9],intensity_unit:"RPE_range"}];
  home.data[0].nextWorkout.exercises[0].sets=structuredClone(variant.workouts[1].exercises[0].sets);
  delete variant.workouts[0].id;variant.workouts[1].id="";
  own.variations=JSON.stringify([variant]);
  const result=readProgram(pull,home);
  assert.equal(result.state,"verified");assert.equal(result.plan.week,2);
  assert.deepEqual(result.plan.snapshot.workouts.map(w=>w.id),["week:1:day:1","week:2:day:1"]);
  assert.deepEqual(result.plan.snapshot.workouts.map(w=>w.exercises[0].sets[0].intensity),[[8.5],[8,9]]);
  home.data[0].nextWorkout.exercises[0].sets[0].target_min=10;
  assert.equal(readProgram(pull,home).state,"unavailable");
  pull.data.paged.user_program.hasMore=true;assert.equal(readProgram(pull,home).reason,"incomplete_programs");
  pull.data.paged.user_program.hasMore=false;home.data[0].program_id="catalog";assert.equal(readProgram(pull,home).reason,"active_program_not_in_own_programs");
  const duplicate=planFixture();duplicate.variant.workouts[1].week=1;duplicate.own.variations=JSON.stringify([duplicate.variant]);assert.equal(readProgram(duplicate.pull,duplicate.home).reason,"duplicate_workout");
});
test("Boostcamp discovery summarizes shapes without values and limits candidates",()=>{
  const {pull}=planFixture();
  const summary=JSON.stringify(shape(pullProgramSections(pull)));
  assert.ok(summary.includes("user_program"));assert.ok(!summary.includes('"Plan"'));assert.ok(!summary.includes('"Squat"'));
  assert.deepEqual(detailCandidates({data:{rows:[{program_id:"a",status:"done"},{program_id:"b",status:"doing"},{program_id:"invalid/abc"},{program_id:"c"}]}}),["b","a"]);
});
const renphoRow=(id="123",owner="1234")=>({id,bUserId:owner,timeStamp:1767268800000,weight:"78.2",bodyfat:13.5,muscle:54,bmi:0});
const envelope=data=>({code:200, data:encryptRenpho(data)});
test("RENPHO preserves measurement identity, units and wire encryption",()=>{
  assert.deepEqual(normalizeRenpho(renphoRow(123),"1234",now),{id:"123",at:"2026-01-01T12:00:00.000Z",kg:78.2,metrics:{bodyfat:13.5,muscle:54}});
  assert.throws(()=>normalizeRenpho(renphoRow(123,"other"),"1234",now));
  assert.throws(()=>normalizeRenpho({...renphoRow(),timeStamp:null},"1234",now));
  const sample={weight:"78.2",unicode:"Ö"};
  assert.deepEqual(decryptRenpho(encryptRenpho(sample)),sample);
  assert.equal(parseProviderJson('{"id":1234567890123456789}').id,"1234567890123456789");
});
test("RENPHO login extracts the account and does not send existing-session headers",async()=>{
  const result=await connectRenpho("user@example.invalid","synthetic",async(url,body,headers)=>{
    assert.match(url,/user\/login$/);assert.equal(headers.token,undefined);
    assert.equal(decryptRenpho(body.encryptData).login.password,"synthetic");
    return envelope({login:{id:"1234",token:"session"}});
  });
  assert.deepEqual(result,{accountId:"1234",token:"session"});
});
test("RENPHO reads only owner records, with authenticated pagination",async()=>{
  let requests=0;
  const result=await fetchRenpho({accountId:"1234",token:"session"},async(url,body,headers)=>{
    requests++;assert.equal(headers.userId,"1234");assert.equal(headers.token,"session");
    if(url.endsWith("device/count"))return envelope({scale:[{tableName:"measurements_info_10",userIds:["1234"]},{tableName:"foreign",userIds:["5678"]}]});
    assert.match(url,/queryBodyCompositionMeasureData$/);
    const query=decryptRenpho(body.encryptData);assert.deepEqual(query.userIds,["1234"]);assert.equal(query.tableName,"measurements_info_10");
    return envelope([renphoRow(),renphoRow("foreign","5678")]);
  });
  assert.equal(requests,2);assert.equal(result.length,1);assert.equal(result[0].id,"123");
});
test("RENPHO falls back to weight history and accepts valid empty history",async()=>{
  const session={accountId:"1234",token:"session"};
  const device=()=>envelope({scale:[{tableName:"measurements_info_10",userIds:["1234"]}]});
  const result=await fetchRenpho(session,async url=>url.endsWith("device/count")?device():url.endsWith("queryBodyCompositionMeasureData")?envelope([]):envelope([renphoRow()]));
  assert.equal(result.length,1);
  assert.deepEqual(await fetchRenpho(session,async url=>url.endsWith("device/count")?device():{msg:"success",data:encryptRenpho([])}),[]);
  assert.deepEqual(await fetchRenpho(session,async url=>url.endsWith("device/count")?envelope({scale:[]}):envelope([])),[]);
});
test("RENPHO distinguishes malformed history, repeated pages, invalid readings and unmatched owners",async()=>{
  const session={accountId:"1234",token:"session"};
  const device=envelope({scale:[{tableName:"measurements_info_10",userIds:["1234"]}]});
  for (const [value, diagnostic] of [
    [{items:[renphoRow()]},"measurement_history"],
    [Array.from({length:50},(_,i)=>renphoRow(String(i))),"pagination"],
    [[{...renphoRow(),timeStamp:null}],"measurement_record"],
    [[renphoRow("foreign","5678")],"owner"],
  ]) {
    await assert.rejects(fetchRenpho(session,async url=>url.endsWith("device/count")?device:envelope(value)),{code:"invalid_response",diagnostic});
  }
});
test("Provider HTTP uses POST, disallows redirects and rejects unauthorized responses without retry",async()=>{
  let calls=0;
  const send=transport(new AbortController().signal,async(url,init)=>{
    calls++;assert.equal(init.method,"POST");assert.equal(init.redirect,"error");assert.equal(init.headers.Authorization,"Bearer test");
    return new Response('{"ok":true}',{status:200});
  });
  assert.deepEqual(await send("https://example.invalid",{},{Authorization:"Bearer test"}),{ok:true});
  assert.equal(calls,1);
  let deniedCalls=0;
  const denied=transport(new AbortController().signal,async()=>{deniedCalls++;return new Response("",{status:401});});
  await assert.rejects(denied("https://example.invalid",{}),{status:401});assert.equal(deniedCalls,1);
});

test("Boostcamp rejects distinct log IDs for the same provider slot before returning the import contract",()=>{
  const first={...workout("first"),program_id:"p",week:0,day:1};
  const second={...first,id:"second"};
  const result=prepareWorkouts({[day]:[first]},day,[],()=>{},now);
  assert.equal(result.length,1);
  assert.equal(Object.hasOwn(result[0],"slot"),false);
  assert.deepEqual(prepareWorkouts({[day]:[first,second]},day,[],()=>{},now),[]);
  const withoutId={...first,id:undefined};
  assert.equal(prepareWorkouts({[day]:[withoutId]},day,[],()=>{},now)[0].key,"slot-"+boostcampDigest("p","0","1"));
});
