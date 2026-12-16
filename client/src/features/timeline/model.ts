export type Source = "places"|"digital"|"activity"|"nutrition"|"journal";
export const labels:Record<Source,string>={places:"Places",digital:"Digital Activity",activity:"Activity",nutrition:"Nutrition",journal:"Journal"};
export type EventTime={kind:"interval";start:string;end:string}|{kind:"instant";at:string;boundary?:"start"|"end";basis?:"created"}|{kind:"date";day:string};
export type TimelineEvent={id:string;source:Source;kind:string;title:string;time:EventTime;evidence:string;href:string;metrics:Record<string,number|null>;detail?:string;color?:string;evidenceSegments?:{start:string;end:string;evidence:string}[]};
export type Day={day:string;start:number;end:number;future:boolean;observedUntil?:number;eventCount?:number;coverage?:Partial<Record<Source,string>>;events:TimelineEvent[];summaries:Partial<Record<Source,Record<string,number|null>|null>>};
export type Report={timezone:string;availableSources:Source[];sources:{source:Source;status:"ok"|"error"}[];days:Day[]};
export function shift(day:string,n:number){const d=new Date(day+"T12:00:00Z");d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);}
export function weekStart(day:string){const d=new Date(day+"T12:00:00Z");return shift(day,-((d.getUTCDay()+6)%7));}
export function position(event:TimelineEvent,day:Day){
  const t=event.time;
  if(t.kind==="date")return null;
  const start=Date.parse(t.kind==="instant"?t.at:t.start),end=t.kind==="instant"?start:Date.parse(t.end),span=day.end-day.start;
  const left=Math.max(0,Math.min(100,(start-day.start)/span*100));
  return {left,width:Math.max(0,Math.min(100-left,(end-Math.max(start,day.start))/span*100))};
}
export function tracks(items:TimelineEvent[],day:Day){
  const rows:{event:TimelineEvent;left:number;width:number}[][]=[];
  for(const event of [...items].sort((a,b)=>(position(a,day)?.left??100)-(position(b,day)?.left??100))){
    const p=position(event,day);if(!p)continue;
    let row=rows.find(r=>{const last=r.at(-1);return !last||last.left+last.width<=p.left;});
    if(!row){row=[];rows.push(row);}
    row.push({event,...p});
  }
  return rows;
}
export function duration(seconds:number|null|undefined){if(seconds==null)return "—";const m=Math.round(seconds/60);return Math.floor(m/60)+"h "+String(m%60).padStart(2,"0")+"m";}
