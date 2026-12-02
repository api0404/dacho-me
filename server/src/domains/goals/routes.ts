import type { FastifyInstance } from 'fastify';
import { HttpError } from '../../shared/errors.js';
import { requireBrowser } from '../identity/authorization.js';
import { modulesFor } from '../identity/modules.js';
import { notionFor } from '../integrations/notion/connection.js';
import { text, uuid, type Notion } from '../integrations/notion/client.js';
import { provisionGoalSources, notionPageId } from '../integrations/notion-setup.js';
import { amount, createOnce, object, scopedPage, serialize, str, today, validDay } from '../nutrition/data.js';
import { trainingAnalytics } from '../training/routes.js';
import { measurement } from '../weight/routes.js';
import { saveTarget as saveWeightTarget, settingsFor as weightSettings } from '../weight/settings.js';
import { createdDay, evaluateGoal, historyFor, type Goal, type Session, type Weight } from './model.js';
import { goalFrom, goalProperties, milestoneFrom, readText, rich, saveSources, sourcesFor, validateSources } from './store.js';
import { matchLegacy, readLegacy } from './legacy.js';
const supported = (user:string,type:unknown) => type==='body_weight'?modulesFor(user).weight:['weight_reps','sets_reps'].includes(String(type))&&modulesFor(user).boostcamp;
const configured=(user:string)=>{
 const notion=notionFor(user),sources=sourcesFor(user);
 if(!notion||!sources)throw new HttpError(409,'Connect Goals to Notion first.');
 return {notion,...sources};
};
async function performance(user:string) {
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
function baselineFor(goal:Pick<Goal,'type'|'exercise'|'target'|'targetMax'|'reps'|'sets'>,data:Awaited<ReturnType<typeof performance>>,createdAt:string) {
 const history=historyFor(goal,data.weights,data.sessions,today());
 const previous=history.filter(p=>p.day<=createdDay(createdAt)).at(-1);
 const age=previous?(Date.parse(createdDay(createdAt))-Date.parse(previous.day))/86400000:Infinity;
 const point=age<=(goal.type==='body_weight'?7:21)?previous:history.find(p=>p.day>=createdDay(createdAt));
 return point?{value:point.value,day:point.day,label:point.label}:null;
}
async function list(user:string) {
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
   if(baseline) {await notion.patch(goal.id,{properties:{Baseline:rich(JSON.stringify(baseline))}});goal.baseline=baseline;}
  }
  const result=evaluateGoal(goal,milestones.find(m=>m.id===goal.milestone),data.weights,data.sessions,today());
  if(result.achievedAt&&!goal.achievedAt)await notion.patch(goal.id,{properties:{Achieved:{date:{start:result.achievedAt}}}});
  goals.push(result);
 }
 const bodyTarget=[...goals].filter(goal=>goal.type==='body_weight'&&goal.status!=='invalid').sort((a,b)=>Number(!!a.achievedAt)-Number(!!b.achievedAt)||a.deadline.localeCompare(b.deadline))[0];
 if(bodyTarget&&weightSettings(user).target!==bodyTarget.target)saveWeightTarget(user,bodyTarget.target);
 return {connected:true,sources,types,goals,milestones:milestones.map(m=>({...m,remainingDays:Math.ceil((Date.parse(m.deadline)-Date.parse(today()))/86400000),total:goals.filter(g=>g.milestone===m.id).length,achieved:goals.filter(g=>g.milestone===m.id&&g.achievedAt).length})),exercises:data.exercises,errors:data.errors};
}
function permission(user:string,type:unknown) {if(!supported(user,type))throw new HttpError(403,'This goal type is not enabled for your account.');}
async function ensureMilestone(notion:Notion,source:string,id:string|null) {if(id)await scopedPage(notion,source,id);}

export async function registerGoalRoutes(app:FastifyInstance) {
 app.addHook('onRequest',async request=>{await requireBrowser(request); const grants=modulesFor(request.principal!.id); if(!['GET','HEAD'].includes(request.method)&&!grants.weight&&!grants.boostcamp)throw new HttpError(403,'Tracking access is required.');});
 app.get('/goals/overview',async request=>serialize('goals:'+request.principal!.id,()=>list(request.principal!.id)));
 app.get('/goals/settings',async request=>({connected:!!notionFor(request.principal!.id),sources:sourcesFor(request.principal!.id)}));
 app.put('/goals/settings',async request=>serialize('goals:'+request.principal!.id,async()=>{
  const user=request.principal!.id,input=object(request.body);if(!modulesFor(user).weight&&!modulesFor(user).boostcamp)throw new HttpError(403,'Tracking access is required.');
  const notion=notionFor(user);if(!notion)throw new HttpError(409,'Connect Notion in Settings first.');
  const goals=uuid(input.goals),milestones=uuid(input.milestones);await validateSources(notion,goals,milestones);saveSources(user,goals,milestones);return {sources:sourcesFor(user)};
 }));
 app.post('/goals/setup',async request=>serialize('goals:'+request.principal!.id,async()=>{
  const user=request.principal!.id;if(!modulesFor(user).weight&&!modulesFor(user).boostcamp)throw new HttpError(403,'Tracking access is required.');
  if(sourcesFor(user))return {sources:sourcesFor(user)};
  const notion=notionFor(user);if(!notion)throw new HttpError(409,'Connect Notion in Settings first.');
  const parent=notionPageId(object(request.body).page);const page=await notion.page(parent);if(page.in_trash||page.is_archived)throw new HttpError(422,'Choose an active Notion page.');
  return {sources:await provisionGoalSources(user,notion,parent)};
 }));
 app.post('/goals/import',async request=>serialize('goals:'+request.principal!.id,async()=>{
  const user=request.principal!.id,{notion,goals,milestones}=configured(user),input=object(request.body),id=notionPageId(input.page);
  const legacy=await readLegacy(notion,id),data=await performance(user);
  const mile=await createOnce('goal-import:'+user+':'+id,async()=>(await notion.query(milestones,{property:'Origin',rich_text:{equals:id}}))[0],()=>notion.create(milestones,{Name:{title:text(legacy.name)},Deadline:{date:{start:legacy.deadline}},Origin:rich(id),'Request ID':rich(id)}));
  let imported=0;
  for(const item of legacy.goals.filter(goal=>supported(user,goal.type))) {
   const prior=(await notion.query(goals,{property:'Origin',rich_text:{equals:item.origin}}))[0];if(prior)continue;
   const draft={...item,exercise:item.type==='body_weight'?'':matchLegacy(item.name,data.exercises),milestone:mile.id,deadline:'',createdAt:legacy.createdAt,achievedAt:null,baseline:null} as Omit<Goal,'id'>;
   draft.baseline=baselineFor(draft,data,draft.createdAt);
   await createOnce('goal-import:'+user+':'+item.origin,async()=>(await notion.query(goals,{property:'Origin',rich_text:{equals:item.origin}}))[0],()=>notion.create(goals,goalProperties(draft,item.origin)));imported++;
  }
  return {imported};
 }));
 app.post('/goals/milestones',async request=>serialize('goals:'+request.principal!.id,async()=>{
  const user=request.principal!.id,{notion,milestones}=configured(user),input=object(request.body),booking=uuid(input.booking);
  if(!modulesFor(user).weight&&!modulesFor(user).boostcamp)throw new HttpError(403,'Tracking access is required.');
  const name=str(input.name,100,true),deadline=validDay(input.deadline);
  return createOnce('milestone:'+user+':'+booking,async()=>(await notion.query(milestones,{property:'Request ID',rich_text:{equals:booking}}))[0],()=>notion.create(milestones,{Name:{title:text(name)},Deadline:{date:{start:deadline}},'Request ID':rich(booking)}));
 }));
 app.put<{Params:{id:string}}>('/goals/milestones/:id',async request=>serialize('goals:'+request.principal!.id,async()=>{
  const {notion,milestones}=configured(request.principal!.id),input=object(request.body),id=uuid(request.params.id);await scopedPage(notion,milestones,id);
  return notion.patch(id,{properties:{Name:{title:text(str(input.name,100,true))},Deadline:{date:{start:validDay(input.deadline)}}}});
 }));
 app.delete<{Params:{id:string}}>('/goals/milestones/:id',async request=>serialize('goals:'+request.principal!.id,async()=>{
  const {notion,milestones,goals}=configured(request.principal!.id),id=uuid(request.params.id);await scopedPage(notion,milestones,id);
  if((await notion.query(goals,{property:'Milestone',relation:{contains:id}})).length)throw new HttpError(409,'Move or delete this milestone’s goals first.');
  return notion.patch(id,{in_trash:true});
 }));
 async function save(user:string,body:unknown,id?:string) {
  const {notion,goals,milestones}=configured(user),input=object(body),old=id?goalFrom(await scopedPage(notion,goals,id)):null;
  if(old)permission(user,old.type);permission(user,input.type);
  const type=input.type as Goal['type'],milestone=input.milestone?uuid(input.milestone):null;
  await ensureMilestone(notion,milestones,milestone);
  const exercise=type==='body_weight'?'':str(input.exercise,1000,true),data=await performance(user);
  if(type!=='body_weight'&&!data.exercises.some(e=>e.series===exercise))throw new HttpError(422,'Choose an exercise with compatible recorded sessions.');
  if(type==='weight_reps'&&!data.exercises.some(e=>e.series===exercise&&['barbell','dumbbell','equipment','weighted'].includes(e.mode)))throw new HttpError(422,'Choose a consistently weighted exercise.');
  const changed=old&&(type!==old.type||(exercise!==old.exercise&&!!old.exercise));
  const goal:Omit<Goal,'id'>={name:str(input.name,100,true),type,exercise,target:amount(input.target,1000,type==='body_weight'?1:type==='sets_reps'?0:0.1),targetMax:type==='body_weight'&&input.targetMax!=null?amount(input.targetMax,1000,Number(input.target)):null,reps:type==='body_weight'?0:amount(input.reps,type==='weight_reps'?30:100,1),sets:type==='sets_reps'?amount(input.sets,20,1):1,milestone,deadline:milestone?'':validDay(input.deadline),createdAt:changed||!old?new Date().toISOString():old.createdAt,baseline:changed?null:old?.baseline??null,achievedAt:changed?null:old?.achievedAt??null,origin:old?.origin??''};
  if(!Number.isInteger(goal.reps)||!Number.isInteger(goal.sets))throw new HttpError(400,'Sets and repetitions must be whole numbers.');
  const targetChanged=old&&(old.target!==goal.target||old.targetMax!==goal.targetMax||old.reps!==goal.reps||old.sets!==goal.sets);
  if(targetChanged)goal.achievedAt=null;
  goal.baseline??=baselineFor(goal,data,goal.createdAt);
  if(old){const result=await notion.patch(old.id,{properties:goalProperties(goal,readText(await scopedPage(notion,goals,old.id),'Request ID'))});if(type==='body_weight')saveWeightTarget(user,goal.target);return result;}
  const booking=uuid(input.booking);const result=await createOnce('goal:'+user+':'+booking,async()=>(await notion.query(goals,{property:'Request ID',rich_text:{equals:booking}}))[0],()=>notion.create(goals,goalProperties(goal,booking)));if(type==='body_weight')saveWeightTarget(user,goalFrom(result).target);return result;
 }
 app.post('/goals',async request=>serialize('goals:'+request.principal!.id,()=>save(request.principal!.id,request.body)));
 app.put<{Params:{id:string}}>('/goals/:id',async request=>serialize('goals:'+request.principal!.id,()=>save(request.principal!.id,request.body,uuid(request.params.id))));
 app.delete<{Params:{id:string}}>('/goals/:id',async request=>serialize('goals:'+request.principal!.id,async()=>{
  const {notion,goals}=configured(request.principal!.id),id=uuid(request.params.id),goal=goalFrom(await scopedPage(notion,goals,id));permission(request.principal!.id,goal.type);return notion.patch(id,{in_trash:true});
 }));
}
