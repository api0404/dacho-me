import { createHash } from "node:crypto";
import { postgresConnection } from "../../shared/postgres.js";
import { HttpError } from "../../shared/errors.js";
import { assertNotionAccount } from "./authorization.js";
import { NotionClient, record, richText, textValue } from "./remote.js";

export type Trigger = "Webhook" | "Polling" | "Manual";
export type Observation = { readOnly?:boolean; replay?:boolean };
export const diagnosticSchema = {
  Status:"select",Action:"rich_text","Request ID":"rich_text","Created at":"created_time",
  "Processed at":"date","Execution ms":"number",Trigger:"select",Attempts:"number",
  "Result bytes":"number","Error code":"number",Replay:"checkbox"
} as const;
const hash=(value:string)=>createHash("sha256").update(value).digest("hex");
export function commandMetadata(args:string){
  try{
    const v=JSON.parse(args);
    return {action:typeof v?.action==="string"&&/^[a-z][a-z0-9_]{0,80}$/.test(v.action)?v.action as string:null,
      requestId:typeof v?.requestId==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v.requestId)?v.requestId as string:null};
  }catch{return {action:null,requestId:null};}
}
export function outcome(message:string){
  const v=JSON.parse(message);
  if(v.status!=="success")return "Error";
  return Array.isArray(v.data?.results)&&v.data.results.some((item:unknown)=>!!item&&typeof item==="object"&&(item as {ok?:boolean}).ok===false)?"Partial":"Success";
}
type Attempt={user:string;sourceId:string;pageId:string;args:string;trigger:Trigger;startedAt:Date;executionMs:number;observation:Observation;message?:string;errorCode?:number};
export async function recordAttempt(a:Attempt){
  const {action,requestId}=commandMetadata(a.args),status=a.message===undefined?"Transport error":outcome(a.message);
  const bytes=a.message===undefined?null:Buffer.byteLength(a.message,"utf8"),argsHash=hash(a.args);
  let id:string|null=null,attempts:number|null=null;
  try{
    const db=postgresConnection();
    const result=await db.query<{id:string}>(`INSERT INTO core.notion_command_attempts
      (user_id,source_id,page_id,request_id,action,args_hash,result_hash,trigger,started_at,execution_ms,read_only,replay,status,error_code,result_bytes)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`,
      [a.user,a.sourceId,a.pageId,requestId,action,argsHash,a.message===undefined?null:hash(a.message),a.trigger,a.startedAt,a.executionMs,a.observation.readOnly??null,a.observation.replay===true,status,a.errorCode??null,bytes]);
    id=result.rows[0].id;
    const count=await db.query<{count:number}>(`SELECT count(*)::integer AS count FROM core.notion_command_attempts
      WHERE user_id=$1 AND source_id=$2 AND page_id=$3 AND args_hash=$4`,[a.user,a.sourceId,a.pageId,argsHash]);
    attempts=count.rows[0].count;
  }catch{console.warn("Notion command diagnostics could not be recorded.");}
  return {id,attempts,action,requestId,status,bytes,processedAt:new Date(),executionMs:a.executionMs,trigger:a.trigger,replay:a.observation.replay===true,errorCode:a.errorCode??null};
}
export function diagnosticProperties(props:Record<string,unknown>,a:Awaited<ReturnType<typeof recordAttempt>>){
  const values:Record<string,unknown>={Status:{select:{name:a.status}},Action:{rich_text:richText(a.action??"")},
    "Request ID":{rich_text:richText(a.requestId??"")},"Processed at":{date:{start:a.processedAt.toISOString()}},
    "Execution ms":{number:a.executionMs},Trigger:{select:{name:a.trigger}},Attempts:{number:a.attempts},
    "Result bytes":{number:a.bytes},"Error code":{number:a.errorCode},Replay:{checkbox:a.replay}};
  return Object.fromEntries(Object.entries(values).filter(([name])=>props[name]&&record(props[name]).type===diagnosticSchema[name as keyof typeof diagnosticSchema]));
}
export async function acknowledgeAttempt(user:string,id:string|null,ms:number){
  if(!id)return;
  try{await postgresConnection().query("UPDATE core.notion_command_attempts SET acknowledged_at=now(),ack_ms=$3 WHERE user_id=$1 AND id=$2",[user,id,ms]);}
  catch{console.warn("Notion acknowledgement diagnostics could not be recorded.");}
}
export async function diagnostics(user:string){
  const db=postgresConnection();
  const {rows:[connection]}=await db.query(`SELECT command_last_poll_at AS "lastPoll",command_last_webhook_at AS "lastWebhook",command_next_at AS "nextPoll",
    retry_not_before AS "retryNotBefore",command_rate_limits::float8 AS "rateLimits",command_retention_read_days AS "readDays",
    command_retention_write_days AS "writeDays",command_retention_error_days AS "errorDays" FROM core.notion_connections WHERE user_id=$1`,[user]);
  if(!connection)throw new HttpError(409,"Connect Notion first.");
  const metrics=`count(*)::integer AS attempts,
    count(*) FILTER(WHERE acknowledged_at IS NOT NULL AND status='Success')::integer AS success,
    count(*) FILTER(WHERE acknowledged_at IS NOT NULL AND status='Partial')::integer AS partial,
    count(*) FILTER(WHERE status IN ('Error','Transport error') OR acknowledged_at IS NULL)::integer AS errors,
    count(*) FILTER(WHERE replay)::integer AS replays,count(*) FILTER(WHERE trigger='Webhook')::integer AS webhooks,
    percentile_cont(0.5) WITHIN GROUP(ORDER BY execution_ms) AS p50,
    percentile_cont(0.95) WITHIN GROUP(ORDER BY execution_ms) AS p95,
    percentile_cont(0.99) WITHIN GROUP(ORDER BY execution_ms) AS p99,
    percentile_cont(0.5) WITHIN GROUP(ORDER BY ack_ms) AS "ackP50"`;
  const where=" WHERE user_id=$1 AND started_at>=now()-interval '7 days'";
  const {rows:[summary]}=await db.query("SELECT "+metrics+" FROM core.notion_command_attempts"+where,[user]);
  const {rows:tools}=await db.query("SELECT coalesce(action,'Invalid command') AS action,"+metrics+" FROM core.notion_command_attempts"+where+" GROUP BY core.notion_command_attempts.action ORDER BY attempts DESC,action LIMIT 40",[user]);
  const {rows:daily}=await db.query("SELECT to_char(started_at AT TIME ZONE 'UTC','YYYY-MM-DD') AS day,"+metrics+" FROM core.notion_command_attempts"+where+" GROUP BY day ORDER BY day",[user]);
  return {connection,summary,tools,daily};
}
export async function saveRetention(user:string,body:Record<string,unknown>){
  const days=(key:string)=>{const v=body[key];if(typeof v!=="number"||!Number.isInteger(v)||v<1||v>365)throw new HttpError(400,"Retention must be 1–365 days.");return v;};
  if(typeof body.enabled!=="boolean")throw new HttpError(400,"Specify retention enabled.");
  if(body.enabled&&body.confirm!==true)throw new HttpError(400,"Confirm automatic trash of completed command pages.");
  const values=body.enabled?[days("readDays"),days("writeDays"),days("errorDays")]:[null,null,null];
  await postgresConnection().query(`UPDATE core.notion_connections SET command_retention_read_days=$2,command_retention_write_days=$3,
    command_retention_error_days=$4,command_cleanup_next_at=now() WHERE user_id=$1`,[user,...values]);
  return diagnostics(user);
}
// Only acknowledged, unchanged rows observed by this release are eligible.
export async function cleanupCommands(user:string,client:NotionClient,source:string,database:string,parent:string){
  const db=postgresConnection();
  const {rows:[p]}=await db.query<{r:number|null;w:number|null;e:number|null;due:boolean}>(`SELECT command_retention_read_days AS r,
    command_retention_write_days AS w,command_retention_error_days AS e,command_cleanup_next_at<=now() AS due
    FROM core.notion_connections WHERE user_id=$1 AND command_source_id=$2 AND command_enabled`,[user,source]);
  if(!p?.due)return;
  if(p.r!==null&&p.w!==null&&p.e!==null){
    await client.assertDatabaseParent(database,parent);
    const {rows}=await db.query<{id:string;page_id:string;args_hash:string;result_hash:string}>(`SELECT id,page_id,args_hash,result_hash FROM (
      SELECT DISTINCT ON(page_id) * FROM core.notion_command_attempts WHERE user_id=$1 AND source_id=$2 ORDER BY page_id,id DESC
      ) latest WHERE acknowledged_at IS NOT NULL AND trashed_at IS NULL AND result_hash IS NOT NULL
      AND acknowledged_at < now()-make_interval(days=>CASE WHEN status<>'Success' THEN $5 WHEN read_only IS TRUE THEN $3 ELSE $4 END)
      ORDER BY acknowledged_at LIMIT 10`,[user,source,p.r,p.w,p.e]);
    for(const row of rows){
      await assertNotionAccount(user);
      const page=await client.pageInSource(row.page_id,source).catch(error=>{if(error instanceof HttpError&&error.status===409)return null;throw error;});
      if(!page||page.in_trash===true||page.archived===true){
        await db.query("UPDATE core.notion_command_attempts SET trashed_at=now() WHERE user_id=$1 AND id=$2",[user,row.id]);continue;
      }
      const props=record(page.properties);
      if(record(props.Submitted).checkbox!==false||hash(textValue(record(props.Arguments).rich_text))!==row.args_hash||
        hash(textValue(record(props.Result).rich_text))!==row.result_hash)continue;
      await client.request("PATCH","/pages/"+row.page_id,{in_trash:true});
      await db.query("UPDATE core.notion_command_attempts SET trashed_at=now() WHERE user_id=$1 AND id=$2",[user,row.id]);
    }
  }
  await db.query("DELETE FROM core.notion_command_attempts WHERE user_id=$1 AND started_at<now()-interval '365 days'",[user]);
  await db.query("UPDATE core.notion_connections SET command_cleanup_next_at=now()+interval '1 day' WHERE user_id=$1",[user]);
}
