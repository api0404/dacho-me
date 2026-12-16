import { z } from "zod";
import { HttpError } from "../../shared/errors.js";
import { postgresConnection, postgresPool, inTransaction } from "../../shared/postgres.js";
import { withAccountWrite } from "../../domains/identity/account-deletion.js";
import { modulesFor } from "../../domains/identity/modules.js";
import { recordsChanged } from "../../shared/record-events.js";
import { saveRenphoReadings } from "../../domains/weight/renpho-ingest.js";
import { loginRenpho, renphoAdapter, type RenphoReading } from "../providers/renpho.js";
import { bindConnection, connectionStatus, disconnect, runPull } from "../runtime/connections.js";
import { ProviderFailure } from "../runtime/registry.js";
import { assertConnectionIdle } from "../runtime/lifecycle.js";
import { startPoller } from "../runtime/poller.js";

async function requireWeight(user:string){
  if(!(await modulesFor(user)).weight)throw new HttpError(403,"Weight access is unavailable.");
}
const input=z.strictObject({email:z.email().max(254),password:z.string().min(1).max(256),confirmOwner:z.literal(true)});
export async function renphoStatus(user:string){
  await requireWeight(user);
  const status=await connectionStatus(user,"renpho");
  const {rows:[row]}=await postgresConnection().query<{next_run:Date|null;last_error:string|null;summary:unknown}>("SELECT next_run,last_error,summary FROM integrations.connections WHERE user_id=$1 AND provider='renpho'",[user]);
  return {...status,nextRun:row?.next_run??null,lastError:row?.last_error??null,summary:row?.summary??null};
}
export async function connectRenpho(user:string,body:unknown){
  const parsed=input.safeParse(body);
  if(!parsed.success)throw new HttpError(400,"Enter RENPHO credentials and confirm the account owner's profile.");
  return withAccountWrite(user,async()=>{
    await requireWeight(user);
    try{
      const secret=await loginRenpho(parsed.data.email,parsed.data.password);
      await bindConnection(user,renphoAdapter,secret,async()=>requireWeight(user),async client=>{
        await client.query("UPDATE integrations.connections SET next_run=now(),interval_minutes=60,last_error=NULL WHERE user_id=$1 AND provider='renpho'",[user]);
      });
      return renphoStatus(user);
    }catch(error){
      if(error instanceof ProviderFailure)throw new HttpError(error.code==="auth_required"?400:502,"RENPHO: "+error.code);
      throw error;
    }
  });
}
export async function disconnectRenpho(user:string){
  return withAccountWrite(user,async()=>{await requireWeight(user);await disconnect(user,"renpho");return renphoStatus(user);});
}
export async function queueRenpho(user:string){
  return withAccountWrite(user,async()=>{
    await requireWeight(user);
    await inTransaction(postgresPool(),async client=>{
      await assertConnectionIdle(client,"renpho:"+user);
      const {rows:[row]}=await client.query<{credential_secret:string|null;state:string;retry_at:Date|null;last_attempt:Date|null}>("SELECT credential_secret,state,retry_at,last_attempt FROM integrations.connections WHERE user_id=$1 AND provider='renpho' FOR UPDATE",[user]);
      if(!row?.credential_secret||["auth_required","account_mismatch"].includes(row.state))throw new HttpError(409,"Connect RENPHO first.");
      if((row.retry_at&&row.retry_at.getTime()>Date.now())||(row.last_attempt&&row.last_attempt.getTime()>Date.now()-60000))throw new HttpError(429,"Wait for the provider cooldown.");
      await client.query("UPDATE integrations.connections SET next_run=now() WHERE user_id=$1 AND provider='renpho'",[user]);
    });
    return renphoStatus(user);
  });
}
async function syncNext(user:string){
  return withAccountWrite(user,async()=>{
    await requireWeight(user);
    const result=await runPull<RenphoReading[],{sync:true},Awaited<ReturnType<typeof saveRenphoReadings>>>(user,renphoAdapter,async(client,row)=>{
      const {rows:[due]}=await client.query<{next_run:Date|null}>("SELECT next_run FROM integrations.connections WHERE id=$1",[row.id]);
      if(due?.next_run&&due.next_run.getTime()>Date.now())return null;
      await client.query("UPDATE integrations.connections SET next_run=now()+interval '60 minutes' WHERE id=$1",[row.id]);
      return {sync:true};
    },async(client,readings)=>{
      await requireWeight(user);
      const {rows:[connection]}=await client.query<{external_account_id:string}>("SELECT external_account_id FROM integrations.connections WHERE user_id=$1 AND provider='renpho'",[user]);
      if(!connection?.external_account_id)throw new ProviderFailure("account_mismatch");
      const stats=await saveRenphoReadings(client,user,connection.external_account_id,readings);
      await client.query("UPDATE integrations.connections SET summary=$2 WHERE user_id=$1 AND provider='renpho'",[user,JSON.stringify(stats)]);
      return stats;
    },{trigger:"scheduled",cooldownMs:60000});
    if(result)recordsChanged(user);
  });
}
export function startRenphoScheduler(){
  return startPoller({intervalMs:30000,immediate:true,errorMessage:"RENPHO scheduler could not check for due work.",
    async poll(){
      const {rows}=await postgresConnection().query<{user_id:string}>(`SELECT c.user_id FROM integrations.connections c
        JOIN identity."user" u ON u.id=c.user_id LEFT JOIN identity.user_modules m ON m.user_id=c.user_id
        WHERE c.provider='renpho' AND (u.role='admin' OR m.weight=true) AND c.credential_secret IS NOT NULL
        AND c.state NOT IN ('auth_required','account_mismatch') AND (c.next_run IS NULL OR c.next_run<=now())
        AND (c.retry_at IS NULL OR c.retry_at<=now()) AND (c.lease_until IS NULL OR c.lease_until<=now())
        ORDER BY c.next_run NULLS FIRST LIMIT 1`);
      for(const row of rows)await syncNext(row.user_id).catch(()=>undefined);
    },
  });
}
