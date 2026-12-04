import { createHash } from "node:crypto";
import { db } from '../../shared/database.js';
import { HttpError } from '../../shared/errors.js';
import { plain, text, type Json, type Notion, type Page } from '../integrations/notion/client.js';
import type { Goal, Milestone } from './model.js';
db.exec(`CREATE TABLE IF NOT EXISTS goal_sources (
 user_id TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
 goals TEXT NOT NULL UNIQUE, milestones TEXT NOT NULL UNIQUE,
 CHECK(goals<>milestones)
)`);
export const goalFields: Record<string,string> = { Name:'title', Type:'select', Exercise:'rich_text', 'Target weight':'number', 'Target maximum':'number', Repetitions:'number', Sets:'number', Deadline:'date', Created:'date', Baseline:'rich_text', Achieved:'date', 'Request ID':'rich_text', Origin:'rich_text', Milestone:'relation' };
export const milestoneFields: Record<string,string> = { Name:'title', Deadline:'date', 'Request ID':'rich_text', Origin:'rich_text' };
export function sourcesFor(user: string) { return db.prepare<[string],{goals:string;milestones:string}>('SELECT goals,milestones FROM goal_sources WHERE user_id=?').get(user) ?? null; }
export function saveSources(user: string, goals: string, milestones: string) {
 if(goals===milestones) throw new HttpError(400,'Use separate Goals and Milestones data sources.');
 const conflict=db.prepare('SELECT 1 FROM goal_sources WHERE user_id<>? AND (goals IN (?,?) OR milestones IN (?,?))').get(user,goals,milestones,goals,milestones);
 if(conflict) throw new HttpError(409,'These goal sources are already linked to another account.');
 db.prepare('INSERT INTO goal_sources (user_id,goals,milestones) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET goals=excluded.goals,milestones=excluded.milestones').run(user,goals,milestones);
}
export async function validateSources(notion: Notion, goals: string, milestones: string) {
 const [g,m]=await Promise.all([notion.source(goals),notion.source(milestones)]);
 for(const [source,fields] of [[g,goalFields],[m,milestoneFields]] as const) for(const [name,type] of Object.entries(fields)) {
   if(source.properties[name]?.type!==type) throw new HttpError(422,`The goals source needs ${name} (${type}).`);
 }
 const relation=g.properties.Milestone.relation;
 if(Array.isArray(relation) || !relation?.data_source_id || relation.data_source_id.replaceAll('-','')!==milestones.replaceAll('-','')) throw new HttpError(422,'Goals must relate to the configured Milestones source.');
}
export const rich=(value:string)=>({rich_text:value?text(value):[]});
export const readText=(page:Page,key:string)=>plain(page.properties[key]?.rich_text ?? page.properties[key]?.title);
const numeric=(page:Page,key:string)=>page.properties[key]?.number ?? null;
export function goalFrom(page:Page):Goal {
 let baseline:Goal['baseline']=null;
 try { const value=JSON.parse(readText(page,'Baseline')); if(typeof value.value==='number' && Number.isFinite(value.value) && typeof value.day==='string' && /^\d{4}-\d{2}-\d{2}$/.test(value.day) && Number.isFinite(Date.parse(value.day)) && typeof value.label==='string') baseline=value; } catch {}
 const milestone=page.properties.Milestone?.relation;
 return {id:page.id,name:readText(page,'Name'),type:page.properties.Type?.select?.name as Goal['type'],exercise:readText(page,'Exercise'),target:numeric(page,'Target weight')??0,targetMax:numeric(page,'Target maximum'),reps:numeric(page,'Repetitions')??0,sets:numeric(page,'Sets')??1,milestone:Array.isArray(milestone)?milestone[0]?.id??null:null,deadline:page.properties.Deadline?.date?.start??'',createdAt:page.properties.Created?.date?.start??page.created_time,baseline,achievedAt:page.properties.Achieved?.date?.start??null,origin:readText(page,'Origin')};
}
export const milestoneFrom=(page:Page):Milestone=>({id:page.id,name:readText(page,'Name'),deadline:page.properties.Deadline?.date?.start??''});
export const goalProperties=(goal:Omit<Goal,'id'>,booking:string):Json=>({Name:{title:text(goal.name)},Type:{select:{name:goal.type}},Exercise:rich(goal.exercise),'Target weight':{number:goal.target},'Target maximum':{number:goal.targetMax},Repetitions:{number:goal.reps},Sets:{number:goal.sets},Milestone:{relation:goal.milestone?[{id:goal.milestone}]:[]},Deadline:{date:goal.deadline?{start:goal.deadline}:null},Created:{date:{start:goal.createdAt}},Baseline:rich(goal.baseline?JSON.stringify(goal.baseline):''),Achieved:{date:goal.achievedAt?{start:goal.achievedAt}:null},'Request ID':rich(booking),Origin:rich(goal.origin)});

db.exec(`CREATE TABLE IF NOT EXISTS goal_definition_history (
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  record_id TEXT NOT NULL,
  sequence INTEGER PRIMARY KEY,
  changed_at TEXT NOT NULL,
  definition TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS goal_definition_history_record ON goal_definition_history(user_id,record_id,sequence)`);

export const goalRevision = (page: Page) => createHash("sha256")
  .update(JSON.stringify([page.last_edited_time, goalFrom(page), milestoneFrom(page)]))
  .digest("base64url");

export function recordGoalDefinition(user: string, page: Page, type: "goal" | "milestone") {
  const definition = type === "goal" ? goalFrom(page) : milestoneFrom(page);
  const { origin: _origin, ...snapshot } = { origin: "", ...definition };
  db.prepare("INSERT INTO goal_definition_history (user_id,record_id,changed_at,definition) VALUES (?,?,?,?)")
    .run(user, page.id, new Date().toISOString(), JSON.stringify(snapshot));
}

export function readGoalDefinitions(user: string, id: string, limit: number, offset: number) {
  const rows = db.prepare<[string, string, number, number], { changed_at: string; definition: string }>(
    "SELECT changed_at,definition FROM goal_definition_history WHERE user_id=? AND record_id=? ORDER BY sequence DESC LIMIT ? OFFSET ?",
  ).all(user, id, limit + 1, offset);
  return { items: rows.slice(0, limit).map(row => ({ changedAt: row.changed_at, definition: JSON.parse(row.definition) })),
    nextOffset: rows.length > limit ? offset + limit : null };
}
