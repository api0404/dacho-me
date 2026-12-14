import { HttpError } from "../../shared/errors.js";
import { postgresConnection } from "../../shared/postgres.js";
import { recordsChanged } from "../../shared/record-events.js";
import { withAccountWrite } from "../../domains/identity/account-deletion.js";
import { saveSnapshot,checkSkilineBinding } from "../../domains/physical-activity/skiline-ingest.js";
import { ProviderFailure } from "../runtime/registry.js";
import { bindConnection,connectionStatus,disconnect,runPull } from "../runtime/connections.js";
import { skilineAdapter,requestCode,exchangeCode,validSession } from "../providers/skiline.js";

async function auth<T>(operation:()=>Promise<T>){
  try{return await operation();}
  catch(error){
    if(error instanceof ProviderFailure)
      throw new HttpError(error.code==="rate_limited"?429:error.code==="auth_required"?400:502,"Skiline: "+error.code);
    throw error;
  }
}
export const skilineStatus=(user:string)=>connectionStatus(user,"skiline");
export const requestSkilineCode=(user:string,email:string)=>withAccountWrite(user,()=>auth(()=>requestCode(email)));
export const connectSkilineCode=(user:string,email:string,code:string)=>withAccountWrite(user,()=>auth(async()=>
  bindConnection(user,skilineAdapter,await exchangeCode(email,code),checkSkilineBinding)));
export const connectSkilineToken=(user:string,token:string)=>withAccountWrite(user,()=>auth(()=>
  bindConnection(user,skilineAdapter,validSession(token),checkSkilineBinding)));
export const disconnectSkiline=(user:string)=>withAccountWrite(user,()=>disconnect(user,"skiline"));
export async function syncSkilineSeason(user:string,season:number){
  return withAccountWrite(user,async()=>{
    const {rows}=await postgresConnection().query<{day_id:string;graph_updated_at:Date|null}>(
      "SELECT day_id,graph_updated_at FROM skiline.days WHERE user_id=$1 AND season=$2",[user,season]);
    const result=await runPull(user,skilineAdapter,{season,graphReads:rows.map(row=>({id:row.day_id,at:row.graph_updated_at?.toISOString()??null}))},
      (client,value)=>saveSnapshot(client,user,value));
    recordsChanged(user);
    return result;
  });
}
