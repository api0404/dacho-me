import { z } from "zod";
import { HttpError } from "../../shared/errors.js";
import { assertNotionAccount, notionGrants } from "./authorization.js";
import { postgresWriteReceipt } from "../integrations/postgres-receipt.js";
import { changeNutrition, createEntry, editEntry, findEntry, findFood, saveFood, type LoggedQuantity } from "../nutrition/data.js";
import { createWeight, updateWeight, createBodyRow, updateBodyRow } from "../weight/body.js";
import { saveGoal } from "../goals/commands.js";
import { recordsChanged } from "../../shared/record-events.js";
import { postgresConnection } from "../../shared/postgres.js";
import { unseal } from "../../shared/credential-seal.js";
import { notionClientFor } from "./locks.js";
import { notionId, record, textValue, richText } from "./remote.js";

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
const foodBooking = z.strictObject({day,quantity,estimated:z.boolean().optional(),consumedAt:z.iso.datetime({offset:true}).optional()});
const input = z.discriminatedUnion("action",[
  z.strictObject({action:z.literal("create_food"),requestId:id,food:foodProfile,log:foodBooking.optional()}),
  z.strictObject({action:z.literal("log_nutrition"),requestId:id,foodId:id,day,quantity,unit:z.enum(["g","ml"]),estimated:z.boolean().optional(),consumedAt:z.iso.datetime({offset:true}).optional()}),
  z.strictObject({action:z.literal("correct_nutrition"),requestId:id,id,revision,day:day.optional(),quantity:quantity.optional(),estimated:z.boolean().optional(),consumedAt:z.iso.datetime({offset:true}).nullable().optional()}),
  z.strictObject({action:z.literal("log_weight"),requestId:id,...stamp,kg:z.number().min(1).max(1000)}),
  z.strictObject({action:z.literal("correct_weight"),requestId:id,id,revision,...stamp,kg:z.number().min(1).max(1000)}),
  z.strictObject({action:z.literal("log_body"),requestId:id,...stamp,values}),
  z.strictObject({action:z.literal("correct_body"),requestId:id,id,revision,...stamp,values}),
  z.strictObject({action:z.literal("save_goal"),requestId:id,id:id.optional(),revision:revision.optional(),name:z.string().min(1).max(100),type:z.enum(["body_weight","weight_reps","sets_reps"]),target:z.number().min(0).max(1000),targetMax:z.number().min(1).max(1000).optional(),exercise:z.string().max(1000).optional(),reps:z.number().int().min(1).max(100).optional(),sets:z.number().int().min(1).max(20).optional(),deadline:day,milestone:id.optional()}),
]);
export async function executeNotionCommand(user:string,raw:unknown) {
  const parsed=input.safeParse(raw);
  if(!parsed.success)throw new HttpError(400,"Invalid or unsupported command arguments.");
  const item=parsed.data;
  if(item.action==="save_goal"&&!!item.id!==!!item.revision)throw new HttpError(400,"Goal edits require ID and revision.");
  async function checkGrant(lock = false) {
    const grants = await notionGrants(user, lock);
    if (item.action === "log_nutrition" || item.action === "correct_nutrition" || item.action === "create_food") {
      if (!grants.nutrition) throw new HttpError(403, "Nutrition is not enabled.");
    } else if (item.action === "save_goal") {
      if (item.type === "body_weight" ? !grants.weight : !grants.boostcamp) throw new HttpError(403, "Goal type is not enabled.");
    } else if (!grants.weight) throw new HttpError(403, "Body is not enabled.");
  }
  await checkGrant();
  const result = await postgresWriteReceipt(user, "notion-command", item.requestId, item, async () => {
    await checkGrant(true);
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
          if (!item.log) return {id:food.id,foodId:food.id};
          const entry = await createEntry(user,{...item.log,foodId:food.id,bookingId:item.requestId},
            {value:item.log.quantity,unit:item.food.unit,baseAmountPerUnit:1,estimated:item.log.estimated??false});
          return {id:entry.id,foodId:food.id,entryId:entry.id};
        });
      case "log_nutrition":
        return changeNutrition(user, async () => {
          const food = await findFood(user, item.foodId);
          if (food.unit !== item.unit) throw new HttpError(400, "Quantity must use the food's recorded base unit.");
          return createEntry(user, { ...item, bookingId: item.requestId },
            { value: item.quantity, unit: item.unit, baseAmountPerUnit: 1, estimated: item.estimated ?? false });
        });
      case "correct_nutrition":
        return changeNutrition(user, async () => {
          const entry = await findEntry(user, item.id);
          const quantity = item.quantity ?? entry.quantity;
          const estimate = item.estimated ?? (quantity === entry.quantity && entry.quantityStatus === "Geschätzt");
          const recorded: LoggedQuantity | undefined = item.quantity !== undefined && quantity !== null && (entry.unit === "g" || entry.unit === "ml")
            ? { value: quantity, unit: entry.unit, baseAmountPerUnit: 1, estimated: estimate }
            : item.estimated !== undefined && entry.loggedQuantity
              ? { ...entry.loggedQuantity, estimated: item.estimated }
              : undefined;
          return editEntry(user, item.id, item, recorded);
        });
      case "log_weight":return createWeight(user,{...item,booking:item.requestId,rejectImportedDuplicate:true});
      case "correct_weight":return updateWeight(user,item.id,item);
      case "log_body":return createBodyRow(user,{...item,booking:item.requestId});
      case "correct_body":return updateBodyRow(user,item.id,item);
      case "save_goal":return saveGoal(user,{...item,booking:item.requestId},item.id);
    }
  });
  recordsChanged(user);
  return {id:result.id,...("foodId" in result && item.action === "create_food" ? {foodId:result.foodId} : {}),...("entryId" in result && item.action === "create_food" ? {entryId:result.entryId} : {})};
}

export const commandSchema={Name:"title",Arguments:"rich_text",Submitted:"checkbox",Result:"rich_text"} as const;
type CommandConnection={token_sealed:string;parent_id:string;command_source_id:string|null;command_database_id:string|null;command_enabled:boolean;command_namespace:string|null;command_error:string|null};
export async function commandConnection(user:string){
  return (await postgresConnection().query<CommandConnection>("SELECT token_sealed,parent_id,command_source_id,command_database_id,command_enabled,command_namespace,command_error FROM core.notion_connections WHERE user_id=$1",[user])).rows[0];
}
export async function commandPoll(user:string){
  const c=await commandConnection(user);
  if(!c?.command_enabled||!c.command_source_id||!c.command_database_id)return;
  if(process.env.DACHO_NOTION_ADAPTER_ENABLED!=="true"||process.env.DACHO_NOTION_COMMANDS_ENABLED!=="true")return;
  await assertNotionAccount(user);
  const client=await notionClientFor(user,unseal(user,"notion-adapter",c.token_sealed));
  await client.assertDatabaseParent(c.command_database_id,c.parent_id);
  await client.assertProperties(c.command_source_id,c.command_database_id,commandSchema);
  const data=await client.request("POST","/data_sources/"+c.command_source_id+"/query",{
    page_size:10,filter:{property:"Submitted",checkbox:{equals:true}}
  });
  if(!Array.isArray(data.results)||data.results.length>10)throw new HttpError(502,"Invalid command inbox response.");
  for(const raw of data.results){
    if(!(await commandConnection(user))?.command_enabled)break;
    const p=record(raw);
    if(p.object!=="page"||notionId(record(p.parent).data_source_id)!==c.command_source_id)throw new HttpError(409,"Unexpected command page parent.");
    const pageId=notionId(p.id);
    const latest=await client.pageInSource(pageId,c.command_source_id);
    if(latest.in_trash===true||latest.archived===true)continue;
    const props=record(latest.properties);
    if(record(props.Submitted).checkbox!==true)continue;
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
    await assertNotionAccount(user);
    const beforeAck=await client.pageInSource(pageId,c.command_source_id);
    if(beforeAck.in_trash===true||beforeAck.archived===true)continue;
    const current=record(beforeAck.properties);
    if(record(current.Submitted).checkbox!==true||textValue(record(current.Arguments).rich_text)!==args)continue;
    await client.request("PATCH","/pages/"+pageId,{properties:{Submitted:{checkbox:false},Result:{rich_text:richText(message)}}});
  }
}
