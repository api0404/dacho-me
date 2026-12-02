import { plain, type Notion } from '../integrations/notion/client.js';
import { HttpError } from '../../shared/errors.js';
import { normalize } from '../training/model.js';
export type ImportedGoal = { origin: string; name: string; type:'body_weight'|'weight_reps'|'sets_reps'; target:number; targetMax:number|null; reps:number; sets:number };
export async function readLegacy(notion:Notion,id:string) {
 const page=await notion.page(id);
 if(page.in_trash||page.is_archived) throw new HttpError(404,'The goals page is unavailable.');
 type Block={id:string;type:string;to_do?:{rich_text:Parameters<typeof plain>[0]};paragraph?:{rich_text:Parameters<typeof plain>[0]}};
 const blocks:Block[]=[];
 let cursor:string|null=null;
 do { const result:{results:Block[];has_more:boolean;next_cursor:string|null}=await notion.request('/blocks/'+id+'/children'+(cursor?'?start_cursor='+encodeURIComponent(cursor):''));blocks.push(...result.results);if(result.has_more&&(!result.next_cursor||result.next_cursor===cursor))throw new HttpError(502,'Incomplete goals page.');cursor=result.has_more?result.next_cursor:null;}while(cursor);
 const title=plain(page.properties.title?.title||Object.values(page.properties).find(p=>p.type==='title')?.title);
 const prose=blocks.filter(b=>b.type==='paragraph').map(b=>plain(b.paragraph?.rich_text)).join('\n');
 const deadline=/((?:20)\d{2})-(\d{2})-(\d{2})/.exec(prose);
 const human=/(\d{2})\.(\d{2})\.(20\d{2})/.exec(title);
 const date=deadline?.[0] ?? (human?`${human[3]}-${human[2]}-${human[1]}`:'');
 const baseline=/Ausgangsstand[^\d]*(20\d{2}-\d{2}-\d{2})/.exec(prose)?.[1];
 const goals=blocks.flatMap<ImportedGoal>(block=>{
  if(!block.to_do)return [];
  const name=plain(block.to_do.rich_text).trim();
  const raw=name.replaceAll(',','.');
  const weight=/^(\d+(?:\.\d+)?)(?:\s*[–-]\s*(\d+(?:\.\d+)?))?\s*kg\s+(?:Körpergewicht|body weight)/i.exec(raw);
  if(weight)return [{origin:block.id,name:'Body weight',type:'body_weight' as const,target:Number(weight[1]),targetMax:weight[2]?Number(weight[2]):null,reps:0,sets:1}];
  const lift=/^(.+?):\s*(\d+(?:\.\d+)?)\s*kg\s*[×x]\s*(\d+)/i.exec(raw);
  if(lift)return [{origin:block.id,name:lift[1],type:'weight_reps' as const,target:Number(lift[2]),targetMax:null,reps:Number(lift[3]),sets:1}];
  const sets=/^(.+?):\s*(\d+)\s*[×x]\s*(\d+)/i.exec(raw);
  return sets?[{origin:block.id,name:sets[1],type:'sets_reps' as const,target:0,targetMax:null,sets:Number(sets[2]),reps:Number(sets[3])}]:[];
 });
 if(!date||!Number.isFinite(Date.parse(date))||!goals.length)throw new HttpError(422,'No dated body-weight or exercise checklist goals were found on this page.');
 if(goals.some(goal=>goal.target>1000||goal.reps>(goal.type==='weight_reps'?30:100)||goal.sets>20||goal.sets<1))throw new HttpError(422,'Check the weight, sets and repetitions in the source checklist.');
 return {name:title||'Imported goals',deadline:date,createdAt:baseline?baseline+'T00:00:00.000Z':page.created_time,goals};
}
// Conservative normalization of common exercise naming conventions. Bind only
// a unique existing series; never pool equipment or source exercise identifiers.
export function matchLegacy(name:string,exercises:{series:string;name:string;mode?:string;aliases?:string[]}[]) {
 const core=(value:string)=>normalize(value).replace(/\bdb\b/g,'dumbbell').replace(/\bpull ups?\b|\bpullups?\b/g,'pullup')
   .replace(/\bflat (?=bench press)/g,'').replace(/\b(?:barbell|dumbbell|machine|equipment)\b/g,'')
   .split(/\s+/).filter(Boolean).sort().join(' ');
 const normalized=normalize(name);
 const mode=/\bdumbbell\b|\bdb\b/.test(normalized)?'dumbbell':/\bbarbell\b/.test(normalized)?'barbell':/\bmachine\b/.test(normalized)?'equipment':null;
 const matches=exercises.filter(exercise=>(!mode||exercise.mode===mode)&&[exercise.name,...(exercise.aliases??[])].some(label=>core(label)===core(name)));
 return matches.length===1?matches[0].series:'';
}
