import { accountTimezone } from "../../shared/account-calendar.js";
import { calendarFor, shiftDay } from "../../shared/calendar.js";
import { HttpError } from "../../shared/errors.js";
import { postgresConnection } from "../../shared/postgres.js";
import { readPlaces } from "../places/analytics.js";
import { zonesFor, settingsFor } from "../places/store.js";
import { overview, summarize, type Span } from "../digital-activity/analytics.js";
import { rules } from "../digital-activity/store.js";
import { range as nutritionRange, dayStates, summarize as summarizeNutrition } from "../nutrition/data.js";
import { timelineSessions } from "../physical-activity/store.js";
import type { Scope } from "../integrations/oauth.js";
import { bounds, eventTime, eventOnDay, eventOrder, sourceNames, unionIntervals, type TimelineEvent, type Source, type TimelineInput, type Evidence } from "./model.js";
export const timelineScopes: Scope[] = ["places:detail", "digital:detail", "training:read", "physical-activity:read", "nutrition:read", "journal:read"];
type Access = (scope: Scope) => boolean;
type Day = ReturnType<typeof bounds>[number];
type SourceRead = { events: TimelineEvent[]; summaries: Record<string, Record<string, number|null>> };
const iso = (n: number) => new Date(n).toISOString();
const dayHref = (source: Source, day: string) => source === "nutrition" ? "/nutrition?date="+day : source === "places" ? "/places?day="+day+"#history" : source === "digital" ? "/more?view=digital-activity&day="+day+"#history" : source === "journal" ? "/more?view=journal#entries" : "/training#all-sessions";
function make(source:Source,id:string,kind:string,title:string,time:TimelineEvent["time"],evidence:Evidence,href:string,metrics:TimelineEvent["metrics"]={},detail?:string,domain:string=source):TimelineEvent {
  return {id:source+":"+id,source,kind,title,time,evidence,status:"recorded",href,metrics,references:[{domain,id}],...(detail?{detail}:{})};
}
function interval(start:number,end:number):TimelineEvent["time"] {return {kind:"interval",start:iso(start),end:iso(end)};}
function sumDuration(events: TimelineEvent[]) {
  return unionIntervals(events.flatMap(e=>e.time.kind==="interval"?[{start:Date.parse(e.time.start),end:Date.parse(e.time.end)}]:[])).reduce((n,e)=>n+e.end-e.start,0)/1000;
}
async function places(user:string, days:Day[]):Promise<SourceRead> {
  const settings = await settingsFor(user);
  const first=days[0],last=days.at(-1)!;
  // Places may retain a different source timezone; translate the actual requested instant range.
  const sourceCalendar=calendarFor(settings.timezone);
  const from=sourceCalendar.dayAt(first.start),to=sourceCalendar.dayAt(last.end-1);
  const [data,zones]=await Promise.all([readPlaces(user,{from,to}),zonesFor(user)]);
  const names=new Map(zones.map(z=>[z.id,z.name]));
  const events=data.spans.filter(s=>s.end>s.start).map(s=>{
    const reconstructed=s.reconstructed || (s.reconstructedMilliseconds??0)>0;
    const evidence:Evidence=s.type==="unknown"||s.type==="uncertain"?"unknown":reconstructed?"reconstructed":s.type==="movement"||s.type==="unclassified"||s.method==="inferred"?"estimated":"observed";
    const title=(s.zoneId?names.get(s.zoneId):undefined)??(s.type==="movement"?"Travel":s.type==="unknown"?"No location data":s.type==="uncertain"?"Insufficient location evidence":s.area?.name??"Unclassified location");
    return make("places",[s.zoneId??s.type,s.start,s.end].join(":"),s.type,title,interval(s.start,s.end),evidence,dayHref("places",first.day),{},s.method);
  });
  const summaries=Object.fromEntries(days.map(day=>{
    const items=events.flatMap(e=>{const x=eventOnDay(e,day);return x?[x]:[];});
    const known=items.filter(e=>e.kind==="known"), observed=known.filter(e=>e.evidence==="observed");
    const hasEvidence=items.some(e=>e.evidence!=="unknown");
    return [day.day,{trackedSeconds:hasEvidence?sumDuration(known):null,observedSeconds:hasEvidence?sumDuration(observed):null,unknownSeconds:items.length?sumDuration(items.filter(e=>e.evidence==="unknown")):null}];
  }));
  return {events,summaries};
}
async function digital(user:string,days:Day[],zone:string):Promise<SourceRead>{
  const first=days[0],last=days.at(-1)!;
  let spans:Span[]=[];
  const data=await overview(user,{from:first.day,to:last.day},zone,value=>{spans=value;});
  const categories=await rules(user);
  const events:TimelineEvent[]=[];
  // Union by evidence rather than summing overlapping device intervals; do not bridge gaps.
  for(const [kind,selected] of [["active",spans.filter(s=>s.state==="active")],["inferred",spans.filter(s=>s.state==="unknown"&&s.inferred&&s.app)]] as const){
    const groups=unionIntervals(selected);
    let cursor=0;
    const sorted=[...selected].sort((a,b)=>a.start-b.start);
    for(const group of groups){
      const matching:Span[]=[];
      while(cursor<sorted.length&&sorted[cursor].start<group.end){matching.push(sorted[cursor]);cursor++;}
      const stat=summarize(matching,group.start,group.end,categories);
      const ranking=kind==="active"?stat.categories:stat.inferredCategories;
      const apps=kind==="active"?stat.apps:stat.inferredApps;
      const title=ranking[0]?.name??"Computer activity";
      events.push(make("digital",kind+":"+group.start+":"+group.end,kind,title,interval(group.start,group.end),kind==="active"?"observed":"estimated",dayHref("digital",first.day),{},apps.slice(0,4).map(a=>a.name).join(" · ")));
    }
  }
  const summaries=Object.fromEntries(data.daily.map(d=>[d.day,{activeSeconds:spans.some(s=>s.start<d.end&&s.end>d.start)?d.unique/1000:null,estimatedSeconds:spans.some(s=>s.start<d.end&&s.end>d.start)?d.estimatedUnique/1000:null}]));
  return {events,summaries};
}
async function activity(user:string,days:Day[],has:Access):Promise<SourceRead>{
  const first=days[0],last=days.at(-1)!;
  const rows=await timelineSessions(user,first.day,last.day,new Date(first.start),new Date(last.end),has("training:read"),has("physical-activity:read"));
  const events=rows.map(s=>make("activity",s.origin+":"+s.id,s.origin==="training"?"workout":"sport",s.title||s.sport,eventTime(s.day,s.startedAt,s.completedAt),s.source==="places"?"reconstructed":s.origin==="training"||s.origin==="manual"?"reported":"estimated",s.origin==="training"?"/training?session="+encodeURIComponent(s.id)+"#sessions":"/training?sportSession="+encodeURIComponent(s.id)+"#all-sessions",{durationSeconds:s.durationSeconds},s.sport,s.origin==="training"?"training":"physical-activity"));
  const summaries=Object.fromEntries(days.map(day=>{
    const items=events.filter(e=>eventOnDay(e,day));
    return [day.day,{sessions:items.length||null,elapsedSeconds:items.some(e=>e.time.kind==="interval")?sumDuration(items.flatMap(e=>{const x=eventOnDay(e,day);return x?[x]:[];})):null}];
  }));
  return {events,summaries};
}
async function nutrition(user:string,days:Day[],zone:string):Promise<SourceRead>{
  const first=days[0],last=days.at(-1)!;
  const [rows,states]=await Promise.all([nutritionRange(user,shiftDay(first.day,-1),shiftDay(last.day,1)),dayStates(user,first.day,last.day)]);
  const calendar=calendarFor(zone);
  const events=rows.map(e=>make("nutrition",e.id,"food",e.name,e.consumedAt?{kind:"instant",at:e.consumedAt}:{kind:"date",day:e.day},"reported",dayHref("nutrition",e.day),e.macros,e.quantity==null?undefined:e.quantity+" "+e.unit));
  const summaries=Object.fromEntries(days.map(day=>{
    const entries=rows.filter(e=>e.consumedAt?calendar.dayAt(Date.parse(e.consumedAt))===day.day:e.day===day.day);
    const s=summarizeNutrition(day.day,entries,states.find(x=>x.day===day.day));
    return [day.day,{kcal:entries.length?s.totals.kcal:null,protein:entries.length?s.totals.protein:null,entries:entries.length||null,partial:entries.length?Number(s.partial):null}];
  }));
  return {events,summaries};
}
async function journal(user:string,days:Day[]):Promise<SourceRead>{
  const first=days[0],last=days.at(-1)!;
  // Minimal projection: no hydrated cross-domain labels or private body text.
  const {rows}=await postgresConnection().query<{id:string;title:string;day:string;at:Date|null}>(
    'SELECT id,title,effective_day::text AS day,effective_at AS at FROM journal.entries WHERE user_id=$1 AND ((effective_at IS NULL AND effective_day BETWEEN $2 AND $3) OR (effective_at >= $4 AND effective_at < $5)) ORDER BY effective_day,id LIMIT 2001',
    [user,first.day,last.day,new Date(first.start),new Date(last.end)]);
  if(rows.length>2000)throw new HttpError(422,"Choose fewer days.");
  const events=rows.map(e=>make("journal",e.id,"reflection",e.title||"Journal entry",e.at?{kind:"instant",at:e.at.toISOString()}:{kind:"date",day:e.day},"reported","/more?view=journal&entry="+encodeURIComponent(e.id)+"#entries"));
  return {events,summaries:Object.fromEntries(days.map(day=>[day.day,{entries:events.filter(e=>eventOnDay(e,day)).length||null}]))};
}
export function sourceAllowed(source:Source,has:Access) {
  switch(source){
    case "places": return has("places:detail");
    case "digital": return has("digital:detail");
    case "activity": return has("training:read")||has("physical-activity:read");
    case "nutrition": return has("nutrition:read");
    case "journal": return has("journal:read");
  }
}
export async function readTimeline(user:string,input:TimelineInput,has:Access){
  const timezone=await accountTimezone(user);
  const days=bounds(input.from,input.to,timezone);
  const authorized=sourceNames.filter(s=>sourceAllowed(s,has));
  if(!authorized.length)throw new HttpError(403,"No timeline sources are enabled.");
  const requested=authorized.filter(s=>!input.sources||input.sources.includes(s));
  const today=calendarFor(timezone).dayAt(Date.now());
  const observedDays=days.filter(d=>d.day<=today);
  const readers:Record<Source,()=>Promise<SourceRead>>={
    places:()=>places(user,observedDays),
    digital:()=>digital(user,observedDays,timezone),
    activity:()=>activity(user,observedDays,has),
    nutrition:()=>nutrition(user,observedDays,timezone),
    journal:()=>journal(user,observedDays),
  };
  const results=await Promise.all(requested.map(async source=>{
    try {
      const result=observedDays.length?await readers[source]():{events:[],summaries:{}};
      if(result.events.length>10000)throw new HttpError(422,"Choose fewer days.");
      return {source,status:"ok" as const,...result};
    } catch {
      return {source,status:"error" as const,events:[] as TimelineEvent[],summaries:{} as SourceRead["summaries"]};
    }
  }));
  const events=results.flatMap(r=>r.events);
  const output=days.map(day=>{
    const items=events.flatMap(e=>{const item=eventOnDay(e,day);return item?[{...item,...(["places","digital"].includes(item.source)?{href:dayHref(item.source,day.day)}:{})}]:[];}).sort(eventOrder);
    const summaries=Object.fromEntries(results.map(r=>[r.source,r.summaries[day.day]??null]));
    const coverage=Object.fromEntries(results.map(r=>{
      const summary=r.summaries[day.day];
      const hasData=summary&&Object.entries(summary).some(([key,value])=>key!=="unknownSeconds"&&key!=="partial"&&value!==null);
      return [r.source,r.status==="error"?"unavailable":day.day>today?"future":!hasData?"missing":summary?.partial===1?"partial":"recorded"];
    }));
    return {...day,future:day.day>today,events:items,summaries,coverage};
  });
  return {timezone,from:input.from,to:input.to,generatedAt:new Date().toISOString(),availableSources:authorized,sources:results.map(({source,status})=>({source,status})),days:output};
}
