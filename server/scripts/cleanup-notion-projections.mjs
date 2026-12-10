import { pathToFileURL } from "node:url";
import { NotionClient, notionId, record, textValue } from "../dist/src/domains/notion/remote.js";
import { unseal } from "../dist/src/shared/credential-seal.js";
import { postgresPool, closePostgres } from "../dist/src/shared/postgres.js";

// This is an offline operator tool, never a worker or browser endpoint.
const titles = {
  nutrition_days:"Nutrition days", nutrition_entries:"Nutrition entries", foods:"Foods",
  weight:"Weight", body:"Body measurements", training_sessions:"Training sessions",
  training_sets:"Training sets", goals:"Goals", milestones:"Milestones",
  places_daily:"Places daily summary (sensitive)", training_plan:"Training plan",
  movement_hourly:"Movement hourly", places_by_zone:"Places by zone and day (sensitive)",
  gym_occupancy:"Gym occupancy hourly observations", movement:"Movement",
};
const stop = message => { throw new Error(message); };
const same = (a,b) => !!a && !!b && notionId(a)===notionId(b);
function verifyDatabase(remote,row) {
  const title=titles[row.kind];
  if(!title||remote.object!=="database"||!same(remote.id,row.database_id)||
      !same(record(remote.parent).page_id,row.parent_id)||
      textValue(remote.title)!=="dacho.me — "+title+" ("+String(row.namespace).slice(0,8)+")"||
      !Array.isArray(remote.data_sources)||remote.data_sources.length!==1||
      !same(record(remote.data_sources[0]).id,row.source_id))
    stop("Database identity, parent, title or source changed; manual review required.");
}
export async function inspectRetired(client,row,apply=false) {
  if(!row.database_id||!row.source_id)stop("Unresolved provisioning; review the old database manually.");
  const database=notionId(row.database_id),source=notionId(row.source_id);
  if(same(database,row.command_database_id)||same(source,row.command_source_id)||
     same(database,row.parent_id)||String(row.namespace)===String(row.command_namespace))
    stop("Protected command inbox or parent identity.");
  const remote=await client.request("GET","/databases/"+database);
  verifyDatabase(remote,row);
  if(remote.in_trash===true||remote.archived===true)return {status:"already-trashed",rows:null};
  await client.assertProperties(source,database,{"Record key":"rich_text","Canonical ID":"rich_text","Schema version":"number"});
  let count=0,cursor;const cursors=new Set(),ids=new Set(),keys=new Set();
  const prefix="dacho:"+row.namespace+":";
  // No filter: any unrelated/manual row blocks trashing the entire database.
  for(let page=0;page<100;page++){
    const response=await client.request("POST","/data_sources/"+source+"/query",{page_size:100,...(cursor?{start_cursor:cursor}:{})});
    if(!Array.isArray(response.results))stop("Invalid row listing.");
    for(const raw of response.results){
      const p=record(raw),props=record(p.properties),key=textValue(record(props["Record key"]).rich_text),id=notionId(p.id);
      if(p.object!=="page"||!same(record(p.parent).data_source_id,source)||!key.startsWith(prefix)||keys.has(key)||ids.has(id))
        stop("Unexpected, unrelated or duplicate row; manual review required.");
      keys.add(key);ids.add(id);count++;
    }
    if(response.has_more===false){
      if(!apply)return {status:"would-trash",rows:count};
      const current=await client.request("GET","/databases/"+database);
      verifyDatabase(current,row);
      if(current.in_trash===true||current.archived===true)return {status:"already-trashed",rows:count};
      const result=await client.request("PATCH","/databases/"+database,{in_trash:true});
      verifyDatabase(result,row);
      if(result.in_trash!==true&&result.archived!==true)stop("Trash operation unconfirmed; retry or review manually.");
      return {status:"trashed",rows:count};
    }
    if(response.has_more!==true||typeof response.next_cursor!=="string"||!response.next_cursor||cursors.has(response.next_cursor))stop("Invalid pagination.");
    cursor=response.next_cursor;cursors.add(cursor);
  }
  stop("Database exceeds cleanup scan limit; manual review required.");
}

async function main(){
  const args=process.argv.slice(2);
  if(args.includes("--help")){console.log("Usage: npm run cleanup:notion-projections -- --user ACCOUNT_ID [--apply]\nDry run by default. Stop the application before applying. Uses the existing database and credential environment.");return;}
  const idx=args.indexOf("--user"),user=args[idx+1],apply=args.includes("--apply");
  if(idx<0||!user||user.startsWith("--")||args.some((a,i)=>i!==idx+1&&!["--user","--apply"].includes(a)))stop("Specify exactly one account using --user ACCOUNT_ID; optionally --apply.");
  const pool=postgresPool(),guard=await pool.connect();
  let locked=false,failures=0;
  try{
    // Same exclusive account guard as connection/command management.
    const result=await guard.query("SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS locked",["notion:"+user]);
    if(!result.rows[0].locked)stop("Account has an active Notion operation; stop the app before cleanup.");
    locked=true;
    const rows=(await guard.query("SELECT r.*,c.token_sealed,c.parent_id,c.command_database_id,c.command_source_id,c.command_namespace FROM core.notion_retired_databases r JOIN core.notion_connections c USING(user_id) WHERE r.user_id=$1 ORDER BY r.kind",[user])).rows;
    if(!rows.length){console.log("No tracked retired databases for this account.");return;}
    const client=new NotionClient(unseal(user,"notion-adapter",rows[0].token_sealed));
    for(const row of rows){
      try{
        const result=await inspectRetired(client,row,apply);
        if(apply)await guard.query("DELETE FROM core.notion_retired_databases WHERE user_id=$1 AND kind=$2 AND namespace=$3",[user,row.kind,row.namespace]);
        console.log(JSON.stringify({kind:row.kind,databaseId:row.database_id,...result}));
      }catch(error){failures++;console.error(JSON.stringify({kind:row.kind,databaseId:row.database_id,status:"review-required",message:error instanceof Error?error.message:"Unknown error"}));if(error?.retryAfterSeconds)break;}
    }
    if(failures)process.exitCode=1;
  }finally{
    try{if(locked)await guard.query("SELECT pg_advisory_unlock(hashtextextended($1,0))",["notion:"+user]);}
    finally{guard.release();await closePostgres();}
  }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
  main().catch(error=>{console.error(error instanceof Error?error.message:"Cleanup failed");process.exitCode=1;});
