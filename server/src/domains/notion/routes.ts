import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { requireBrowser } from "../identity/authorization.js";
import { assertNotionAccount, notionGrants } from "./authorization.js";
import { postgresConnection } from "../../shared/postgres.js";
import { seal, unseal } from "../../shared/credential-seal.js";
import { notionClientFor, notionLock } from "./locks.js";
import { commandConnection, commandPoll, commandSchema } from "./commands.js";
import { ensureNotionGuide } from "./guide.js";
import { webhookSource } from "./webhooks.js";
import { HttpError } from "../../shared/errors.js";
import { fingerprint } from "../../shared/intent.js";
import { object, today, shift } from "../../shared/calendar.js";
import { assertProjection, parseKind, projectionRange, projectionRows, projections, sensitiveProjection, maxProjectionDays, type Kind } from "./projections.js";
import { NotionClient, NotionThrottle, notionId, notionProperties, sameProperties, record, textValue } from "./remote.js";

type Connection = { token_sealed: string; parent_id: string };
type Projection = { kind: Kind; namespace: string; start_day: string; end_day: string;
  source_id: string | null; database_id: string | null; provision_pending: boolean; last_success: Date | null; last_error: string | null; automatic?:boolean; rolling_days?:number|null; cleanup_pending?:boolean };
const enabled = () => process.env.DACHO_NOTION_ADAPTER_ENABLED === "true";
function requireEnabled() {
  if (!enabled()) throw new HttpError(503, "Notion export is not enabled on this server.");
}
async function connection(user: string) {
  const c = (await postgresConnection().query<Connection>(
    "SELECT token_sealed,parent_id FROM core.notion_connections WHERE user_id=$1", [user])).rows[0];
  if (!c) throw new HttpError(409, "Connect Notion first.");
  return c;
}
async function projection(user: string, kind: Kind) {
  const p = (await postgresConnection().query<Projection>(`
    SELECT kind,namespace,start_day::text,end_day::text,source_id,database_id,provision_pending,last_success,last_error,automatic,rolling_days,cleanup_pending
    FROM core.notion_projections WHERE user_id=$1 AND kind=$2`, [user,kind])).rows[0];
  if (!p) throw new HttpError(404, "Projection not configured.");
  return p;
}
async function state(user: string) {
  const db = postgresConnection();
  const grants = await notionGrants(user);
  const rows = (await db.query<Projection>(`
    SELECT kind,namespace,start_day::text,end_day::text,source_id,database_id,provision_pending,last_success,last_error,automatic,rolling_days,cleanup_pending
    FROM core.notion_projections WHERE user_id=$1 ORDER BY kind`, [user])).rows;
  const connected = !!(await db.query("SELECT 1 FROM core.notion_connections WHERE user_id=$1", [user])).rowCount;
  const commands=await commandConnection(user);
  return { enabled: enabled(), connected, commandsAvailable:enabled()&&process.env.DACHO_NOTION_COMMANDS_ENABLED==="true", commands:{enabled:commands?.command_enabled??false,ready:!!commands?.command_source_id,pending:!!commands?.command_namespace&&!commands?.command_source_id,error:commands?.command_error??null},
    available: Object.entries(projections).filter(([,p]) => p.allowed(grants)).map(([kind,p]) => ({ kind, title:p.title })),
    projections: rows.map(p => ({ kind:p.kind, from:p.start_day, to:p.end_day, ready:!!p.source_id,
      automatic:p.automatic??false, rollingDays:p.rolling_days??null, cleanupPending:p.cleanup_pending??false, provisionPending:p.provision_pending, lastSuccess:p.last_success, lastError:p.last_error })) };
}

export async function syncProjection(user: string, kind: Kind, client: NotionClient, p: Projection) {
  if (!p.source_id || !p.database_id) throw new HttpError(409, "Provision the Notion source first.");
  const source = p.source_id;
  await assertProjection(user,kind);
  if(p.cleanup_pending)throw new HttpError(409,"Finish remote cleanup before syncing.");
  const end=p.rolling_days?today():p.end_day;
  const start=p.rolling_days?shift(end,1-p.rolling_days):p.start_day;
  const prefix = "dacho:" + p.namespace + ":";
  const parent = (await connection(user)).parent_id;
  await client.assertDatabaseParent(p.database_id,parent);
  await client.assertSchema(source,p.database_id,kind,parent);
  const remote = await client.list(source,prefix);
  const desired = await projectionRows(user,kind,start,end);
  const db = postgresConnection();
  const mappings = new Map((await db.query<{record_key:string;page_id:string|null}>(
    "SELECT record_key,page_id FROM core.notion_objects WHERE user_id=$1 AND kind=$2", [user,kind])).rows.map(r => [r.record_key,r.page_id]));
  const keys = new Set(desired.map(r => r.key));
  for (const key of remote.keys()) {
    if (!mappings.has(key.slice(prefix.length))) throw new HttpError(409, "Unmapped page has a managed record key. Review the destination.");
  }
  let changed = 0, remaining = 0;
  // A fixed remote mutation budget bounds requests; each subsequent sync reconciles afresh.
  const budget = 20;
  for (const r of desired) {
    const key = prefix + r.key;
    const existing = remote.get(key);
    const mapped = mappings.get(r.key);
    if (mapped && (!existing || existing.id !== mapped)) throw new HttpError(409, "A managed page moved, was deleted or its key changed. Repair the source before syncing.");
    if (!existing && mappings.has(r.key)) throw new HttpError(409, "An earlier page creation has an unknown outcome. Reconcile its managed record before retrying.");
    const properties = notionProperties(kind,key,r.name,r.fields);
    if (existing && sameProperties(existing.properties,properties)) {
      if (!mapped) throw new HttpError(409, "An earlier page creation requires repair before syncing.");
      continue;
    }
    if (existing && !mapped) throw new HttpError(409, "An earlier page creation requires repair before syncing.");
    if (changed >= budget) { remaining++; continue; }
    await client.assertDatabaseParent(p.database_id, parent);
    if (existing) {
      const current = await client.managedPage(existing.id, source, key);
      if (current.in_trash === true || current.archived === true) throw new HttpError(409, "A managed page was trashed.");
      await assertProjection(user, kind);
      await client.request("PATCH", "/pages/" + existing.id, { properties });
    } else {
      await assertProjection(user, kind);
      await db.query("INSERT INTO core.notion_objects(user_id,kind,record_key) VALUES($1,$2,$3)", [user,kind,r.key]);
      let page;
      try {
        page = await client.request("POST", "/pages", { parent:{type:"data_source_id",data_source_id:source}, properties });
      } catch (error) {
        if (error instanceof NotionThrottle)
          await db.query("DELETE FROM core.notion_objects WHERE user_id=$1 AND kind=$2 AND record_key=$3 AND page_id IS NULL",
            [user,kind,r.key]);
        throw error;
      }
      if (page.object !== "page" || record(page.parent).data_source_id !== source ||
          textValue(record(record(page.properties)["Record key"]).rich_text) !== key)
        throw new HttpError(409, "Notion returned an unexpected managed page. Repair before syncing.");
      await db.query("UPDATE core.notion_objects SET page_id=$4 WHERE user_id=$1 AND kind=$2 AND record_key=$3",
        [user,kind,r.key,notionId(page.id)]);
    }
    changed++;
  }
  for (const [key,id] of mappings) {
    if (keys.has(key)) continue;
    const remoteKey = prefix + key;
    const existing = remote.get(remoteKey);
    if (!id || (existing && existing.id !== id)) throw new HttpError(409, "A removed record requires manual Notion reconciliation.");
    if (changed >= budget) { remaining++; continue; }
    await client.assertDatabaseParent(p.database_id,parent);
    const current = await client.managedPage(id, source, remoteKey);
    await assertProjection(user,kind);
    if (current.in_trash !== true && current.archived !== true) {
      if (!existing) throw new HttpError(409, "A removed record requires manual Notion reconciliation.");
      await client.request("PATCH", "/pages/" + id, { in_trash:true });
    }
    await db.query("DELETE FROM core.notion_objects WHERE user_id=$1 AND kind=$2 AND record_key=$3", [user,kind,key]);
    changed++;
  }
  if (!remaining) {
    const current = await projectionRows(user,kind,start,end);
    if (fingerprint(current) !== fingerprint(desired)) remaining = 1;
  }
  return { changed, remaining, total:desired.length };
}

export async function registerNotionRoutes(app: FastifyInstance) {
  app.addHook("onRequest", async request => {
    if (request.hostname !== "app.dacho.me") throw new HttpError(404, "Not found.");
    await requireBrowser(request);
    await assertNotionAccount(request.principal!.id);
  });
  app.get("/notion-adapter", request => state(request.principal!.id));
  app.post("/notion-adapter/connect", async request => {
    requireEnabled();
    const user = request.principal!.id, body = object(request.body);
    const token = body.token;
    if (typeof token !== "string" || token.length < 20 || token.length > 512 || /\s/.test(token))
      throw new HttpError(400, "Enter a valid Notion integration token.");
    const parent = notionId(body.parentId);
    if (body.consent !== true) throw new HttpError(400, "Explicit export consent is required.");
    return notionLock(user, async () => {
      if ((await state(user)).connected) throw new HttpError(409, "Disconnect the existing integration first.");
      const remote = new NotionClient(token);
      const page = await remote.request("GET","/pages/"+parent);
      if (notionId(page.id)!==parent || page.object!=="page" || page.in_trash === true || page.archived === true)
        throw new HttpError(400,"Notion parent page is unavailable.");
      await assertNotionAccount(user);
      await postgresConnection().query("INSERT INTO core.notion_connections(user_id,token_sealed,parent_id) VALUES($1,$2,$3)",
        [user,seal(user,"notion-adapter",token),parent]);
      // Documentation is useful but must not prevent connecting or exporting.
      // An uncertain outcome is reconciled only on an explicit guide retry.
      let guide: { pageId: string; created: boolean } | null = null;
      let guideError: string | null = null;
      try {
        guide = await ensureNotionGuide(await notionClientFor(user,token),parent);
      } catch {
        guideError = "LLM guide could not be confirmed. Review Notion and use Ensure LLM guide to retry.";
      }
      return { ...await state(user), guide, guideError };
    });
  });
  app.post("/notion-adapter/guide", async request => {
    requireEnabled();
    const user = request.principal!.id;
    return notionLock(user,async () => {
      await assertNotionAccount(user);
      const c = await connection(user);
      const guide = await ensureNotionGuide(await notionClientFor(user,unseal(user,"notion-adapter",c.token_sealed)),c.parent_id);
      return { ...await state(user), guide, guideError: null };
    });
  });
  app.delete("/notion-adapter/connect", request => {
    const user = request.principal!.id;
    return notionLock(user,async () => {
      // Remote copies are not silently deleted. User must remove them in Notion.
      await postgresConnection().query("DELETE FROM core.notion_connections WHERE user_id=$1",[user]);
      return state(user);
    });
  });
  app.post("/notion-adapter/preview", async request => {
    requireEnabled();
    const user = request.principal!.id, body = object(request.body), kind = parseKind(body.kind);
    const {from,to} = projectionRange(body.from,body.to);
    return { count:(await projectionRows(user,kind,from,to)).length, fields:Object.keys(projections[kind].fields) };
  });
  app.post("/notion-adapter/provision", async request => {
    requireEnabled();
    const user = request.principal!.id, body = object(request.body), kind = parseKind(body.kind);
    const {from,to} = projectionRange(body.from,body.to);
    if (body.consent !== true || (sensitiveProjection(kind)&&body.sensitiveConsent!==true)) throw new HttpError(400,"Confirm this projection's external export and separate Places consent.");
    const rolling = body.rollingDays ?? null;
    if (rolling !== null && (typeof rolling !== "number" || !Number.isInteger(rolling) || rolling < 1 ||
        rolling > maxProjectionDays(kind) || to !== today() || from !== shift(to, 1 - rolling)))
      throw new HttpError(400, "Invalid rolling window; refresh the preview.");
    if (body.automatic !== undefined && typeof body.automatic !== "boolean") throw new HttpError(400, "Specify automatic sync.");
    const automatic = body.automatic === true;
    return notionLock(user,async () => {
      await assertProjection(user,kind);
      await projectionRows(user,kind,from,to);
      const c = await connection(user), namespace = randomUUID();
      const client = await notionClientFor(user,unseal(user,"notion-adapter",c.token_sealed));
      const db = postgresConnection();
      const result = await db.query(`INSERT INTO core.notion_projections(user_id,kind,namespace,start_day,end_day,provision_pending)
        VALUES($1,$2,$3,$4,$5,true) ON CONFLICT(user_id,kind) DO NOTHING`, [user,kind,namespace,from,to]);
      if (!result.rowCount) throw new HttpError(409,"This projection already exists or its provisioning outcome is unknown.");
      try {
        const {database,source} = await client.provision(c.parent_id,kind,namespace);
        await db.query(`UPDATE core.notion_projections SET source_id=$3,database_id=$4,provision_pending=false,
          rolling_days=$5,automatic=$6,next_sync_at=now()+CASE WHEN $6 THEN interval '2 minutes' ELSE interval '0 seconds' END
          WHERE user_id=$1 AND kind=$2`, [user,kind,source,database,rolling,automatic]);
        return state(user);
      } catch (error) {
        if (error instanceof NotionThrottle) {
          await db.query("DELETE FROM core.notion_projections WHERE user_id=$1 AND kind=$2 AND provision_pending", [user,kind]);
          throw error;
        }
        await db.query("UPDATE core.notion_projections SET last_error='Provisioning requires review' WHERE user_id=$1 AND kind=$2",[user,kind]);
        throw new HttpError(502,"Provisioning outcome unknown. Review Notion before reconnecting.");
      }
    });
  });
  app.post("/notion-adapter/sync", async request => {
    requireEnabled();
    const user=request.principal!.id,kind=parseKind(object(request.body).kind);
    return notionLock(user,()=>runProjection(user,kind));
  });
  app.post("/notion-adapter/automatic",async request=>{
    requireEnabled();
    const user=request.principal!.id,body=object(request.body),kind=parseKind(body.kind);
    if(typeof body.enabled!=="boolean")throw new HttpError(400,"Specify enabled.");
    return notionLock(user,async()=>{
      if(body.enabled)await assertProjection(user,kind);
      const p=await projection(user,kind);
      if(body.enabled&&(!p.source_id||!p.database_id))throw new HttpError(409,"Provision the Notion source first.");
      if(body.enabled&&p.cleanup_pending)throw new HttpError(409,"Finish cleanup first.");
      await postgresConnection().query("UPDATE core.notion_projections SET automatic=$3,next_sync_at=now() WHERE user_id=$1 AND kind=$2",[user,kind,body.enabled]);
      return state(user);
    });
  });
  app.post("/notion-adapter/range",async request=>{
    requireEnabled();
    const user=request.principal!.id,body=object(request.body),kind=parseKind(body.kind);
    const {from,to}=projectionRange(body.from,body.to);
    if(body.consent!==true||(sensitiveProjection(kind)&&body.sensitiveConsent!==true))throw new HttpError(400,"Confirm changed export coverage.");
    return notionLock(user,async()=>{
      const p=await projection(user,kind);
      if(p.cleanup_pending)throw new HttpError(409,"Finish cleanup first.");
      const rolling=body.rollingDays===undefined||body.rollingDays===null?null:body.rollingDays;
      if(rolling!==null&&(typeof rolling!=="number"||!Number.isInteger(rolling)||rolling<1||rolling>maxProjectionDays(kind)))throw new HttpError(400,"Invalid rolling window.");
      await projectionRows(user,kind,rolling?shift(today(),1-rolling):from,rolling?today():to);
      await postgresConnection().query("UPDATE core.notion_projections SET start_day=$3,end_day=$4,rolling_days=$5,next_sync_at=now() WHERE user_id=$1 AND kind=$2",[user,kind,from,to,rolling]);
      return state(user);
    });
  });
  app.post("/notion-adapter/rotate",async request=>{
    requireEnabled();
    const user=request.principal!.id,token=object(request.body).token;
    if(typeof token!=="string"||token.length<20||token.length>512||/\s/.test(token))throw new HttpError(400,"Invalid integration token.");
    return notionLock(user,async()=>{
      const c=await connection(user), client=new NotionClient(token);
      const page=await client.request("GET","/pages/"+c.parent_id);
      if(notionId(page.id)!==c.parent_id||page.object!=="page"||page.in_trash===true||page.archived===true)throw new HttpError(400,"Parent unavailable.");
      await postgresConnection().query("UPDATE core.notion_connections SET token_sealed=$2 WHERE user_id=$1",[user,seal(user,"notion-adapter",token)]);
      return state(user);
    });
  });
  app.post("/notion-adapter/repair",async request=>{
    requireEnabled();
    const user=request.principal!.id,body=object(request.body),kind=parseKind(body.kind);
    if(body.confirm!==true)throw new HttpError(400,"Confirm repair.");
    return notionLock(user,async()=>{
      const c=await connection(user),p=await projection(user,kind),client=await notionClientFor(user,unseal(user,"notion-adapter",c.token_sealed));
      const db=postgresConnection();
      if(p.provision_pending&&!p.source_id){
        await assertProjection(user,kind);
        const database=notionId(body.databaseId),source=notionId(body.sourceId);
        await client.assertDatabaseParent(database,c.parent_id);
        const remote=await client.request("GET","/databases/"+database);
        if(textValue(remote.title)!=="dacho.me — "+projections[kind].title+" ("+p.namespace.slice(0,8)+")")throw new HttpError(409,"Managed database title does not match.");
        await client.assertSchema(source,database,kind,c.parent_id);
        await db.query("UPDATE core.notion_projections SET database_id=$3,source_id=$4,provision_pending=false,last_error=NULL,next_sync_at=now() WHERE user_id=$1 AND kind=$2",[user,kind,database,source]);
      }else{
        if(!p.source_id||!p.database_id)throw new HttpError(409,"No source to repair.");
        await client.assertDatabaseParent(p.database_id,c.parent_id);
        await client.assertSchema(p.source_id,p.database_id,kind,c.parent_id);
        const pages=await client.list(p.source_id,"dacho:"+p.namespace+":");
        const rows=(await db.query<{record_key:string;page_id:string|null}>("SELECT record_key,page_id FROM core.notion_objects WHERE user_id=$1 AND kind=$2",[user,kind])).rows;
        let checked = 0, unresolved = 0;
        for(const row of rows){
          const remote=pages.get("dacho:"+p.namespace+":"+row.record_key);
          const key = "dacho:" + p.namespace + ":" + row.record_key;
          if (remote && row.page_id === remote.id) continue;
          if (checked >= 20) { unresolved++; continue; }
          checked++;
          if (!row.page_id && remote) {
            const page = await client.managedPage(remote.id, p.source_id, key);
            if (page.in_trash === true || page.archived === true) { unresolved++; continue; }
            await db.query("UPDATE core.notion_objects SET page_id=$4 WHERE user_id=$1 AND kind=$2 AND record_key=$3",
              [user,kind,row.record_key,remote.id]);
          } else if (row.page_id && !remote) {
            const page = await client.managedPage(row.page_id, p.source_id, key);
            if (page.in_trash === true || page.archived === true)
              await db.query("DELETE FROM core.notion_objects WHERE user_id=$1 AND kind=$2 AND record_key=$3",[user,kind,row.record_key]);
            else unresolved++;
          } else unresolved++;
        }
        if (unresolved) throw new HttpError(409, "Some managed pages still require review. Resolve them before syncing.");
        await db.query("UPDATE core.notion_projections SET next_sync_at=now(),last_error=NULL WHERE user_id=$1 AND kind=$2",[user,kind]);
      }
      return state(user);
    });
  });
  app.post("/notion-adapter/cleanup",async request=>{
    requireEnabled();
    const user=request.principal!.id,body=object(request.body),kind=parseKind(body.kind);
    if(body.confirm!==true)throw new HttpError(400,"Confirm remote cleanup.");
    return notionLock(user,async()=>{
      const c=await connection(user),p=await projection(user,kind),db=postgresConnection();
      if(!p.source_id||!p.database_id)throw new HttpError(409,"Repair provisioning first.");
      await db.query("UPDATE core.notion_projections SET automatic=false,cleanup_pending=true WHERE user_id=$1 AND kind=$2",[user,kind]);
      const client=await notionClientFor(user,unseal(user,"notion-adapter",c.token_sealed));
      await client.assertDatabaseParent(p.database_id,c.parent_id);
      await client.assertSchema(p.source_id,p.database_id,kind);
      const pages=await client.list(p.source_id,"dacho:"+p.namespace+":");
      const mappings=(await db.query<{record_key:string;page_id:string|null}>("SELECT record_key,page_id FROM core.notion_objects WHERE user_id=$1 AND kind=$2",[user,kind])).rows;
      for(const row of mappings.slice(0,20)){
        const remote=pages.get("dacho:"+p.namespace+":"+row.record_key);
        if (!row.page_id || (remote && remote.id !== row.page_id)) throw new HttpError(409, "Uncertain remote identity; repair first.");
        await client.assertDatabaseParent(p.database_id,c.parent_id);
        const current = await client.managedPage(row.page_id,p.source_id,"dacho:"+p.namespace+":"+row.record_key);
        await assertNotionAccount(user);
        if (current.in_trash !== true && current.archived !== true) {
          if (!remote) throw new HttpError(409, "Uncertain remote identity; repair first.");
          await client.request("PATCH","/pages/"+row.page_id,{in_trash:true});
        }
        await db.query("DELETE FROM core.notion_objects WHERE user_id=$1 AND kind=$2 AND record_key=$3",[user,kind,row.record_key]);
      }
      const remaining=Math.max(0,mappings.length-20);
      if(!remaining)await db.query("DELETE FROM core.notion_projections WHERE user_id=$1 AND kind=$2",[user,kind]);
      return {remaining};
    });
  });
  app.post("/notion-adapter/commands/repair",async request=>{
    requireEnabled();
    const user=request.principal!.id,body=object(request.body);
    if(body.confirm!==true)throw new HttpError(400,"Confirm command inbox repair.");
    return notionLock(user,async()=>{
      const c=await commandConnection(user);
      if(!c||!c.command_namespace||c.command_source_id)throw new HttpError(409,"No pending command inbox.");
      const database=notionId(body.databaseId),source=notionId(body.sourceId);
      const client=await notionClientFor(user,unseal(user,"notion-adapter",c.token_sealed));
      await client.assertDatabaseParent(database,c.parent_id);
      const remote=await client.request("GET","/databases/"+database);
      if(textValue(remote.title)!=="dacho.me — Command Inbox ("+c.command_namespace.slice(0,8)+")")throw new HttpError(409,"Inbox title does not match.");
      await client.assertProperties(source,database,commandSchema);
      await postgresConnection().query("UPDATE core.notion_connections SET command_database_id=$2,command_source_id=$3,command_pending=false,command_enabled=false WHERE user_id=$1",[user,database,source]);
      return state(user);
    });
  });
  app.post("/notion-adapter/commands",async request=>{
    const user=request.principal!.id,body=object(request.body);
    if(typeof body.enabled!=="boolean")throw new HttpError(400,"Specify enabled.");
    return notionLock(user,async()=>{
      const db=postgresConnection();
      if(!body.enabled){await db.query("UPDATE core.notion_connections SET command_enabled=false WHERE user_id=$1",[user]);return state(user);}
      requireEnabled();
      if(process.env.DACHO_NOTION_COMMANDS_ENABLED!=="true"||body.consent!==true)throw new HttpError(403,"Command processing requires separate server and account consent.");
      const c=await connection(user), grants=await notionGrants(user);
      if(!grants.nutrition&&!grants.weight&&!grants.boostcamp)throw new HttpError(403,"Tracking access is required.");
      const prior=await commandConnection(user);
      if(!prior?.command_source_id){
        const namespace=randomUUID();
        const remote=await notionClientFor(user,unseal(user,"notion-adapter",c.token_sealed));
        const claimed=await db.query("UPDATE core.notion_connections SET command_pending=true,command_namespace=$2 WHERE user_id=$1 AND NOT command_pending AND command_source_id IS NULL",[user,namespace]);
        if(!claimed.rowCount)throw new HttpError(409,"Command inbox provisioning requires manual review.");
        let result;
        try {
          result=await remote.provisionProperties(c.parent_id,"dacho.me — Command Inbox ("+namespace.slice(0,8)+")",commandSchema);
        } catch (error) {
          if (error instanceof NotionThrottle)
            await db.query("UPDATE core.notion_connections SET command_pending=false,command_namespace=NULL WHERE user_id=$1", [user]);
          throw error;
        }
        await db.query("UPDATE core.notion_connections SET command_database_id=$2,command_source_id=$3,command_pending=false WHERE user_id=$1",[user,result.database,result.source]);
      }
      await db.query("UPDATE core.notion_connections SET command_enabled=true,command_next_at=now() WHERE user_id=$1",[user]);
      return state(user);
    });
  });
  app.post("/notion-adapter/commands/poll",async request=>{
    requireEnabled();
    if (process.env.DACHO_NOTION_COMMANDS_ENABLED!=="true") throw new HttpError(403,"Command processing is disabled.");
    const user = request.principal!.id;
    return notionLock(user, async () => {
      if (!(await commandConnection(user))?.command_enabled) throw new HttpError(409,"Enable the command inbox first.");
      await runCommandPoll(user);
      return {ok:true};
    }, "command");
  });
}

async function runProjection(user:string,kind:Kind){
  const db=postgresConnection();
  try{
    await assertProjection(user,kind);
    const c=await connection(user),p=await projection(user,kind);
    const client=await notionClientFor(user,unseal(user,"notion-adapter",c.token_sealed));
    const result=await syncProjection(user,kind,client,p);
    await db.query("UPDATE core.notion_projections SET last_error=NULL,failures=0,last_success=CASE WHEN $3 THEN now() ELSE last_success END,next_sync_at=now()+CASE WHEN $3 THEN interval '5 minutes' ELSE interval '20 seconds' END WHERE user_id=$1 AND kind=$2",[user,kind,result.remaining===0]);
    return result;
  }catch(error){
    const paused=error instanceof HttpError&&[403,409].includes(error.status);
    const wait = error instanceof NotionThrottle ? Math.min(error.retryAfterSeconds, 2147483647) : 0;
    await db.query("UPDATE core.notion_projections SET last_error=$3,failures=failures+1,automatic=CASE WHEN $4 THEN false ELSE automatic END,next_sync_at=now()+make_interval(secs=>greatest($5,least(1800,(30*power(2,least(failures,6)))::int))) WHERE user_id=$1 AND kind=$2",[user,kind,paused?"Review permission or remote identity before retrying":"Sync failed; retry scheduled",paused,wait]);
    throw error instanceof HttpError?error:new HttpError(502,"Notion sync failed.");
  }
}

type CommandHint = { pages: Set<string>; scan: boolean; received: number };

async function runCommandPoll(user: string, takeHint?: () => CommandHint | undefined) {
  const db = postgresConnection();
  try {
    // Clear before remote I/O, not after: an event arriving during a poll
    // remains pending and causes another pass.
    await db.query("UPDATE core.notion_connections SET command_webhook_pending=false WHERE user_id=$1", [user]);
    const hint = takeHint?.();
    const backlog = await commandPoll(user, hint && !hint.scan && hint.pages.size
      ? { pages: [...hint.pages], received: hint.received } : undefined);
    await db.query(`UPDATE core.notion_connections SET
      command_next_at=now()+make_interval(secs=>CASE WHEN $3 THEN 20 WHEN command_source_id=$2 THEN 600 ELSE 60 END),
      command_error=NULL WHERE user_id=$1 AND command_enabled`, [user, webhookSource() ?? null, backlog === true]);
  } catch (error) {
    const paused = error instanceof HttpError && [403,409].includes(error.status);
    const wait = error instanceof NotionThrottle ? error.retryAfterSeconds : 300;
    await db.query(`UPDATE core.notion_connections SET command_enabled=command_enabled AND NOT $2,
      command_next_at=now()+make_interval(secs=>$3),command_error='Command poll failed; review inbox' WHERE user_id=$1`,
    [user,paused,wait]);
    throw error;
  }
}

async function dueProjections() {
  const db = postgresConnection();
  const { rows } = await db.query<{ user_id: string; kind: Kind }>(`
    SELECT user_id,kind FROM (
      SELECT DISTINCT ON (p.user_id) p.user_id,p.kind,p.next_sync_at
      FROM core.notion_projections p JOIN core.notion_connections c USING (user_id)
      WHERE p.automatic AND p.source_id IS NOT NULL AND NOT p.cleanup_pending
        AND p.next_sync_at<=now() AND coalesce(c.retry_not_before,'-infinity')<=now()
      ORDER BY p.user_id,p.next_sync_at,p.kind
    ) AS queued ORDER BY next_sync_at,user_id LIMIT 4
  `);
  for (const { user_id:user,kind } of rows) {
    if (!enabled()) break;
    try {
      await notionLock(user, async () => {
        const { rowCount } = await db.query(`SELECT 1 FROM core.notion_projections p JOIN core.notion_connections c USING(user_id)
          WHERE p.user_id=$1 AND p.kind=$2 AND p.automatic AND p.source_id IS NOT NULL AND NOT p.cleanup_pending
          AND p.next_sync_at<=now() AND coalesce(c.retry_not_before,'-infinity')<=now()`, [user,kind]);
        if (rowCount) await runProjection(user,kind);
      }, "projection");
    } catch { /* Persisted job status or another operation holds the account lock. */ }
  }
}

async function dueCommands(hints: Map<string, CommandHint>) {
  if (process.env.DACHO_NOTION_COMMANDS_ENABLED !== "true") return;
  const db = postgresConnection();
  const due = `command_enabled AND command_source_id IS NOT NULL AND
    (command_next_at<=now() OR ((command_webhook_pending OR user_id=ANY($1::text[])) AND command_error IS NULL))
    AND coalesce(retry_not_before,'-infinity')<=now()`;
  const queue = [...hints.keys()];
  const { rows } = await db.query<{ user_id: string }>(
    `SELECT user_id FROM core.notion_connections WHERE ${due}
      ORDER BY (user_id=ANY($1::text[])) DESC,command_next_at,user_id LIMIT 4`, [queue]);
  for (const { user_id:user } of rows) {
    if (!enabled() || process.env.DACHO_NOTION_COMMANDS_ENABLED !== "true") break;
    try {
      await notionLock(user, async () => {
        const { rows: [job] } = await db.query<{ scheduled: boolean }>(
          `SELECT command_next_at<=now() AS scheduled FROM core.notion_connections WHERE ${due} AND user_id=$2`,
          [[...hints.keys()],user]);
        if (job) await runCommandPoll(user, () => {
          const hint = hints.get(user);
          hints.delete(user);
          // When fallback is due, scan the entire inbox even with page hints.
          return job.scheduled ? undefined : hint;
        });
      }, "command");
    } catch { /* Persisted job status or another operation holds the account lock. */ }
  }
}

let schedulerWake: ((users: string[], page?: string) => void) | undefined;
export function wakeNotionScheduler(users: string[], page?: string) { schedulerWake?.(users, page); }

export function startNotionScheduler() {
  let commands: Promise<void> | undefined, projections: Promise<void> | undefined;
  let startup = true, rerun = false, stopped = false;
  const hints = new Map<string, CommandHint>();
  function commandTick() {
    if (!enabled() || commands || stopped) return;
    rerun = false;
    commands = (async () => {
      const source = webhookSource();
      if (startup && source && process.env.DACHO_NOTION_COMMANDS_ENABLED === "true") {
        await postgresConnection().query(`UPDATE core.notion_connections SET command_webhook_pending=true
          WHERE command_enabled AND command_source_id=$1`, [source]);
      }
      startup = false;
      await dueCommands(hints);
    })().catch(() => { console.error("Notion command scheduler failed."); }).finally(() => {
      commands = undefined;
      if (rerun) commandTick();
    });
  }
  function tick() {
    commandTick();
    if (!enabled() || projections || stopped) return;
    projections = dueProjections().catch(() => { console.error("Notion projection scheduler failed."); })
      .finally(() => { projections = undefined; });
  }
  function wake(users: string[], page?: string) {
    if (stopped) return;
    for (const user of users) {
      let hint = hints.get(user);
      if (!hint) {
        if (hints.size >= 32) continue; // Its persisted flag still prompts a full scan.
        hints.set(user, hint = { pages: new Set<string>(), scan: false, received: performance.now() });
      }
      if (!page || hint.pages.size >= 10) {
        hint.scan = true;
        hint.pages.clear();
      } else if (!hint.scan) hint.pages.add(page);
    }
    rerun = true;
    commandTick();
  }
  schedulerWake = wake;
  const timer = setInterval(tick,20000);
  timer.unref();
  tick();
  return async () => {
    stopped = true;
    clearInterval(timer);
    if (schedulerWake === wake) schedulerWake = undefined;
    await Promise.all([commands, projections]);
  };
}
