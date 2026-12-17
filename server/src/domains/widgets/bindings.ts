import { z } from "zod";
import { HttpError } from "../../shared/errors.js";
import { activeMcpUser, scopeEnabled, type Scope } from "../integrations/oauth.js";
import { captureTrackerTools } from "../integrations/tool-registry.js";

// Explicitly reviewed aggregate/read-only tools. Never expose a generic device MCP dispatcher.
export const sources = {
  get_nutrition:"nutrition:read",
  get_body:"body:read",
  get_training_program:"training:read",
  get_training_overview:"training:read",
  get_gym_forecast:"occupancy:read",
  get_goals:"goals:read",
  get_movement:"activity:read",
  get_digital_activity:"digital:summary",
  get_digital_activity_breakdown:"digital:summary",
  get_places_overview:"places:summary",
  get_time_distribution:"places:summary",
  get_mobility_summary:"places:summary",
} as const satisfies Record<string,Scope>;
export type Source = keyof typeof sources;
const sourceName = z.enum(Object.keys(sources) as [Source,...Source[]]);
const safeKey = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/).refine(k=>!["constructor","prototype","__proto__"].includes(k));
const pointer = z.string().min(1).max(240).regex(/^\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+$/).refine(p=>!p.split("/").some(k=>["__proto__","constructor","prototype"].includes(k)));
export const bindingSchema = z.strictObject({
  key:safeKey, source:sourceName,
  args:z.record(z.string(),z.unknown()).default({}),
  select:z.record(safeKey,pointer).refine(v=>Object.keys(v).length>=1&&Object.keys(v).length<=16),
});
export const bindingsSchema = z.array(bindingSchema).max(6).refine(v=>new Set(v.map(b=>b.key)).size===v.length,"Binding keys must be unique.").refine(v=>JSON.stringify(v).length<=12000,"Bindings too large.");
export type Binding = z.infer<typeof bindingSchema>;
export const configurationSchema = z.strictObject({bindings:bindingsSchema,refreshMinutes:z.number().int().min(15).max(1440).default(30)});
export type WidgetConfiguration = z.infer<typeof configurationSchema>;
export const emptyConfiguration:WidgetConfiguration={bindings:[],refreshMinutes:30};
export function stableJson(value:unknown):string {
  if(Array.isArray(value))return "["+value.map(stableJson).join(",")+"]";
  if(value!==null&&typeof value==="object")return "{"+Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([key,v])=>JSON.stringify(key)+":"+stableJson(v)).join(",")+"}";
  return JSON.stringify(value)??"null";
}
export function bindingsCovered(current:Binding[],approved:Binding[]){
  const allowed=new Set(approved.map(stableJson));
  return current.every(b=>allowed.has(stableJson(b)));
}
export function project(value:unknown,select:Binding["select"]){
  const read=(path:string)=>{
    let at:unknown=value;
    for(const key of path.slice(1).split("/")){
      if(["__proto__","constructor","prototype"].includes(key)||!at||typeof at!=="object"||!Object.hasOwn(at,key))return null;
      at=(at as Record<string,unknown>)[key];
    }
    return at??null;
  };
  return Object.fromEntries(Object.entries(select).map(([key,path])=>[key,read(path)]));
}
type Permit=(scope:Scope)=>boolean;
async function catalog(user:string, permission?:Permit, required?:Scope[]){
  const account=await activeMcpUser(user);
  if(!account)throw new HttpError(403,"Active verified account required.");
  const scopes=new Set<Scope>(Object.values(sources));
  const has=(scope:Scope)=>scopes.has(scope)&&(!required||required.includes(scope))&&scopeEnabled(account.grants,scope)&&(!permission||permission(scope));
  const tools=captureTrackerTools(user,has,(name,readOnly)=>readOnly&&Object.hasOwn(sources,name)&&has(sources[name as Source]));
  return {tools,has};
}
export async function listWidgetSources(user:string,permission?:Permit){
  const {tools}=await catalog(user,permission);
  return {sources:[...tools].map(([name,tool])=>({name,scope:sources[name as Source],description:tool.description,inputSchema:z.toJSONSchema(tool.schema,{io:"input",unrepresentable:"any"})}))};
}
async function resolve(user:string,bindings:Binding[],permission?:Permit){
  const {tools}=await catalog(user,permission,[...new Set(bindings.map(b=>sources[b.source]))]);
  return Promise.all(bindings.map(async b=>{
    const tool=tools.get(b.source);
    if(!tool)throw new HttpError(403,"Source unavailable: "+b.source);
    // Strict top-level keys, including when a registration normally strips unknown keys.
    const input=await tool.schema.safeParseAsync(b.args);
    if(!input.success||Object.keys(b.args).some(key=>!Object.hasOwn(input.data as object,key)))throw new HttpError(400,"Invalid source arguments: "+b.key);
    return {binding:b,tool,input:input.data};
  }));
}
export async function validateBindings(user:string,bindings:Binding[],permission?:Permit){
  await resolve(user,bindings,permission);
}
export async function executeBindings(user:string,bindings:Binding[],permission?:Permit){
  const jobs=await resolve(user,bindings,permission);
  const data:Record<string,unknown>=Object.create(null);
  for(const {binding,tool,input} of jobs){
    const value=project(await tool.invoke(input),binding.select);
    const serialized=JSON.stringify(value);
    if(Buffer.byteLength(serialized,"utf8")>64000)throw new HttpError(422,"Binding result too large: "+binding.key);
    data[binding.key]=JSON.parse(serialized);
  }
  return data;
}
