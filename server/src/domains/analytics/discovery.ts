import { z } from "zod";
import { HttpError } from "../../shared/errors.js";
import { shift, today } from "../../shared/calendar.js";
import { inSavepoint } from "../../shared/postgres.js";
import { dates, localDays } from "../integrations/tool-contract.js";
import type { Scope } from "../integrations/oauth.js";
import { catalog, publicDefinition, type Definition } from "./catalog.js";
import { plan, expression, type Expression } from "./service.js";
import { pearson, spearman, type Pair } from "./statistics.js";

export const discoveryInput = {
  range: z.union([z.strictObject({start:z.iso.date(),end:z.iso.date()}),z.strictObject({lastDays:z.number().int().min(30).max(90)})]).default({lastDays:60}),
  metrics:z.array(z.string().min(1).max(200)).min(2).max(12).optional(),
  exerciseVariantId:z.string().min(1).max(1000).optional(),
  limit:z.number().int().min(1).max(12).default(8),
};
const schema=z.strictObject(discoveryInput);
export type DiscoveryInput=z.infer<typeof schema>;
type DatedPair=Pair & {day:string};
export const discoveryPolicy={version:"1",maxMetrics:12,maxDays:90,maxDailyPairs:66,maxCurated:4,minPairs:30,minCoverage:0.6,minHalfPairs:12,minEffect:0.35,minHalfEffect:0.2};
const finite=(n:number|null):n is number=>n!==null&&Number.isFinite(n);

export function assess(pairs:DatedPair[],eligible:number,start:string,end:string,calendar=true) {
  const ordered=[...pairs].sort((a,b)=>a.day.localeCompare(b.day));
  const split=shift(start,Math.floor((Date.parse(end)-Date.parse(start))/172800000));
  const a=ordered.filter(p=>p.day<=split), b=ordered.filter(p=>p.day>split);
  const r=pearson(ordered), rho=spearman(ordered), early=spearman(a), late=spearman(b);
  const coverage=eligible?ordered.length/eligible:0;
  // First differences are a sensitivity check, not an independence correction.
  const changes=ordered.slice(1).flatMap((p,i)=>{
    const prior=ordered[i];
    return p.day>prior.day&&(!calendar||p.day===shift(prior.day,1))?[{x:p.x-prior.x,y:p.y-prior.y}]:[];
  });
  const difference=pearson(changes);
  const stable=finite(rho)&&finite(early)&&finite(late)&&a.length>=discoveryPolicy.minHalfPairs&&b.length>=discoveryPolicy.minHalfPairs&&Math.sign(rho)===Math.sign(early)&&Math.sign(rho)===Math.sign(late)&&Math.min(Math.abs(early),Math.abs(late))>=discoveryPolicy.minHalfEffect;
  const trendSensitive=!finite(difference)||!finite(rho)||Math.sign(difference)!==Math.sign(rho)||Math.abs(difference)<0.15;
  const reasons:string[]=[];
  if(ordered.length<discoveryPolicy.minPairs) reasons.push("insufficient_pairs");
  if(coverage<discoveryPolicy.minCoverage) reasons.push("low_coverage");
  if(!finite(rho)||!finite(r)) reasons.push("undefined_coefficient");
  else if(Math.abs(rho)<discoveryPolicy.minEffect) reasons.push("weak_effect");
  else if(Math.sign(r)!==Math.sign(rho)) reasons.push("method_disagreement");
  if(!stable) reasons.push("unstable_temporal_halves");
  if(trendSensitive) reasons.push("trend_sensitive_or_unverified");
  const score=!reasons.length&&finite(rho)&&finite(early)&&finite(late)&&finite(difference)
    ? Math.min(Math.abs(rho),Math.abs(early),Math.abs(late),Math.abs(difference))*coverage*Math.sqrt(Math.min(1,ordered.length/60))
    : null;
  return {pearson:r,spearman:rho,pairedSamples:ordered.length,eligibleSamples:eligible,coverage,
    temporal:{split,early:{samples:a.length,spearman:early},late:{samples:b.length,spearman:late}},
    firstDifferences:{samples:changes.length,pearson:difference},score,reasons};
}
function sources(m:Definition){return m.source.split(" + ");}
function compatible(a:Definition,b:Definition) {
  return a.id!==b.id&&!sources(a).some(s=>sources(b).includes(s));
}
const priority=["nutrition.calories","body.weight","movement.steps","training.sessions","digital.active_minutes","places.dwell_minutes","training.minutes","nutrition.carbs","places.travel_minutes","nutrition.protein"];
function dailyEligible(m:Definition) {
  return m.nativeGrain==="day"&&!m.filters.some(f=>f!=="category")&&m.id!=="goals.recorded_completions";
}
type Candidate={id:string;label:string;x:Expression;y:Expression;grain:"day"|"training_session"};
const exp=(metric:string,options:Partial<Expression>={}):Expression=>expression.parse({metric,...options});
function curated(defs:Definition[],exercise?:string):Candidate[] {
  const ids=new Set(defs.map(m=>m.id)), out:Candidate[]=[];
  const add=(id:string,label:string,x:Expression,y:Expression,grain:Candidate["grain"]="day")=>{
    if(ids.has(x.metric)&&ids.has(y.metric))out.push({id,label,x,y,grain});
  };
  add("nutrition-weight-7d","Prior 7-day energy and daily weight",exp("nutrition.calories",{aggregation:"avg",window:{days:7,excludeCurrent:true}}),exp("body.weight"));
  const journal=defs.find(m=>m.source==="journal");
  if(journal) add("digital-journal-next-day","Previous-day digital activity and Journal rating",exp("digital.active_minutes",{lagDays:1}),exp(journal.id));
  if(exercise){
    const y=exp("training.estimated_1rm",{filters:{exerciseVariantId:exercise}});
    add("nutrition-performance-7d","Prior 7-day energy and exercise performance",exp("nutrition.calories",{aggregation:"avg",window:{days:7,excludeCurrent:true}}),y,"training_session");
    if(journal)add("journal-performance","Explicit workout rating and performance",exp(journal.id),y,"training_session");
  }
  return out.slice(0,discoveryPolicy.maxCurated);
}
function rangeFor(input:DiscoveryInput) {
  const yesterday=shift(today(),-1);
  const r="lastDays" in input.range?dates({start:shift(yesterday,1-input.range.lastDays),end:yesterday}):dates(input.range);
  if(r.end>yesterday||r.end<shift(r.start,29)||r.end>shift(r.start,89))throw new HttpError(400,"Discovery requires 30–90 elapsed calendar days, ending before today.");
  return r;
}
export async function discoverInsights(user:string,has:(s:Scope)=>boolean,input:DiscoveryInput) {
  const {start,end}=rangeFor(input), days=localDays(start,end), definitions=await catalog(user,has);
  const candidates=definitions.filter(dailyEligible);
  const explicit=input.metrics?.map(id=>{
    const m=candidates.find(d=>d.id===id);
    if(!m)throw new HttpError(400,"Metric is unavailable or incompatible with daily discovery.");
    return m;
  });
  // Prioritize domain diversity, then numeric custom metrics. Never enumerate the entire account catalog.
  const ordered=[...candidates].sort((a,b)=>{
    const rank=(m:Definition)=>{const i=priority.indexOf(m.id);return i<0?m.source==="journal"?4.5:100:i;};
    return rank(a)-rank(b)||a.id.localeCompare(b.id);
  });
  const selected=[...new Map((explicit??ordered).map(d=>[d.id,d])).values()].slice(0,discoveryPolicy.maxMetrics);
  const loaded=new Map<string,{timezone:string;points:Map<string,number>;version:string;unit:string}>();
  const failures:{id:string;reason:string}[]=[];
  for(const metric of selected){
    try{
      const data=await inSavepoint(async()=>{
        const points=new Map<string,number>();
        let timezone="",unit=metric.unit;
        // Reuse planner/provider limits. Expensive domains use at most three 30-day chunks.
        const chunks=metric.source.includes("places")||metric.source.includes("digital_activity");
        for(let first=start;first<=end;){
          const bound=chunks&&shift(first,29)<end?shift(first,29):end;
          const part=await plan(user,has,[exp(metric.id)],{range:{start:first,end:bound},grain:"day"});
          if(timezone&&timezone!==part.timezone)throw new HttpError(400,"Inconsistent source timezone.");
          timezone=part.timezone;unit=part.metrics[0].unit;
          for(const row of part.rows)if(row.points[0].value!==null)points.set(row.day,row.points[0].value);
          first=shift(bound,1);
        }
        return {timezone,points,version:metric.version,unit};
      });
      loaded.set(metric.id,data);
    }catch(error){failures.push({id:metric.id,reason:error instanceof HttpError?error.message:"Source unavailable."});}
  }
  const matrix:{x:string;y:string;pearson:number|null;spearman:number|null;pairedSamples:number;coverage:number;status:string}[]=[];
  const insights=[];
  let tested=0;
  for(let i=0;i<selected.length;i++)for(let j=i+1;j<selected.length;j++){
    const x=selected[i],y=selected[j],a=loaded.get(x.id),b=loaded.get(y.id);
    const unavailable=!a||!b?"source_unavailable":a.timezone!==b.timezone?"timezone_mismatch":!compatible(x,y)?"structurally_related":null;
    if(unavailable||!a||!b){matrix.push({x:x.id,y:y.id,pearson:null,spearman:null,pairedSamples:0,coverage:0,status:unavailable??"source_unavailable"});continue;}
    const pairs=days.flatMap(day=>{const left=a.points.get(day),right=b.points.get(day);return left!==undefined&&right!==undefined?[{day,x:left,y:right}]:[];});
    const result=assess(pairs,days.length,start,end);tested++;
    matrix.push({x:x.id,y:y.id,pearson:result.pearson,spearman:result.spearman,pairedSamples:result.pairedSamples,coverage:result.coverage,status:result.reasons[0]??"candidate"});
    if(result.score!==null)insights.push({id:x.id+"|"+y.id,label:x.label+" and "+y.label,kind:"exploratory",x:exp(x.id),y:exp(y.id),grain:"day",...result});
  }
  const templates=curated(definitions,input.exerciseVariantId);
  let curatedTested=0;
  for(const item of templates){
    try{
      const pairs=await inSavepoint(async()=>{
        // Digital lag template has a narrower, explicitly reported range to keep provider reads bounded.
        const first=item.x.metric==="digital.active_minutes"&&end>shift(start,30)?shift(end,-30):start;
        const result=await plan(user,has,[item.x,item.y],{range:{start:first,end},grain:item.grain});
        const observations=result.rows.flatMap(row=>row.points[0].value!==null&&row.points[1].value!==null?[{day:row.day,x:row.points[0].value,y:row.points[1].value}]:[]);
        return {...assess(observations,result.rows.length,first,end,item.grain==="day"),start:first,end};
      });
      curatedTested++;
      // Keep curated results even when suppressed so users see why they are not ranked.
      insights.push({...item,kind:"curated",...pairs});
    }catch(error){failures.push({id:item.id,reason:error instanceof HttpError?error.message:"Source unavailable."});}
  }
  insights.sort((a,b)=>(b.score??-1)-(a.score??-1)||a.id.localeCompare(b.id));
  return {start,end,policy:discoveryPolicy,
    family:{selectedMetrics:selected.length,possiblePairs:selected.length*(selected.length-1)/2,dailyTested:tested,curatedSelected:templates.length,curatedTested,rankedCandidates:insights.filter(i=>i.score!==null).length},
    metrics:selected.map(m=>({...publicDefinition(m),timezone:loaded.get(m.id)?.timezone??null,observedDays:loaded.get(m.id)?.points.size??0})),
    matrix,insights:insights.slice(0,input.limit),failures,
    warnings:["Exploratory descriptive associations, not causal findings. Multiple comparisons increase false discoveries; no p-values or significance claims are reported.","Temporal halves and first differences are sensitivity checks, not independent replication. Missing-not-at-random data and serial dependence can still distort results.","No results are persisted. Every scan uses currently authorized source data; source windows may be narrower for expensive curated templates."]};
}
