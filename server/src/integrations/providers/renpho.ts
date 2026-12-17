import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { ProviderFailure, type PullAdapter } from "../runtime/registry.js";
import { runJsonWorkerDetailed } from "../runtime/subprocess.js";

const workerRoot=fileURLToPath(new URL("../../../worker/",import.meta.url));
const accountId=z.string().regex(/^\d{1,40}$/);
const token=z.string().min(1).max(16384);
const credential=z.object({accountId,token});
const metrics=z.strictObject({
  bmi:z.number().min(0).max(200).optional(),
  bodyfat:z.number().min(0).max(100).optional(),
  water:z.number().min(0).max(100).optional(),
  muscle:z.number().min(0).max(100).optional(),
  bmr:z.number().min(0).max(20000).optional(),
  visfat:z.number().min(0).max(1000).optional(),
  subfat:z.number().min(0).max(100).optional(),
  protein:z.number().min(0).max(100).optional(),
  bodyage:z.number().min(0).max(150).optional(),
  fatFreeWeight:z.number().min(0).max(1000).optional(),
});
export const renphoReading=z.object({id:z.string().min(1).max(200),at:z.iso.datetime({offset:true}),kg:z.number().min(1).max(1000),metrics});
export type RenphoReading=z.infer<typeof renphoReading>;
const outcome=z.object({ok:z.boolean(),code:z.enum(["auth_required","account_mismatch","invalid_response","unavailable"]).optional(),
  accountId:accountId.optional(),token:token.optional(),measurements:z.array(renphoReading).max(10000).optional()});
const parseSecret=(secret:string)=>{
  try{return credential.parse(JSON.parse(secret));}catch{throw new ProviderFailure("auth_required");}
};
async function call(input:Record<string,unknown>,timeout=90000){
  const worker=await runJsonWorkerDetailed(path.join(workerRoot,".boostcamp-venv/bin/python"),
    ["-B",path.join(workerRoot,"renpho_site.py")],workerRoot,input,timeout,outcome);
  if(!worker.ok){
    console.warn("Provider worker failed",{provider:"renpho",reason:worker.reason});
    throw new ProviderFailure(worker.reason==="invalid_json"||worker.reason==="invalid_schema"?"invalid_response":"unavailable");
  }
  const result=worker.value;
  if(!result.ok)throw new ProviderFailure(result.code??"unavailable");
  return result;
}
export async function loginRenpho(email:string,password:string){
  const data=await call({action:"login",email,password});
  const result=credential.safeParse(data);
  if(!result.success)throw new ProviderFailure("invalid_response");
  return JSON.stringify(result.data);
}
export const renphoAdapter:PullAdapter<RenphoReading[],{sync:true}>={
  id:"renpho",
  async account(secret){
    const session=parseSecret(secret),value=await call({action:"verify",...session});
    if(value.accountId!==session.accountId)throw new ProviderFailure("account_mismatch");
    return session.accountId;
  },
  async pull(secret,expectedAccount){
    const session=parseSecret(secret);
    if(session.accountId!==expectedAccount)throw new ProviderFailure("account_mismatch");
    const value=await call({action:"pull",...session},480000);
    if(value.accountId!==expectedAccount)throw new ProviderFailure("account_mismatch");
    if(!value.measurements?.length)throw new ProviderFailure("invalid_response");
    return {value:value.measurements,partial:false};
  },
};
