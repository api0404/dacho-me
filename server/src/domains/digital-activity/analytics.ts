import { postgresConnection } from "../../shared/postgres.js";
import { HttpError } from "../../shared/errors.js";
import { shiftDay,HOUR } from "../activity/model.js";
import { range,type Stream,type Rule } from "./model.js";
import { rules,devices } from "./store.js";
export type Interval={device:string;stream:Stream;start:number;end:number;app:string|null;domain:string|null;afk:string|null};
export type Span={device:string;start:number;end:number;state:"active"|"afk"|"unknown";app:string|null;domain:string|null};
const normalized=(value:string)=>value.toLowerCase().replace(/\.exe$/,"");
export function sweep(rows:Interval[],first:number,last:number):Span[] {
  const groups=new Map<string,Interval[]>();
  for(const row of rows){const a=groups.get(row.device)??[];a.push(row);groups.set(row.device,a);}
  const result:Span[]=[];
  for(const [device,items] of groups){
    const events=new Map<number,{add:Interval[];remove:Interval[]}>();
    const event=(n:number)=>{let e=events.get(n);if(!e){e={add:[],remove:[]};events.set(n,e);}return e;};
    for(const i of items){const start=Math.max(first,i.start),end=Math.min(last,i.end);if(start>=end)continue;event(start).add.push(i);event(end).remove.push(i);}
    const times=[...events.keys()].sort((a,b)=>a-b),active=new Set<Interval>();
    let prior:Span|undefined;
    for(let i=0;i<times.length-1;i++){
      const start=times[i],end=times[i+1],e=events.get(start)!;
      for(const row of e.remove)active.delete(row);for(const row of e.add)active.add(row);
      if(!active.size)continue;
      const windows=[...new Set([...active].filter(r=>r.stream==="window"&&r.app).map(r=>normalized(r.app!)))];
      const afk=[...new Set([...active].filter(r=>r.stream==="afk").map(r=>r.afk))];
      const app=windows.length===1?windows[0]:null;
      const state=afk.length===1&&afk[0]==="afk"?"afk":afk.length===1&&afk[0]==="not-afk"&&app?"active":"unknown";
      const domains=app?[...new Set([...active].filter(r=>r.stream==="browser"&&r.app&&normalized(r.app)===app&&r.domain).map(r=>r.domain!))]:[];
      const domain=state==="active"&&domains.length===1?domains[0]:null;
      if(prior&&prior.end===start&&prior.state===state&&prior.app===app&&prior.domain===domain)prior.end=end;
      else{prior={device,start,end,state,app,domain};result.push(prior);}
    }
  }
  return result.sort((a,b)=>a.start-b.start||a.device.localeCompare(b.device));
}
export function summarize(spans:Span[],first:number,last:number,categoryRules:Rule[]=[]) {
  const apps=new Map<string,number>(),domains=new Map<string,number>(),categories=new Map<string,number>();
  const points=new Map<number,number>();let deviceTime=0,afk=0,unknown=0,switches=0,sessions=0;
  const lastActive=new Map<string,Span>();
  const add=(m:Map<string,number>,key:string,n:number)=>m.set(key,(m.get(key)??0)+n);
  for(const s of spans){const start=Math.max(first,s.start),end=Math.min(last,s.end);if(end<=start)continue;const n=end-start;
    if(s.state==="afk"){afk+=n;continue;}if(s.state==="unknown"){unknown+=n;continue;}
    deviceTime+=n;points.set(start,(points.get(start)??0)+1);points.set(end,(points.get(end)??0)-1);
    add(apps,s.app??"Unknown",n);if(s.domain)add(domains,s.domain,n);
    const match=categoryRules.find(rule=>rule.kind==="app"?s.app===normalized(rule.pattern):
      rule.kind==="domain"?s.domain===rule.pattern:!!s.domain&&(s.domain===rule.pattern||s.domain.endsWith("."+rule.pattern)));
    add(categories,match?.category??(/^(code|devenv|idea64|pycharm64|webstorm64)$/.test(s.app??"")?"Development":/^(chrome|msedge|firefox|brave|opera)$/.test(s.app??"")?"Browser":"Uncategorized"),n);
    const previous=lastActive.get(s.device);
    if(!previous||previous.end!==start)sessions++;
    else if(previous.app!==s.app||previous.domain!==s.domain)switches++;
    lastActive.set(s.device,{...s,start,end});
  }
  let unique=0,count=0,prior=first;
  for(const [at,delta] of [...points.entries()].sort(([a],[b])=>a-b)){if(count>0)unique+=at-prior;count+=delta;prior=at;}
  const ranking=(m:Map<string,number>)=>[...m].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).map(([name,milliseconds])=>({name,milliseconds}));
  return {unique,deviceTime,afk,unknown,sessions,switches,apps:ranking(apps),domains:ranking(domains),categories:ranking(categories)};
}
export async function overview(user:string,input:unknown,zone:string) {
  const r=range(input,zone),last=Math.min(r.last,Date.now());
  const {rows}=await postgresConnection().query<{device:string;stream:Stream;start:Date;end:Date;app:string|null;domain:string|null;afk:string|null}>(`SELECT device_id AS device,stream,start_at AS start,end_at AS end,app,domain,afk FROM digital_activity.intervals
    WHERE user_id=$1 AND hour_start>=$2 AND hour_start<$3 AND ($4::uuid IS NULL OR device_id=$4) ORDER BY start_at LIMIT 150001`,[user,new Date(Math.floor(r.first/HOUR)*HOUR),new Date(r.last),r.device??null]);
  if(rows.length>150000)throw new HttpError(409,"Choose a smaller range.");
  const spans=sweep(rows.map(s=>({...s,start:s.start.getTime(),end:s.end.getTime()})),r.first,last);
  const categoryRules=await rules(user);
  const owned=(await devices(user)) as {id:string;label:string;revokedAt:string|null;createdAt:Date|string}[];
  const deviceStats=owned.filter(d=>!r.device||d.id===r.device).map(d=>{
    const observed=spans.filter(s=>s.device===d.id),start=r.first,end=last;
    const summary=summarize(observed,start,end,categoryRules),covered=summary.deviceTime+summary.afk+summary.unknown;
    return {id:d.id,label:d.label,active:summary.unique,afk:summary.afk,ambiguous:summary.unknown,unobserved:Math.max(0,end-start-covered),coverage:Math.max(0,Math.min(1,covered/Math.max(1,end-start)))};
  });
  const daily=[];
  for(let day=r.from;day<=r.to;day=shiftDay(day,1)){
    const start=r.calendar.startOfDay(day),calendarEnd=r.calendar.startOfDay(shiftDay(day,1)),end=Math.min(last,calendarEnd);
    const s=summarize(spans,start,end,categoryRules);
    daily.push({day,start,end,calendarEnd,unique:s.unique,deviceTime:s.deviceTime,afk:s.afk,unknown:s.unknown,sessions:s.sessions,switches:s.switches});
  }
  return {from:r.from,to:r.to,timezone:zone,start:r.first,end:last,calendarEnd:r.last,...summarize(spans,r.first,last,categoryRules),daily,deviceStats,
    lanes:r.from===r.to?spans.slice(0,10000):[],lanesTruncated:r.from===r.to&&spans.length>10000,hasObservations:rows.length>0};
}
