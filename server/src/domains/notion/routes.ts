import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { requireBrowser } from "../identity/authorization.js";
import { modulesFor } from "../identity/modules.js";
import { postgresConnection } from "../../shared/postgres.js";
import { seal, unseal } from "../../shared/credential-seal.js";
import { serialize } from "../../shared/serialize.js";
import { HttpError } from "../../shared/errors.js";
import { object } from "../../shared/calendar.js";
import { assertProjection, parseKind, projectionRange, projectionRows, projections, type Kind } from "./projections.js";
import { NotionClient, notionId, notionProperties, sameProperties } from "./remote.js";

type Connection = { token_sealed: string; parent_id: string };
type Projection = { kind: Kind; namespace: string; start_day: string; end_day: string;
  source_id: string | null; database_id: string | null; provision_pending: boolean; last_success: Date | null; last_error: string | null };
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
    SELECT kind,namespace,start_day::text,end_day::text,source_id,database_id,provision_pending,last_success,last_error
    FROM core.notion_projections WHERE user_id=$1 AND kind=$2`, [user,kind])).rows[0];
  if (!p) throw new HttpError(404, "Projection not configured.");
  return p;
}
async function state(user: string) {
  const db = postgresConnection();
  const grants = await modulesFor(user);
  const rows = (await db.query<Projection>(`
    SELECT kind,namespace,start_day::text,end_day::text,source_id,database_id,provision_pending,last_success,last_error
    FROM core.notion_projections WHERE user_id=$1 ORDER BY kind`, [user])).rows;
  const connected = !!(await db.query("SELECT 1 FROM core.notion_connections WHERE user_id=$1", [user])).rowCount;
  return { enabled: enabled(), connected,
    available: Object.entries(projections).filter(([,p]) => p.allowed(grants)).map(([kind,p]) => ({ kind, title:p.title })),
    projections: rows.map(p => ({ kind:p.kind, from:p.start_day, to:p.end_day, ready:!!p.source_id,
      provisionPending:p.provision_pending, lastSuccess:p.last_success, lastError:p.last_error })) };
}

export async function syncProjection(user: string, kind: Kind, client: NotionClient, p: Projection) {
  if (!p.source_id || !p.database_id) throw new HttpError(409, "Provision the Notion source first.");
  const source = p.source_id;
  await assertProjection(user,kind);
  const desired = await projectionRows(user,kind,p.start_day,p.end_day);
  const prefix = "dacho:" + p.namespace + ":";
  await client.assertSchema(source,p.database_id,kind);
  const parent = (await connection(user)).parent_id;
  await client.assertDatabaseParent(p.database_id,parent);
  const remote = await client.list(source,prefix);
  const db = postgresConnection();
  const mappings = new Map((await db.query<{record_key:string;page_id:string|null}>(
    "SELECT record_key,page_id FROM core.notion_objects WHERE user_id=$1 AND kind=$2", [user,kind])).rows.map(r => [r.record_key,r.page_id]));
  const keys = new Set(desired.map(r => r.key));
  let changed = 0, remaining = 0;
  // A fixed remote mutation budget bounds requests; each subsequent sync reconciles afresh.
  const budget = 20;
  for (const r of desired) {
    const key = prefix + r.key;
    const existing = remote.get(key);
    const mapped = mappings.get(r.key);
    if (existing && !mappings.has(r.key)) throw new HttpError(409, "Unmapped page has a managed record key. Review the destination.");
    if (mapped && (!existing || existing.id !== mapped)) throw new HttpError(409, "A managed page moved, was deleted or its key changed. Repair the source before syncing.");
    if (!existing && mappings.has(r.key)) throw new HttpError(409, "An earlier page creation has an unknown outcome. Reconcile its managed record before retrying.");
    const properties = notionProperties(kind,key,r.name,r.fields);
    if (existing && sameProperties(existing.properties,properties)) {
      if (!mapped) await db.query(`INSERT INTO core.notion_objects(user_id,kind,record_key,page_id) VALUES($1,$2,$3,$4)
        ON CONFLICT(user_id,kind,record_key) DO UPDATE SET page_id=excluded.page_id`, [user,kind,r.key,existing.id]);
      continue;
    }
    if (changed >= budget) { remaining++; continue; }
    await assertProjection(user,kind);
    if (existing) {
      await client.request("PATCH", "/pages/" + existing.id, { properties });
      await db.query(`INSERT INTO core.notion_objects(user_id,kind,record_key,page_id) VALUES($1,$2,$3,$4)
        ON CONFLICT(user_id,kind,record_key) DO UPDATE SET page_id=excluded.page_id`, [user,kind,r.key,existing.id]);
    } else {
      // Durable intent before POST. Never blindly retry an ambiguous create.
      await db.query("INSERT INTO core.notion_objects(user_id,kind,record_key) VALUES($1,$2,$3)", [user,kind,r.key]);
      const page = await client.request("POST", "/pages", { parent:{type:"data_source_id",data_source_id:source}, properties });
      await db.query("UPDATE core.notion_objects SET page_id=$4 WHERE user_id=$1 AND kind=$2 AND record_key=$3",
        [user,kind,r.key,notionId(page.id)]);
    }
    changed++;
  }
  for (const [key,id] of mappings) {
    if (keys.has(key)) continue;
    const existing = remote.get(prefix+key);
    // Never archive pages without a verified managed mapping and identity.
    if (!existing || !id || existing.id !== id) throw new HttpError(409, "A removed record requires manual Notion reconciliation.");
    if (changed >= budget) { remaining++; continue; }
    await assertProjection(user,kind);
    await client.request("PATCH", "/pages/" + id, { in_trash:true });
    await db.query("DELETE FROM core.notion_objects WHERE user_id=$1 AND kind=$2 AND record_key=$3", [user,kind,key]);
    changed++;
  }
  return { changed, remaining, total:desired.length };
}

export async function registerNotionRoutes(app: FastifyInstance) {
  app.addHook("onRequest",requireBrowser);
  app.get("/notion-adapter", request => state(request.principal!.id));
  app.post("/notion-adapter/connect", async request => {
    requireEnabled();
    const user = request.principal!.id, body = object(request.body);
    const token = body.token;
    if (typeof token !== "string" || token.length < 20 || token.length > 512 || /\s/.test(token))
      throw new HttpError(400, "Enter a valid Notion integration token.");
    const parent = notionId(body.parentId);
    if (body.consent !== true) throw new HttpError(400, "Explicit export consent is required.");
    return serialize("notion:"+user, async () => {
      if ((await state(user)).connected) throw new HttpError(409, "Disconnect the existing integration first.");
      const remote = new NotionClient(token);
      const page = await remote.request("GET","/pages/"+parent);
      if (notionId(page.id)!==parent || page.object!=="page" || page.in_trash === true || page.archived === true)
        throw new HttpError(400,"Notion parent page is unavailable.");
      await postgresConnection().query("INSERT INTO core.notion_connections(user_id,token_sealed,parent_id) VALUES($1,$2,$3)",
        [user,seal(user,"notion-adapter",token),parent]);
      return state(user);
    });
  });
  app.delete("/notion-adapter/connect", request => {
    const user = request.principal!.id;
    return serialize("notion:"+user,async () => {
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
    if (body.consent !== true) throw new HttpError(400,"Confirm this projection's external export.");
    return serialize("notion:"+user,async () => {
      await assertProjection(user,kind);
      await projectionRows(user,kind,from,to);
      const c = await connection(user), namespace = randomUUID();
      const db = postgresConnection();
      const result = await db.query(`INSERT INTO core.notion_projections(user_id,kind,namespace,start_day,end_day,provision_pending)
        VALUES($1,$2,$3,$4,$5,true) ON CONFLICT(user_id,kind) DO NOTHING`, [user,kind,namespace,from,to]);
      if (!result.rowCount) throw new HttpError(409,"This projection already exists or its provisioning outcome is unknown.");
      try {
        const client = new NotionClient(unseal(user,"notion-adapter",c.token_sealed));
        const {database,source} = await client.provision(c.parent_id,kind,namespace);
        await db.query(`UPDATE core.notion_projections SET source_id=$3,database_id=$4,provision_pending=false
          WHERE user_id=$1 AND kind=$2`, [user,kind,source,database]);
        return state(user);
      } catch {
        await db.query("UPDATE core.notion_projections SET last_error='Provisioning requires review' WHERE user_id=$1 AND kind=$2",[user,kind]);
        throw new HttpError(502,"Provisioning outcome unknown. Review Notion before reconnecting.");
      }
    });
  });
  app.post("/notion-adapter/sync", async request => {
    requireEnabled();
    const user = request.principal!.id, kind = parseKind(object(request.body).kind);
    return serialize("notion:"+user,async () => {
      await assertProjection(user,kind);
      const c = await connection(user), p = await projection(user,kind);
      const db = postgresConnection();
      try {
        const result = await syncProjection(user,kind,new NotionClient(unseal(user,"notion-adapter",c.token_sealed)),p);
        await db.query(`UPDATE core.notion_projections SET last_error=NULL,
          last_success=CASE WHEN $3 THEN now() ELSE last_success END WHERE user_id=$1 AND kind=$2`, [user,kind,result.remaining===0]);
        return result;
      } catch (error) {
        await db.query("UPDATE core.notion_projections SET last_error='Sync requires review' WHERE user_id=$1 AND kind=$2",[user,kind]);
        throw error instanceof HttpError ? error : new HttpError(502,"Notion sync failed.");
      }
    });
  });
}
