import type { Goal } from './model.js';
import { baselineFor, performance, supported } from './service.js';
import { HttpError } from '../../shared/errors.js';
import { modulesFor } from '../identity/modules.js';
import { notionFor } from '../integrations/notion/connection.js';
import { text, uuid, type Notion } from '../integrations/notion/client.js';
import { provisionGoalSources, notionPageId } from '../integrations/notion-setup.js';
import { amount, createOnce, object, scopedPage, str, validDay } from '../../shared/notion-data.js';
import { goalFrom, goalProperties, readText, rich, saveSources, sourcesFor, validateSources } from './store.js';
import { matchLegacy, readLegacy } from './legacy.js';
const configured=(user:string)=>{
 const notion=notionFor(user),sources=sourcesFor(user);
 if(!notion||!sources)throw new HttpError(409,'Connect Goals to Notion first.');
 return {notion,...sources};
};
function permission(user:string,type:unknown) {if(!supported(user,type))throw new HttpError(403,'This goal type is not enabled for your account.');}
async function ensureMilestone(notion:Notion,source:string,id:string|null) {if(id)await scopedPage(notion,source,id);}

export async function configureGoalSources(user:string, body:unknown) {
  const input=object(body);if(!modulesFor(user).weight&&!modulesFor(user).boostcamp)throw new HttpError(403,'Tracking access is required.');
  const notion=notionFor(user);if(!notion)throw new HttpError(409,'Connect Notion in Settings first.');
  const goals=uuid(input.goals),milestones=uuid(input.milestones);await validateSources(notion,goals,milestones);saveSources(user,goals,milestones);return {sources:sourcesFor(user)};
}

export async function setupGoalSources(user:string, body:unknown) {
  if(!modulesFor(user).weight&&!modulesFor(user).boostcamp)throw new HttpError(403,'Tracking access is required.');
  if(sourcesFor(user))return {sources:sourcesFor(user)};
  const notion=notionFor(user);if(!notion)throw new HttpError(409,'Connect Notion in Settings first.');
  const parent=notionPageId(object(body).page);const page=await notion.page(parent);if(page.in_trash||page.is_archived)throw new HttpError(422,'Choose an active Notion page.');
  return {sources:await provisionGoalSources(user,notion,parent)};
}

export async function importLegacyGoals(user:string, body:unknown) {
  const {notion,goals,milestones}=configured(user),input=object(body),id=notionPageId(input.page);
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
}

export async function createMilestone(user:string, body:unknown) {
  const {notion,milestones}=configured(user),input=object(body),booking=uuid(input.booking);
  if(!modulesFor(user).weight&&!modulesFor(user).boostcamp)throw new HttpError(403,'Tracking access is required.');
  const name=str(input.name,100,true),deadline=validDay(input.deadline);
  return createOnce('milestone:'+user+':'+booking,async()=>(await notion.query(milestones,{property:'Request ID',rich_text:{equals:booking}}))[0],()=>notion.create(milestones,{Name:{title:text(name)},Deadline:{date:{start:deadline}},'Request ID':rich(booking)}));
}

export async function updateMilestone(user:string, rawId:string, body:unknown) {
  const {notion,milestones}=configured(user),input=object(body),id=uuid(rawId);await scopedPage(notion,milestones,id);
  return notion.patch(id,{properties:{Name:{title:text(str(input.name,100,true))},Deadline:{date:{start:validDay(input.deadline)}}}});
}

export async function deleteMilestone(user:string, rawId:string) {
  const {notion,milestones,goals}=configured(user),id=uuid(rawId);
  await scopedPage(notion,milestones,id);
  if((await notion.query(goals,{property:'Milestone',relation:{contains:id}})).length)
    throw new HttpError(409,'Move or delete this milestone’s goals first.');
  return notion.patch(id,{in_trash:true});
}

export async function deleteGoal(user:string, rawId:string) {
  const {notion,goals}=configured(user),id=uuid(rawId),goal=goalFrom(await scopedPage(notion,goals,id));permission(user,goal.type);return notion.patch(id,{in_trash:true});
}
export async function saveGoal(user:string,body:unknown,id?:string) {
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
  if(old){const result=await notion.patch(old.id,{properties:goalProperties(goal,readText(await scopedPage(notion,goals,old.id),'Request ID'))});return result;}
  const booking=uuid(input.booking);const result=await createOnce('goal:'+user+':'+booking,async()=>(await notion.query(goals,{property:'Request ID',rich_text:{equals:booking}}))[0],()=>notion.create(goals,goalProperties(goal,booking)));return result;
 }
