import { modulesFor } from "../identity/modules.js";
import { notionFor } from "../integrations/notion/connection.js";
import { today } from "../../shared/notion-data.js";
import { serialize } from "../../shared/serialize.js";
import { trainingAnalytics } from "../training/service.js";
import { measurement } from "../weight/measurement.js";
import { saveTarget, settingsFor as weightSettings } from "../weight/settings.js";
import { createdDay, evaluateGoal, historyFor, type Goal, type Session, type Weight } from "./model.js";
import { goalFrom, milestoneFrom, rich, sourcesFor } from "./store.js";

const syncErrors = new Map<string,string>();
export const supported = (user:string,type:unknown) => type==='body_weight'?modulesFor(user).weight:['weight_reps','sets_reps'].includes(String(type))&&modulesFor(user).boostcamp;
export async function performance(user:string) {
 const notion=notionFor(user), grants=modulesFor(user),source=weightSettings(user).source;
 const [training,weight]=await Promise.allSettled([
  grants.boostcamp?trainingAnalytics(user):Promise.resolve(null),
  notion&&grants.weight&&source?notion.query(source).then(pages=>pages.map(measurement).filter(m=>m!==null)):Promise.resolve([]),
 ]);
 const analytics=training.status==='fulfilled'?training.value:null;
 return {sessions:analytics?.logError?[]:analytics?.sessions??[] as Session[],weights:weight.status==='fulfilled'?weight.value:[] as Weight[],
  errors:[...(training.status==='rejected'?['Training data could not be refreshed.']:analytics?.logError?[analytics.logError]:[]),...(weight.status==='rejected'?['Weight data could not be refreshed.']:[])],
  exercises:analytics?.logError?[]:[...new Map(analytics?.sessions.flatMap(session=>session.exercises.map(e=>({series:e.series,name:e.name,aliases:e.aliases,mode:e.mode,perSide:e.perSide}))).map(e=>[e.series,e])??[]) .values()]};
}
export function baselineFor(goal:Pick<Goal,'type'|'exercise'|'target'|'targetMax'|'reps'|'sets'>,data:Awaited<ReturnType<typeof performance>>,createdAt:string) {
 const history=historyFor(goal,data.weights,data.sessions,today());
 const previous=history.filter(p=>p.day<=createdDay(createdAt)).at(-1);
 const age=previous?(Date.parse(createdDay(createdAt))-Date.parse(previous.day))/86400000:Infinity;
 const point=age<=(goal.type==='body_weight'?7:21)?previous:history.find(p=>p.day>=createdDay(createdAt));
 return point?{value:point.value,day:point.day,label:point.label}:null;
}
export async function goalOverview(user:string) {
 const sources=sourcesFor(user),notion=notionFor(user);
 const types=['body_weight','weight_reps','sets_reps'].filter(type=>supported(user,type));
 if(!sources||!notion||!types.length)return {connected:!!notion,sources,types,goals:[],milestones:[],exercises:[],errors:[]};
 const [pages,miles,data]=await Promise.all([notion.query(sources.goals),notion.query(sources.milestones),performance(user)]);
 const milestones=miles.map(milestoneFrom);
 const goals:ReturnType<typeof evaluateGoal>[]=[];
 for(const row of pages) {
  const goal=goalFrom(row);
  if(!supported(user,goal.type))continue;
  if(!goal.baseline) {
   const baseline=baselineFor(goal,data,goal.createdAt);
   if(baseline) goal.baseline=baseline;
  }
  const result=evaluateGoal(goal,milestones.find(m=>m.id===goal.milestone),data.weights,data.sessions,today());
  goals.push(result);
 }
 return {connected:true,sources,types,goals,milestones:milestones.map(m=>({...m,remainingDays:Math.ceil((Date.parse(m.deadline)-Date.parse(today()))/86400000),total:goals.filter(g=>g.milestone===m.id).length,achieved:goals.filter(g=>g.milestone===m.id&&g.achievedAt).length})),exercises:data.exercises,errors:[...data.errors,...(syncErrors.has(user)?[syncErrors.get(user)!]:[])]};
}

/** Explicit write phase. Called by the synchronization worker, never by GET. */
export async function reconcileGoals(user: string) {
  return serialize('goals:' + user, async () => {
    try {
      const notion = notionFor(user), sources = sourcesFor(user);
      if (!notion || !sources) { syncErrors.delete(user); return; }
      const overview = await goalOverview(user);
      // Do not commit partial calculations while an upstream data source is unavailable.
      const upstreamErrors = overview.errors.filter(error => error !== syncErrors.get(user));
      if (upstreamErrors.length) throw new Error(upstreamErrors.join(' '));
      const rows = await notion.query(sources.goals);
      for (const result of overview.goals) {
        const row = rows.find(row => row.id === result.id);
        if (!row) continue;
        const saved = goalFrom(row);
        const properties: Record<string, unknown> = {};
        if (!saved.baseline && result.baseline) properties.Baseline = rich(JSON.stringify(result.baseline));
        if (!saved.achievedAt && result.achievedAt) properties.Achieved = {date:{start:result.achievedAt}};
        if (Object.keys(properties).length) await notion.patch(result.id, {properties});
      }
      const target = overview.goals.filter(goal => goal.type === 'body_weight' && goal.status !== 'invalid')
        .sort((a,b) => Number(!!a.achievedAt)-Number(!!b.achievedAt) || a.deadline.localeCompare(b.deadline))[0];
      if (target && weightSettings(user).target !== target.target) saveTarget(user,target.target);
      syncErrors.delete(user);
    } catch (error) {
      syncErrors.set(user, 'Goal progress could not be saved to Notion. Synchronization will retry.');
      throw error;
    }
  });
}
