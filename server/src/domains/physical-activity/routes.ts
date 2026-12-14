import type { FastifyInstance } from "fastify";
import rateLimit from "@fastify/rate-limit";
import { z } from "zod";
import { requireAnyModule } from "../identity/authorization.js";
import { HttpError } from "../../shared/errors.js";
import { ProviderFailure,providers } from "../../integrations/runtime/registry.js";
import { bindConnection,connectionStatus,disconnect,runPull } from "../../integrations/runtime/connections.js";
import { skilineAdapter,requestCode,exchangeCode,validSession } from "../../integrations/providers/skiline.js";
import { snapshotSchema,previewSnapshot } from "../../integrations/providers/skiline-model.js";
import { manualInput,parse } from "./model.js";
import { saveManual,deleteManual,listSessions,skiDetail } from "./store.js";
import { importSnapshot,saveSnapshot,checkSkilineBinding } from "./skiline-ingest.js";
const base="/training/sports";
const page=z.object({limit:z.coerce.number().int().min(1).max(100).default(50),offset:z.coerce.number().int().min(0).max(1000000).default(0)});
const params=z.object({id:z.uuid()});
const email=z.email().max(254);
async function auth<T>(operation:()=>Promise<T>){
  try{return await operation();}catch(e){
    if(e instanceof ProviderFailure)throw new HttpError(e.code==="rate_limited"?429:e.code==="auth_required"?400:502,"Skiline: "+e.code);
    throw e;
  }
}
export async function registerPhysicalActivityRoutes(app:FastifyInstance){
  // Compatibility grant; independent of actual Boostcamp connection.
  app.addHook("onRequest",requireAnyModule("boostcamp"));
  await app.register(rateLimit,{global:false,keyGenerator:r=>r.principal?.id??r.ip});
  const rate={config:{rateLimit:{max:5,timeWindow:"1 minute"}}};
  app.get(base,async r=>{const p=parse(page,r.query);return listSessions(r.principal!.id,p.limit,p.offset);});
  app.post(base,async r=>saveManual(r.principal!.id,parse(manualInput,r.body)));
  app.delete(base+"/:id",async r=>deleteManual(r.principal!.id,parse(params,r.params).id));
  app.get(base+"/skiline/:id",async r=>skiDetail(r.principal!.id,parse(params,r.params).id));
  app.get(base+"/providers",async r=>({providers,skiline:await connectionStatus(r.principal!.id,"skiline")}));
  app.post(base+"/skiline/preview",{bodyLimit:8*1024*1024},async r=>previewSnapshot(parse(snapshotSchema,r.body)));
  app.post(base+"/skiline/import",{bodyLimit:8*1024*1024},async r=>importSnapshot(r.principal!.id,parse(snapshotSchema,r.body)));
  app.post(base+"/skiline/request-code",rate,async r=>auth(()=>requestCode(parse(z.object({email}),r.body).email)));
  app.post(base+"/skiline/verify-code",rate,async r=>{
    const p=parse(z.object({email,code:z.string().regex(/^\d{5}$/)}),r.body);
    return auth(async()=>bindConnection(r.principal!.id,skilineAdapter,await exchangeCode(p.email,p.code),checkSkilineBinding));
  });
  app.put(base+"/skiline/connection",rate,async r=>{
    const p=parse(z.object({token:z.string().max(16384)}),r.body);
    return auth(()=>bindConnection(r.principal!.id,skilineAdapter,validSession(p.token),checkSkilineBinding));
  });
  app.delete(base+"/skiline/connection",async r=>disconnect(r.principal!.id,"skiline"));
  app.post(base+"/skiline/sync",rate,async r=>{
    const {season}=parse(z.object({season:z.number().int().min(2009).max(new Date().getUTCFullYear())}),r.body);
    const user=r.principal!.id;
    return runPull(user,skilineAdapter,season,(client,value)=>saveSnapshot(client,user,value));
  });
}
