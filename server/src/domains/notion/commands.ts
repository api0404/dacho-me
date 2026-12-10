import { z } from "zod";
import { HttpError } from "../../shared/errors.js";
import { assertNotionAccount, notionGrants } from "./authorization.js";
import { postgresWriteReceipt } from "../integrations/postgres-receipt.js";
import { baseQuantity, changeNutrition, createEntry, deleteEntry, editEntry, findEntry, findFood, quantityUnits, saveFood, setDayComplete, setGoals, type LoggedQuantity } from "../nutrition/data.js";
import { readNutritionDayBalance } from "../nutrition/queries.js";
import { createWeight, updateWeight, createBodyRow, updateBodyRow, readWeights, readBodyRows, deleteWeight, deleteBodyRow } from "../weight/body.js";
import { saveGoal, deleteGoal, createMilestone, updateMilestone, milestoneImpact, deleteMilestone, assignMilestone } from "../goals/commands.js";
import { recordsChanged } from "../../shared/record-events.js";
import { postgresConnection } from "../../shared/postgres.js";
import { unseal } from "../../shared/credential-seal.js";
import { notionClientFor } from "./locks.js";
import { notionId, record, textValue, richText } from "./remote.js";
import { notionCommandTiming } from "./timing.js";
import { executeInboxTool, inboxToolNames, boundedInboxResult } from "./inbox-tools.js";
import { bodyReport } from "../weight/mcp-tools.js";
import { performance as goalPerformance } from "../goals/service.js";
import { evaluateGoal } from "../goals/model.js";
import { readGoals, readMilestones, type GoalRecord } from "../goals/store.js";
import { today, shift } from "../../shared/calendar.js";

const day = z.iso.date(), id = z.uuid(), revision = z.string().min(1).max(100);
const quantity = z.number().min(.01).max(100000);
const stamp = {day,time:z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).nullable().optional()};
const values = z.record(z.string().min(1).max(150),z.number().min(0).max(1000000).nullable());
const foodProfile = z.strictObject({
  name:z.string().trim().min(1).max(150),
  brand:z.string().trim().max(100).default(""),
  category:z.string().trim().max(80).default(""),
  unit:z.enum(["g","ml"]),
  macros:z.strictObject({kcal:z.number().min(0).max(1000),protein:z.number().min(0).max(100),
    carbs:z.number().min(0).max(100),fat:z.number().min(0).max(100)}),
  source:z.enum(["Etikett","Standardwert","Schätzung"]),
  notes:z.string().trim().max(800).default(""),
  favorite:z.boolean().optional(),typical:quantity.nullable().optional(),amountPerPiece:quantity.nullable().optional(),
});
const unit = z.enum(quantityUnits);
const notes = z.string().max(800);
const bodyNotes = z.string().max(1800);
const amountFields = {quantity,unit:unit.optional(),baseAmountPerUnit:quantity.optional(),estimated:z.boolean().optional()};
const foodBooking = z.strictObject({day,...amountFields,notes:notes.optional(),consumedAt:z.iso.datetime({offset:true}).optional()});
const logFields = {foodId:id,day,...amountFields,unit,notes:notes.optional(),consumedAt:z.iso.datetime({offset:true}).optional()};
const logBatchItem = z.strictObject({requestId:id,...logFields});
const goalFields = {name:z.string().min(1).max(100),type:z.enum(["body_weight","weight_reps","sets_reps"]),target:z.number().min(0).max(1000),
  targetMax:z.number().min(1).max(1000).nullable().optional(),exercise:z.string().max(1000).optional(),reps:z.number().int().min(1).max(100).optional(),
  sets:z.number().int().min(1).max(20).optional(),deadline:day.optional(),milestone:id.nullable().optional(),
  baseline:z.strictObject({value:z.number().min(0).max(100000),day,label:z.string().trim().min(1).max(150)}).optional()};
const deletion = {requestId:id,id,revision,confirm:z.literal(true)};
const input = z.discriminatedUnion("action",[
  z.strictObject({action:z.literal("create_food"),requestId:id,food:foodProfile,log:foodBooking.optional()}),
  z.strictObject({action:z.literal("update_food"),requestId:id,id,revision,food:foodProfile}),
  z.strictObject({action:z.literal("log_nutrition"),requestId:id,...logFields}),
  z.strictObject({action:z.literal("log_nutrition_batch"),requestId:id,items:z.array(logBatchItem).min(1).max(8)}),
  z.strictObject({action:z.literal("correct_nutrition"),requestId:id,id,revision,foodId:id.optional(),day:day.optional(),quantity:quantity.optional(),
    unit:unit.optional(),baseAmountPerUnit:quantity.optional(),estimated:z.boolean().optional(),notes:notes.optional(),consumedAt:z.iso.datetime({offset:true}).nullable().optional()}),
  z.strictObject({action:z.literal("delete_nutrition"),...deletion}),
  z.strictObject({action:z.literal("set_nutrition_day_status"),requestId:id,day,complete:z.boolean()}),
  z.strictObject({action:z.literal("set_nutrition_targets"),requestId:id,kcal:z.number().min(1).max(20000).optional(),
    protein:z.number().min(0).max(1000).optional(),fat:z.number().min(0).max(1000).optional()}),
  z.strictObject({action:z.literal("log_weight"),requestId:id,...stamp,kg:z.number().min(1).max(1000)}),
  z.strictObject({action:z.literal("correct_weight"),requestId:id,id,revision,...stamp,day:day.optional(),kg:z.number().min(1).max(1000).optional()}),
  z.strictObject({action:z.literal("delete_weight"),...deletion}),
  z.strictObject({action:z.literal("log_body"),requestId:id,...stamp,values,notes:bodyNotes.optional()}),
  z.strictObject({action:z.literal("correct_body"),requestId:id,id,revision,...stamp,day:day.optional(),values:values.optional(),notes:bodyNotes.optional()}),
  z.strictObject({action:z.literal("delete_body"),...deletion}),
  z.strictObject({action:z.literal("save_goal"),requestId:id,id:id.optional(),revision:revision.optional(),...goalFields}),
  z.strictObject({action:z.literal("delete_goal"),...deletion}),
  z.strictObject({action:z.literal("save_milestone"),requestId:id,id:id.optional(),revision:revision.optional(),name:z.string().trim().min(1).max(100),deadline:day}),
  z.strictObject({action:z.literal("assign_milestone"),requestId:id,id,revision,milestone:id.nullable(),deadline:day.optional()}),
  z.strictObject({action:z.literal("delete_milestone"),...deletion}),
]);

type Booking = z.infer<typeof foodBooking>;
async function bookFood(user:string, foodId:string, requestId:string, input:Booking) {
  const food=await findFood(user,foodId);
  if (!food.unit) throw new HttpError(422,"Choose a food with a gram or milliliter basis.");
  const measurement=baseQuantity(food,{value:input.quantity,unit:input.unit??food.unit,baseAmountPerUnit:input.baseAmountPerUnit,estimated:input.estimated});
  return createEntry(user,{...input,foodId,bookingId:requestId,quantity:measurement.value,unit:food.unit,estimated:measurement.recorded.estimated},measurement.recorded);
}
const publicEntry = ({ bookingId: _booking, ...entry }: Awaited<ReturnType<typeof findEntry>>) => entry;
async function balancesFor(user: string, days: string[]) {
  return Promise.all([...new Set(days)].sort().map(day => readNutritionDayBalance(user, day)));
}
const bodyBalance = (user: string, date = today()) =>
  bodyReport(user, { start: shift(date, -29), end: date, includeRaw: false, limit: 1, offset: 0 });
async function goalReceipt(user: string, record: GoalRecord) {
  const data = await goalPerformance(user);
  const milestone = (await readMilestones(user)).find(row => row.id === record.milestone);
  const { history: _history, records: _records, origin: _origin, ...goal } =
    evaluateGoal(record, milestone, data.weights, data.sessions, today());
  return { id: record.id, goal: { ...goal, revision: record.revision } };
}
async function goalCounts(user: string) {
  const grants = await notionGrants(user);
  const goals = (await readGoals(user)).filter(goal => goal.type === "body_weight" ? grants.weight : grants.boostcamp);
  return { goals: goals.length, milestones: (await readMilestones(user)).length };
}
export async function executeNotionCommand(user:string,raw:unknown) {
  if (raw && typeof raw === "object" && "action" in raw && inboxToolNames.some(name => name === raw.action))
    return executeInboxTool(user, raw);
  const parsed=input.safeParse(raw);
  if(!parsed.success)throw new HttpError(400,"Invalid or unsupported command arguments.");
  const item=parsed.data;
  if((item.action==="save_goal"||item.action==="save_milestone")&&!!item.id!==!!item.revision)throw new HttpError(400,"Edits require ID and revision.");
  if(item.action==="log_nutrition_batch"&&new Set(item.items.map(i=>i.requestId.toLowerCase())).size!==item.items.length)
    throw new HttpError(400,"Use a distinct request ID for each batch item.");
  if(item.action==="set_nutrition_targets"&&item.kcal===undefined&&item.protein===undefined&&item.fat===undefined)
    throw new HttpError(400,"Supply at least one target.");
  async function checkGrant(lock = false) {
    const grants = await notionGrants(user, lock);
    if (["log_nutrition","correct_nutrition","create_food","update_food","log_nutrition_batch","delete_nutrition",
      "set_nutrition_day_status","set_nutrition_targets"].includes(item.action)) {
      if (!grants.nutrition) throw new HttpError(403, "Nutrition is not enabled.");
    } else if (item.action === "save_goal") {
      if (item.type === "body_weight" ? !grants.weight : !grants.boostcamp) throw new HttpError(403, "Goal type is not enabled.");
    } else if (["delete_goal","save_milestone","assign_milestone","delete_milestone"].includes(item.action)) {
      if (!grants.weight&&!grants.boostcamp) throw new HttpError(403,"Goals are not enabled.");
    } else if (!grants.weight) throw new HttpError(403, "Body is not enabled.");
  }
  await checkGrant();
  const result = await postgresWriteReceipt(user, "notion-command", item.requestId, item, async () => {
    await checkGrant(true);
    return boundedInboxResult(await (async () => {
    switch(item.action){
      case "create_food":
        return changeNutrition(user, async () => {
          // Check canonical data, not the potentially incomplete Notion projection.
          const matches = (await postgresConnection().query<{id:string}>(
            "SELECT id FROM nutrition.foods WHERE user_id=$1 AND lower(btrim(name))=lower($2) AND lower(btrim(coalesce(brand,'')))=lower($3) LIMIT 2",
            [user,item.food.name,item.food.brand])).rows;
          if (matches.length > 1) throw new HttpError(409,"Multiple matching foods exist. Resolve the catalog entry first.");
          if (matches.length === 1) throw new HttpError(409,"Food already exists. Use log_nutrition with foodId " + matches[0].id + ".");
          const food = await saveFood(user,item.food);
          if (!item.log) return {id:food.id,foodId:food.id,food};
          const entry = publicEntry(await bookFood(user,food.id,item.requestId,item.log));
          return {id:entry.id,foodId:food.id,entryId:entry.id,food,entry,balance:await readNutritionDayBalance(user,entry.day)};
        });
      case "update_food": {
        const food = await saveFood(user,item.food,item.id,item.revision);
        return { id: food.id, food };
      }
      case "log_nutrition":
        return changeNutrition(user, async () => {
          const { bookingId: _booking, ...entry } = await bookFood(user, item.foodId, item.requestId, item);
          const balance = await readNutritionDayBalance(user, entry.day);
          return { id: entry.id, entry, balance };
        });
      case "log_nutrition_batch":
        return changeNutrition(user,async()=>{
          const entries=[];
          for (const log of item.items) entries.push(publicEntry(await bookFood(user,log.foodId,log.requestId,log)));
          return {ids:entries.map(entry=>entry.id),entries,balances:await balancesFor(user,entries.map(entry=>entry.day))};
        });
      case "correct_nutrition":
        return changeNutrition(user, async () => {
          const entry = await findEntry(user, item.id);
          const foodId = item.foodId?.toLowerCase() ?? entry.foodId;
          if(item.foodId && foodId!==entry.foodId && item.quantity===undefined) throw new HttpError(400,"Supply a quantity for the replacement food.");
          if((item.unit!==undefined||item.baseAmountPerUnit!==undefined)&&item.quantity===undefined)throw new HttpError(400,"Supply a quantity with the unit.");
          let recorded:LoggedQuantity|undefined;
          let quantity:number|undefined, baseUnit:string|undefined, estimated=item.estimated;
          if(item.quantity!==undefined){
            if(!foodId)throw new HttpError(422,"Choose a food profile before changing quantity.");
            const food=await findFood(user,foodId);
            if(!food.unit)throw new HttpError(422,"Choose a food with a gram or milliliter basis.");
            // With no explicit unit, retain the original entry's base-unit semantics for old clients.
            const measurement=baseQuantity(food,{value:item.quantity,unit:item.unit??(foodId===entry.foodId&&["g","ml"].includes(entry.unit)?entry.unit as "g"|"ml":food.unit),
              baseAmountPerUnit:item.baseAmountPerUnit,estimated:item.estimated??(item.quantity===entry.quantity&&entry.quantityStatus==="Geschätzt")});
            recorded=measurement.recorded;quantity=measurement.value;baseUnit=food.unit;estimated=recorded.estimated;
          }else if(item.estimated!==undefined&&entry.loggedQuantity)recorded={...entry.loggedQuantity,estimated:item.estimated};
          const saved=publicEntry(await editEntry(user,item.id,{...item,quantity,unit:baseUnit,estimated},recorded));
          const { notes: _private, ...safe } = saved;
          return { id:saved.id,entry: item.notes===undefined ? safe : saved,
            balances:await balancesFor(user,[entry.day,saved.day]) };
        });
      case "delete_nutrition":
        return changeNutrition(user,async()=>{
          const entry=await findEntry(user,item.id);
          await deleteEntry(user,item.id,item.revision);
          return {id:item.id,deleted:true,balance:await readNutritionDayBalance(user,entry.day)};
        });
      case "set_nutrition_day_status":
        await setDayComplete(user,item.day,item.complete); return {day:item.day,complete:item.complete,balance:await readNutritionDayBalance(user,item.day)};
      case "set_nutrition_targets": {
        const {goals,effectiveDate}=await setGoals(user,{kcal:item.kcal,protein:item.protein,fat:item.fat},true);
        return {targets:goals,effectiveDate,balance:await readNutritionDayBalance(user,effectiveDate)};
      }
      case "log_weight": {
        const record=await createWeight(user,{...item,booking:item.requestId,rejectImportedDuplicate:true});
        return {id:record.id,record,body:await bodyBalance(user)};
      }
      case "correct_weight": {
        const current=(await readWeights(user)).measurements.find(r=>r.id===item.id);
        if(!current)throw new HttpError(404,"Weight measurement not found.");
        const day=item.day??current.day;
        const record=await updateWeight(user,item.id,{...item,day,kg:item.kg??current.kg,time:item.time===undefined?(day===current.day?current.time:""):item.time});
        return {id:record.id,record,body:await bodyBalance(user)};
      }
      case "delete_weight": {
        const result=await deleteWeight(user,item.id,item.revision);
        return {...result,body:await bodyBalance(user)};
      }
      case "log_body": {
        const record=await createBodyRow(user,{...item,booking:item.requestId});
        return {id:record.id,record,body:await bodyBalance(user)};
      }
      case "correct_body": {
        const current=(await readBodyRows(user)).rows.find(r=>r.id===item.id);
        if(!current)throw new HttpError(404,"Body measurement not found.");
        const record=await updateBodyRow(user,item.id,{...item,day:item.day??current.day,values:item.values??{}});
        const { notes: _private, ...safe }=record;
        return {id:record.id,record:item.notes===undefined?safe:record,body:await bodyBalance(user)};
      }
      case "delete_body": {
        const result=await deleteBodyRow(user,item.id,item.revision);
        return {...result,body:await bodyBalance(user)};
      }
      case "save_goal":return goalReceipt(user,await saveGoal(user,{...item,booking:item.requestId},item.id));
      case "delete_goal": {
        const result=await deleteGoal(user,item.id,item.revision);
        return {...result,summary:await goalCounts(user)};
      }
      case "save_milestone": {
        const milestone=await (item.id?updateMilestone(user,item.id,item):createMilestone(user,{...item,booking:item.requestId}));
        return {id:milestone.id,milestone,summary:await goalCounts(user)};
      }
      case "assign_milestone":return goalReceipt(user,await assignMilestone(user,item.id,item.milestone,item.revision,item.deadline));
      case "delete_milestone": {
        const impact=await milestoneImpact(user,item.id);
        if(impact.milestone.revision!==item.revision)throw new HttpError(409,"This milestone changed. Read the current revision.");
        if(impact.goals.length)throw new HttpError(409,"Move linked goals before deleting this milestone.");
        const result=await deleteMilestone(user,item.id);
        return {...result,summary:await goalCounts(user)};
      }
    }
    })());
  });
  recordsChanged(user);
  // Preserve the acknowledgement contract for existing commands and receipts.
  if(item.action==="log_nutrition_batch"||item.action==="set_nutrition_day_status"||item.action==="set_nutrition_targets")return result;
  if(!("id" in result))throw new HttpError(500,"Command receipt has no record ID.");
  // Older log_nutrition receipts stored a flat entry and exposed only its ID.
  if (["entry","food","balance","balances","record","body","goal","milestone","summary"].some(key => key in result)) return boundedInboxResult(result);
  return {id:result.id,...("foodId" in result && item.action === "create_food" ? {foodId:result.foodId} : {}),...("entryId" in result && item.action === "create_food" ? {entryId:result.entryId} : {}),
    ...("deleted" in result?{deleted:result.deleted}:{})};
}

function resultRichText(json: string) {
  const parts: ReturnType<typeof richText> = [];
  for (let start = 0; start < json.length;) {
    let end = Math.min(start + 2000, json.length);
    // Keep an astral Unicode character in the same rich-text object.
    if (end < json.length && /[\uD800-\uDBFF]/.test(json[end - 1])) end--;
    parts.push(...richText(json.slice(start, end)));
    start = end;
  }
  return parts;
}

export const commandSchema={Name:"title",Arguments:"rich_text",Submitted:"checkbox",Result:"rich_text"} as const;
type CommandConnection={token_sealed:string;parent_id:string;command_source_id:string|null;command_database_id:string|null;command_enabled:boolean;command_namespace:string|null;command_error:string|null};
export async function commandConnection(user:string){
  return (await postgresConnection().query<CommandConnection>("SELECT token_sealed,parent_id,command_source_id,command_database_id,command_enabled,command_namespace,command_error FROM core.notion_connections WHERE user_id=$1",[user])).rows[0];
}
export async function commandPoll(user:string, hints?: { pages: string[]; received: number }){
  const c=await commandConnection(user);
  if(!c?.command_enabled||!c.command_source_id||!c.command_database_id)return;
  if(process.env.DACHO_NOTION_ADAPTER_ENABLED!=="true"||process.env.DACHO_NOTION_COMMANDS_ENABLED!=="true")return;
  await assertNotionAccount(user);
  const client=await notionClientFor(user,unseal(user,"notion-adapter",c.token_sealed));
  const prepare = performance.now();
  if (hints) for (const page of hints.pages) notionCommandTiming("dispatch", hints.received, page);
  const database = await client.assertDatabaseParent(c.command_database_id,c.parent_id);
  const direct = !!hints && Array.isArray(database.data_sources) && database.data_sources.some(
    source => record(source).id === c.command_source_id);
  let pageIds: string[], backlog = false;
  if (direct) {
    pageIds = hints.pages;
  } else {
    await client.assertProperties(c.command_source_id,c.command_database_id,commandSchema);
    const data=await client.request("POST","/data_sources/"+c.command_source_id+"/query",{
      page_size:10,filter:{property:"Submitted",checkbox:{equals:true}}
    });
    if(!Array.isArray(data.results)||data.results.length>10)throw new HttpError(502,"Invalid command inbox response.");
    pageIds = data.results.map(raw => {
      const page = record(raw);
      if(page.object!=="page"||notionId(record(page.parent).data_source_id)!==c.command_source_id)
        throw new HttpError(409,"Unexpected command page parent.");
      return notionId(page.id);
    });
    backlog = data.has_more === true || pageIds.length === 10;
  }
  for(const pageId of pageIds){
    if(!(await commandConnection(user))?.command_enabled)break;
    const read = performance.now();
    const latest=await client.pageInSource(pageId,c.command_source_id).catch(error => {
      // A stale event can refer to an already moved or deleted page. Resolve
      // uncertain identity with a full inbox scan on the next scheduled pass.
      if (direct && error instanceof HttpError && error.status === 409) {
        backlog = true;
        return undefined;
      }
      throw error;
    });
    if(!latest||latest.in_trash===true||latest.archived===true)continue;
    const props=record(latest.properties);
    if(record(props.Submitted).checkbox!==true)continue;
    if (direct && Object.entries(commandSchema).some(([name,type]) => (!props[name] || record(props[name]).type !== type)))
      throw new HttpError(409,"Notion schema changed. Restore the managed properties before syncing.");
    notionCommandTiming("read", read, pageId, { direct, prepareMs: Math.round(read - prepare) });
    const handle = performance.now();
    let message:string;
    const args=textValue(record(props.Arguments).rich_text);
    try{
      if(args.length>12000)throw new HttpError(400,"Command too large.");
      let value:unknown;try{value=JSON.parse(args);}catch{throw new HttpError(400,"Arguments must contain JSON.");}
      const result=await executeNotionCommand(user,value);
      message=JSON.stringify({status:"success",...result});
    }catch(error){
      if(!(error instanceof HttpError)||error.status>=500)throw error;
      message=JSON.stringify({status:"error",message:error.message});
    }
    notionCommandTiming("execute", handle, pageId);
    await assertNotionAccount(user);
    const acknowledge = performance.now();
    const beforeAck=await client.pageInSource(pageId,c.command_source_id);
    if(beforeAck.in_trash===true||beforeAck.archived===true)continue;
    const current=record(beforeAck.properties);
    if(record(current.Submitted).checkbox!==true||textValue(record(current.Arguments).rich_text)!==args)continue;
    await client.request("PATCH","/pages/"+pageId,{properties:{Submitted:{checkbox:false},Result:{rich_text:resultRichText(message)}}});
    notionCommandTiming("acknowledge", acknowledge, pageId);
  }
  return backlog;
}
