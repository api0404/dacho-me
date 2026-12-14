import { isCompleted, macroLabels, type Day, type Food, type Goals, type Summary } from "../nutrition/types";
import { dailyValues, dayNumber, fitWeightTrend, type Measurement } from "../weight/model";
import type { BodyRow } from "../weight/bodyModel";
import { sessionDay, sessionLabel, range, type Analytics } from "../training/model";
import { completeDay, type ActivityDay } from "../activity/model";
import { duration, coveragePercent, type Analysis, type Zone } from "../places/model";
import { journalHref, type Entry } from "../journal/model";
import { daysLabel, type Overview } from "../goals/model";
import type { DiscoveryResult, QueryResult, Saved } from "../analytics/model";
import { dateAt, trainingOverview } from "./model";
import type { HomeCard } from "./layout";
import { widgetDefinition } from "./widgetRegistry";
export type Ranked = { name: string; milliseconds: number };
export type DigitalReport = {
  unique: number; hasObservations: boolean; apps: Ranked[]; categories: Ranked[];
  daily?: {day:string;unique:number;afk:number;deviceTime:number}[];
  lanes: { start: number; end: number; state: string; app: string | null; domain: string | null }[];
};
export type HomeExtraData = {
  body?: { fields: string[]; rows: BodyRow[] };
  foods?: Food[];
  places?: { report: Analysis; zones: Zone[] };
  digital?: DigitalReport;
  journal?: Entry[];
  milestones?: Overview;
  insight?: DiscoveryResult;
  savedMetrics?: Record<string, QueryResult | null>;
  sync?: {devices:{revokedAt:string|null;lastSuccessAt:string|null}[]};
  placesCoverage?: string[];
  digitalCoverage?: string[];
  journalCoverage?: string[];
};
export type WidgetSources = HomeExtraData & {
  day: string;
  today: string;
  nutrition?: Day;
  targets?: Goals;
  nutritionHistory?: Summary[];
  measurements?: Measurement[];
  training?: Analytics;
  activity?: ActivityDay[];
  saved: Saved[];
};
export type WidgetRow = { label: string; value: string; fraction?: number };
export type WidgetView = {
  value?: string; unit?: string; detail?: string;
  rows?: WidgetRow[]; chart?: (number | null)[]; note?: string;
  coverage?: {label:string;days:boolean[]}[];
  href?: string; action?: string;
};
const num = (v: number | null | undefined, digits = 0) => v == null || !Number.isFinite(v) ? "—" : new Intl.NumberFormat(undefined, { maximumFractionDigits: digits }).format(v);
const signed = (v: number, digits = 1) => (v > 0 ? "+" : "") + num(v, digits);
const ratio = (a: number, b: number) => b > 0 ? Math.max(0, Math.min(1, a / b)) : 0;
const sorted = <T extends {day: string}>(items: T[]) => [...items].sort((a,b) => a.day.localeCompare(b.day));
const limited = <T>(items: T[]) => items.slice(0, 3);
const timeRows = (items: Ranked[]) => {
  const total = items.reduce((sum,item) => sum + item.milliseconds, 0);
  return limited([...items].sort((a,b) => b.milliseconds-a.milliseconds)).map(item => ({label:item.name,value:duration(item.milliseconds),fraction:ratio(item.milliseconds,total)}));
};
export function widgetOptions(card: HomeCard, s: WidgetSources): {value:string;label:string}[] {
  switch (card.type) {
    case "strength": return [...new Map(s.training?.sessions.flatMap(session => session.exercises.map(e => [e.series,{value:e.series,label:e.name}] as const)) ?? []).values()].sort((a,b)=>a.label.localeCompare(b.label));
    case "measurements": return (s.body?.fields ?? []).map(field=>({value:field,label:field}));
    case "saved-metric": return s.saved.filter(item=>item.draft.mode==="query"&&!item.draft.second&&!item.draft.groupBy).map(item=>({value:item.id,label:item.name}));
    default: return [];
  }
}
export function widgetView(card: HomeCard, s: WidgetSources): WidgetView {
  const day = s.day;
  const href = widgetDefinition(card.type)?.href;
  const nutritionHref = "/nutrition?date=" + day + "#today";
  const addFoodHref = "/nutrition?date=" + day + "&action=quick-add#today";
  const entries = s.nutrition?.entries ?? [];
  const workout = s.training && card.type==="next-workout" ? trainingOverview(s.training, day) : undefined;
  const sessions = (["strength","adherence","coverage"].includes(card.type) ? s.training?.sessions ?? [] : []).filter(session=>!!sessionDay(session)&&sessionDay(session)!<=day).sort((a,b)=>(sessionDay(a)??"").localeCompare(sessionDay(b)??"") || (a.completedAt??"").localeCompare(b.completedAt??""));
  switch (card.type) {
    case "remaining": {
      if (!s.nutrition || !s.targets) return {note:"No intake summary available.",href:nutritionHref};
      const { totals } = s.nutrition;
      const gap = totals.kcal == null ? null : s.targets.kcal - totals.kcal;
      return {value:num(gap==null?null:Math.abs(gap)),unit:"kcal",detail:gap==null?"Intake unknown":gap<0?"Over target":"Remaining",
        rows:Object.entries(macroLabels).map(([key,label])=>{const k=key as keyof Goals;const used=totals[k];const target=s.targets![k];return {label,value:used==null?"—":num(Math.abs(target-used))+" g "+(used>target?"over":"left"),fraction:used==null?undefined:ratio(used,target)};}),note:s.nutrition.partial?"Based on partial records":undefined,href:addFoodHref,action:"Add food"};
    }
    case "meals": return {value:s.nutrition?num(entries.length):"—",detail:"Logged entries",rows:limited([...entries].reverse()).map(e=>({label:e.name,value:e.macros.kcal==null?"—":num(e.macros.kcal)+" kcal"})),note:entries.length?undefined:"No entries for this day.",href:nutritionHref,action:"View food log"};
    case "consistency": {
      const days=(s.nutritionHistory??[]).filter(d=>d.day>=dateAt(day,-6)&&d.day<=day&&d.count>0);
      const completed=days.filter(isCompleted);
      const target=s.targets?.kcal;
      const within=target!=null&&target>0?completed.filter(d=>d.totals.kcal!=null&&Math.abs(d.totals.kcal-target)<=target*.1).length:null;
      return {value:s.nutritionHistory?num(completed.length)+"/7":"—",detail:"Complete or probably complete days",rows:[{label:"Days with entries",value:num(days.length)+"/7",fraction:days.length/7},...(within==null?[]:[{label:"Within 10% of target",value:num(within)+"/7",fraction:within/7}])],note:"Last 7 days · comparison uses today's calorie target",href};
    }
    case "quick-food": return {detail:"Favorite foods",rows:limited((s.foods??[]).filter(f=>f.favorite)).map(f=>({label:f.name,value:f.typical?num(f.typical)+" "+(f.unit??"g"):""})),note:s.foods?.some(f=>f.favorite)?undefined:"Mark foods as favorites in Nutrition.",href:addFoodHref,action:"Open quick add"};
    case "weight-velocity": {
      const points=dailyValues(s.measurements??[]).filter(p=>p.x<=dayNumber(day));
      const trend=fitWeightTrend(points,dayNumber(day));
      return {value:trend?signed(trend.weeklyRate,2):"—",unit:"kg/wk",detail:"Robust recent trend",chart:points.filter(p=>p.x>=dayNumber(day)-34).map(p=>p.kg),note:trend?"Based on recorded daily medians":"No reliable nonzero trend",href};
    }
    case "measurements": {
      const field=card.selection;
      const rows=sorted(s.body?.rows??[]).filter(r=>r.day<=day).flatMap(r=>r.values.filter(v=>v.field===field).map(v=>({day:r.day,value:v.value})));
      const latest=rows.at(-1),first=rows[0];
      return {value:num(latest?.value,1),unit:field?.match(/\(([^)]+)\)$/)?.[1],detail:field?.replace(/\s*\([^)]+\)$/,"")??"Choose a measurement in widget settings.",chart:rows.slice(-14).map(r=>r.value),note:latest&&first?latest.day+(rows.length>1?" · "+signed(latest.value-first.value,1)+" since "+first.day:""):undefined,href};
    }
    case "next-workout": {
      const program=s.training?.program;
      const planned=workout?.planned[0];
      const next=planned&&!workout?.logged.length?planned:program?.days.find(p=>p.name===workout?.next?.name);
      const indexed=program?.source==="boostcamp"&&program.nextDay!=null&&program.nextDay>0?program.days[program.nextDay-1]:undefined;
      const target=next??(day===s.today?indexed:undefined);
      return {value:target?.name??"—",detail:target?(target===planned?"Scheduled today":target===next?workout?.next?.day:"Program next day"):"No dated upcoming workout",rows:limited(target?.slots??[]).map(slot=>({label:slot.alias||slot.name,value:[slot.sets!=null?slot.sets+" ×":null,range(slot.reps)].filter(Boolean).join(" ")})),note:target?.sets!=null?target.sets+" planned sets":undefined,href};
    }
    case "strength": {
      const series=card.selection;
      const data=sessions.flatMap(session=>session.exercises.filter(e=>e.series===series&&e.performance?.metric&&e.performance.bestSet).map(e=>({day:sessionDay(session),exercise:e,metric:e.performance!.metric!,value:e.performance!.metric==="estimate"?e.performance!.estimate:e.performance!.bestSet!.reps}))).filter(e=>e.value!=null);
      const latest=data.at(-1);
      const comparable=data.filter(e=>e.metric===latest?.metric);
      const best=latest?.exercise.performance?.bestSet;
      return {value:num(latest?.value,1),unit:latest?.metric==="estimate"?"kg e1RM":latest?.metric==="reps"?"reps":undefined,detail:latest?.exercise.name??"Choose an exercise in widget settings.",chart:comparable.slice(-14).map(e=>e.value),note:latest&&best?[(best.load!=null?num(best.load,1)+" kg × ":"")+num(best.reps)+" reps",latest.day].filter(Boolean).join(" · "):undefined,href};
    }
    case "adherence": {
      const latest=sessions.filter(session=>!!session.adherence).at(-1);
      const a=latest?.adherence;
      return {value:a&&a.prescribed>0?num(100*a.matched/a.prescribed)+"%":"—",detail:latest?sessionLabel(latest)+" · "+sessionDay(latest):"No comparable workout",rows:a?[{label:"Matched",value:a.matched+"/"+a.prescribed,fraction:ratio(a.matched,a.prescribed)},{label:"Incomplete / skipped",value:a.incomplete.length+" / "+a.skipped.length},{label:"Added / substituted",value:a.additional.length+" / "+a.substitutions.length}]:undefined,note:latest?.association?.provenance==="baseline"?"Historical plan association is approximate.":undefined,href:latest?"/training?session="+encodeURIComponent(latest.id)+"#sessions":href};
    }
    case "current-place": {
      if(day!==s.today) return {note:"Current place is available for today only.",href};
      const report=s.places?.report,visit=report?.current;
      const zone=s.places?.zones.find(z=>z.id===visit?.zoneId);
      return {value:zone?.name??"—",detail:visit?"Latest inferred or confirmed visit":"No current zone confirmed",rows:visit?[{label:"Recorded duration",value:duration(Math.max(0,visit.end-visit.start))},{label:"Evidence",value:visit.method==="confirmed"?"Confirmed":"Inferred"}]:undefined,note:report?coveragePercent(report.totals,report.reconstructedDuration??0)+"% observed coverage":undefined,href};
    }
    case "mobility": {
      const m=s.places?.report.mobility;
      return {value:num(m?.observedMeters==null?null:m.observedMeters/1000,1),unit:"km",detail:"Observed distance",rows:m?[{label:"Travel time",value:duration(m.travelDuration)},{label:"Trips",value:num(m.tripCount)},{label:"Commute",value:duration(m.commuteDuration)}]:undefined,note:"Travel intervals may include reconstruction.",href};
    }
    case "place-time": {
      const r=s.places?.report;
      const total=r?.byZone.reduce((sum,z)=>sum+z.duration,0)??0;
      return {value:r&&(r.sampleCount>0||r.totals.known>0||r.totals.movement>0)?duration(r.totals.known):"—",detail:"Time in known zones",rows:limited([...(r?.byZone??[])].sort((a,b)=>b.duration-a.duration)).map(z=>({label:z.name,value:duration(z.duration),fraction:ratio(z.duration,total)})),note:r?coveragePercent(r.totals,r.reconstructedDuration??0)+"% observed coverage":undefined,href};
    }
    case "screen-time": case "activity-breakdown": case "top-apps": {
      const r=s.digital;
      const rows=card.type==="top-apps"?r?.apps:r?.categories;
      return {value:r?.hasObservations?duration(r.unique):"—",detail:"Unique active desktop time",rows:card.type==="screen-time"?undefined:timeRows(rows??[]),note:r?.hasObservations?(card.type==="screen-time"?"Excludes AFK and overlapping device time":"Rankings may include concurrent devices"):"No observed activity for this day.",href};
    }
    case "current-session": {
      const last=[...(s.digital?.lanes??[])].filter(l=>l.state==="active").sort((a,b)=>b.end-a.end)[0];
      return {value:last?.domain??last?.app??"—",detail:"Last observed active interval",rows:last?[{label:"Duration",value:duration(last.end-last.start)},{label:"Last observed",value:new Date(last.end).toLocaleTimeString(undefined,{hour:"2-digit",minute:"2-digit"})}]:undefined,note:"Not a live presence indicator.",href};
    }
    case "journal-quick": return {detail:"Capture a thought or daily reflection.",href:journalHref("calendar_day",day,day),action:"Write entry"};
    case "journal-history": return {value:s.journal?num(s.journal.length)+(s.journal.length===10?"+":""):"—",detail:"Recent entries",rows:limited(s.journal??[]).map(e=>({label:e.title||"Untitled entry",value:e.effectiveDay})),note:s.journal?.length?undefined:"No recent entries.",href,action:"Open journal"};
    case "insight": {
      const item=s.insight?.insights[0];
      return {value:item?.spearman!=null?num(item.spearman,2):"—",detail:item?.label??"No ranked insight available",rows:item?[{label:"Paired observations",value:num(item.pairedSamples)},{label:"Coverage",value:num(item.coverage*100)+"%",fraction:item.coverage}]:undefined,note:"Exploratory association, not causation.",href};
    }
    case "saved-metric": {
      const saved=s.saved.find(q=>q.id===card.selection);
      const result=card.selection?s.savedMetrics?.[card.selection]:undefined;
      const points=result?.items.map(r=>r.points[0]?.value??null)??[];
      const latest=result?.items.filter(r=>r.points[0]?.value!=null).at(-1);
      return {value:num(latest?.points[0]?.value,2),unit:result?.metrics[0]?.unit,detail:saved?.name??"Choose a saved time series in widget settings.",chart:points,note:latest?latest.day+" · "+result?.grain+" · saved date range":result===null?"Saved query could not run.":saved?"No observed value on the latest page.":undefined,href};
    }
    case "coverage": {
      const start=dateAt(day,-6), inside=(d:string|null)=>!!d&&d>=start&&d<=day;
      const coverage: NonNullable<WidgetView["coverage"]> = [];
      const dates=Array.from({length:7},(_,i)=>dateAt(start,i));
      const add=(label:string,days:string[])=>{const seen=new Set(days);coverage.push({label,days:dates.map(d=>seen.has(d))});};
      if(s.nutritionHistory)add("Nutrition",s.nutritionHistory.filter(d=>inside(d.day)&&isCompleted(d)).map(d=>d.day));
      if(s.measurements)add("Weight",s.measurements.filter(d=>inside(d.day)).map(d=>d.day));
      if(s.activity)add("Movement",s.activity.filter(d=>inside(d.day)&&completeDay(d)).map(d=>d.day));
      if(s.training)add("Training",sessions.filter(d=>inside(sessionDay(d))).map(d=>sessionDay(d)!));
      if(s.placesCoverage)add("Places",s.placesCoverage);
      if(s.digitalCoverage)add("Digital",s.digitalCoverage);
      if(s.journalCoverage)add("Journal",s.journalCoverage);
      return {detail:"Recorded days · last 7 days",coverage,note:"Blank cells mean no qualifying record, not necessarily missing data. Journal is limited to 30 entries.",href};
    }
    case "milestones": {
      const items=(s.milestones?.milestones??[]).filter(m=>m.total>m.achieved).sort((a,b)=>a.deadline.localeCompare(b.deadline));
      const first=items[0];
      return {value:first?.name??"—",detail:first?daysLabel(first.remainingDays):"No open milestone",rows:limited(items).map(m=>({label:m.name,value:m.achieved+"/"+m.total,fraction:ratio(m.achieved,m.total)})),href};
    }
    default:return {href};
  }
}
