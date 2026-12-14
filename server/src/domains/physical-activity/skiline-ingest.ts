import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { fingerprint } from "../../shared/intent.js";
import { HttpError } from "../../shared/errors.js";
import { inTransaction,postgresPool } from "../../shared/postgres.js";
import { skiLocalDate,type SkiGraph,type SkiSnapshot } from "../../integrations/providers/skiline-model.js";
function zone(value:string|undefined){
  if(!value)return null;
  try {new Intl.DateTimeFormat("en",{timeZone:value});return value;}catch{return null;}
}
function graphKey(g:SkiGraph|undefined){
  if(!g||!g.graphData.length)return null;
  // No provider pass/record ID in the fingerprint. Identical profile evidence only.
  return fingerprint([g.minY,g.maxY,g.graphData.map(p=>[p.x,p.y,p.time??null,p.lift??null])]);
}
export function previewSnapshot(snapshot:SkiSnapshot){
  const groups=new Map<string,number>(), exact=new Set<string>();
  let records=0,graphs=0,duplicateProfiles=0;
  for(const s of snapshot.seasons){
    const byId=new Map(s.graphs.map(x=>[x.detail.skiingDayId,x.detail]));
    for(const d of s.days){
      records++;
      const g=byId.get(d.id), key=JSON.stringify([skiLocalDate(d,g),d.resortId??null]);
      groups.set(key,(groups.get(key)??0)+1);
      const hash=graphKey(g);
      if(g)graphs++;
      if(hash&&d.resortId){
        const full=key+":"+hash;
        if(exact.has(full))duplicateProfiles++;
        exact.add(full);
      }
    }
  }
  return {records,graphs,duplicateProfiles,possibleDuplicateGroups:[...groups.values()].filter(n=>n>1).length};
}
export async function importSnapshot(user:string,snapshot:SkiSnapshot){
  return inTransaction(postgresPool(),client=>saveSnapshot(client,user,snapshot));
}
export async function saveSnapshot(client:PoolClient,user:string,snapshot:SkiSnapshot){
  // Separate import lock avoids a connection-row/ingestion lock cycle with the sync runtime.
  await client.query("SELECT pg_advisory_xact_lock(hashtext('skiline.ingest'),hashtext($1))",[user]);
  const {rows:[bound]}=await client.query<{external_account_id:string}>("SELECT external_account_id FROM integrations.connections WHERE user_id=$1 AND provider='skiline'",[user]);
  if(bound&&bound.external_account_id!==snapshot.accountId)throw new HttpError(409,"This import belongs to another Skiline account.");
  const {rows:[previous]}=await client.query<{account_id:string}>("SELECT account_id FROM skiline.days WHERE user_id=$1 UNION SELECT account_id FROM skiline.passes WHERE user_id=$1 LIMIT 1",[user]);
  if(previous&&previous.account_id!==snapshot.accountId)throw new HttpError(409,"This import belongs to another Skiline account.");
  for(const pass of snapshot.tickets)
    await client.query("INSERT INTO skiline.passes(user_id,account_id,pass_id,payload) VALUES($1,$2,$3,$4) ON CONFLICT(user_id,account_id,pass_id) DO UPDATE SET payload=excluded.payload",[user,snapshot.accountId,pass.id,JSON.stringify(pass)]);
  let added=0,updated=0,unchanged=0,merged=0;
  for(const season of snapshot.seasons){
    const graphs=new Map(season.graphs.map(x=>[x.detail.skiingDayId,x.detail]));
    for(const d of season.days){
      const {rows:[prior]}=await client.query<{session_id:string;graph:SkiGraph|null;graph_fingerprint:string|null;local_day:string;resort_id:string|null;summary:unknown;season:number}>(
        "SELECT session_id,graph,graph_fingerprint,local_day::text,resort_id,summary,season FROM skiline.days WHERE user_id=$1 AND account_id=$2 AND day_id=$3",[user,snapshot.accountId,d.id]);
      const graph=graphs.get(d.id)??prior?.graph??undefined;
      const day=skiLocalDate(d,graph),resort=d.resortId??null,hash=graphKey(graph);
      let session:string|undefined=prior?.session_id;
      if(prior&&(prior.graph_fingerprint!==hash||prior.local_day!==day||prior.resort_id!==resort)){
        // A corrected record can diverge from an earlier exact duplicate. Never rewrite its siblings.
        const {rows:[count]}=await client.query<{n:number}>("SELECT count(*)::int AS n FROM skiline.days WHERE user_id=$1 AND session_id=$2",[user,session]);
        if(count.n>1)session=undefined;
      }
      if(!session&&hash&&resort){
        const {rows:[same]}=await client.query<{session_id:string}>(
          "SELECT session_id FROM skiline.days WHERE user_id=$1 AND account_id=$2 AND local_day=$3 AND resort_id=$4 AND graph_fingerprint=$5 AND day_id<>$6 ORDER BY day_id LIMIT 1",
          [user,snapshot.accountId,day,resort,hash,d.id]);
        if(same){session=same.session_id;merged++;}
      }
      const duration=d.duration??null,timezone=zone(graph?.skiingDay.resortTimeZoneId??d.resort.timeZoneId),location=d.resort.name??graph?.skiingDay.resortName??"";
      if(!session){
        session=randomUUID();
        await client.query("INSERT INTO physical_activity.sessions(user_id,id,sport,day,timezone,duration_seconds,duration_kind,title,location,origin) VALUES($1,$2,'Alpine skiing',$3,$4,$5,$6,'Alpine skiing',$7,'skiline')",
          [user,session,day,timezone,duration,duration===null?"unknown":"provider",location]);
      }
      const changed=!prior||prior.session_id!==session||prior.season!==season.season||fingerprint(prior.summary)!==fingerprint(d)||fingerprint(prior.graph??null)!==fingerprint(graph??null);
      if(!changed){unchanged++;continue;}
      await client.query(`INSERT INTO skiline.days(user_id,account_id,day_id,season,local_day,resort_id,session_id,summary,graph,graph_fingerprint)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
        ON CONFLICT(user_id,account_id,day_id) DO UPDATE SET season=excluded.season,local_day=excluded.local_day,resort_id=excluded.resort_id,session_id=excluded.session_id,summary=excluded.summary,graph=excluded.graph,graph_fingerprint=excluded.graph_fingerprint,updated_at=now()`,
        [user,snapshot.accountId,d.id,season.season,day,resort,session,JSON.stringify(d),graph?JSON.stringify(graph):null,hash]);
      // Stable representative by provider ID, not sum of duplicate summaries.
      const {rows:[representative]}=await client.query<{summary:typeof d;graph:SkiGraph|null;local_day:string}>("SELECT summary,graph,local_day::text FROM skiline.days WHERE user_id=$1 AND session_id=$2 ORDER BY day_id LIMIT 1",[user,session]);
      const rep=representative.summary,rg=representative.graph,seconds=rep.duration??null;
      await client.query("UPDATE physical_activity.sessions SET day=$3,timezone=$4,duration_seconds=$5,duration_kind=$6,location=$7,revision=revision+1 WHERE user_id=$1 AND id=$2",
        [user,session,representative.local_day,zone(rg?.skiingDay.resortTimeZoneId??rep.resort.timeZoneId),seconds,seconds===null?"unknown":"provider",rep.resort.name??rg?.skiingDay.resortName??""]);
      if(prior)updated++;else added++;
    }
  }
  return {...previewSnapshot(snapshot),added,updated,unchanged,merged};
}

export async function checkSkilineBinding(client:PoolClient,user:string,account:string){
  await client.query("SELECT pg_advisory_xact_lock(hashtext('skiline.ingest'),hashtext($1))",[user]);
  const {rows}=await client.query("SELECT account_id FROM skiline.days WHERE user_id=$1 UNION SELECT account_id FROM skiline.passes WHERE user_id=$1",[user]);
  if(rows.some(row=>row.account_id!==account))throw new HttpError(409,"This provider is bound to another imported Skiline account.");
}
