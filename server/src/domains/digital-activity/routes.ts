import type { FastifyInstance } from "fastify";
import rateLimit from "@fastify/rate-limit";
import { z } from "zod";
import { HttpError } from "../../shared/errors.js";
import { requireAnyModule } from "../identity/authorization.js";
import { activityZone,HOUR } from "../activity/model.js";
import { batchSchema,deviceInput,settingsInput,rulesSchema,parse,range } from "./model.js";
import { createDevice,devices,settings,ingest,rotate,revoke,saveSettings,erase,exportDigital,deviceStatus,setBrowserPolicy,rules,saveRules } from "./store.js";
import { overview } from "./analytics.js";
export const digitalIntakePath="/digital-activity/ingest";
export const digitalStatusPath="/digital-activity/device-status";
export async function registerDigitalIntake(app:FastifyInstance) {
  await app.register(rateLimit,{global:false,keyGenerator:r=>String(r.headers["x-real-ip"]??r.ip).slice(0,64)});
  const options={bodyLimit:1024*1024,config:{rateLimit:{max:90,timeWindow:"1 minute"}},
    onRequest:async (r:import("fastify").FastifyRequest,reply:import("fastify").FastifyReply)=>{
      if(r.hostname!=="app.dacho.me")return reply.code(404).send();
      const forwarded=r.headers["x-forwarded-proto"];
      const local=["127.0.0.1","::1","::ffff:127.0.0.1"].includes(r.raw.socket.remoteAddress??"")&&typeof r.headers["x-real-ip"]==="string";
      if(forwarded!=="https"&&!(forwarded===undefined&&local))return reply.code(403).send();
    },
    errorHandler(error:import("fastify").FastifyError,_r:import("fastify").FastifyRequest,reply:import("fastify").FastifyReply){const status=error instanceof HttpError?error.status:error.statusCode??500;return reply.code(status).send({error:status===429?"Retry later.":"Digital Activity report rejected."});}
  };
  app.post(digitalIntakePath,options,r=>{const batch=parse(batchSchema,r.body);return ingest(r.headers.authorization,batch.partitions,batch);});
  app.post(digitalStatusPath,{...options,bodyLimit:1024},r=>deviceStatus(r.headers.authorization));
}
export async function registerDigitalActivity(app:FastifyInstance) {
  app.addHook("onRequest",async(r,reply)=>{
    if(r.hostname!=="app.dacho.me")return reply.code(404).send();
    await requireAnyModule("digital_activity")(r);
    reply.header("Referrer-Policy","no-referrer");
  });
  await app.register(rateLimit,{global:false,keyGenerator:r=>r.principal?.id??r.ip});
  const limited={config:{rateLimit:{max:20,timeWindow:"1 minute"}}};
  const user=(r:{principal?:{id:string}|null})=>r.principal!.id;
  const id=(value:unknown)=>parse(z.object({id:z.uuid()}),value).id;
  app.get("/digital-activity/config",async r=>({settings:await settings(user(r)),devices:await devices(user(r)),rules:await rules(user(r))}));
  app.put("/digital-activity/rules",limited,r=>saveRules(user(r),parse(rulesSchema,r.body)));
  app.post("/digital-activity/devices",limited,async(r,reply)=>{const p=parse(deviceInput,r.body);return reply.code(201).send(await createDevice(user(r),p.label,p.browserEnabled));});
  app.post("/digital-activity/devices/:id/rotate",limited,r=>rotate(user(r),id(r.params)));
  app.delete("/digital-activity/devices/:id",limited,r=>revoke(user(r),id(r.params)));
  app.put("/digital-activity/devices/:id/privacy",limited,r=>setBrowserPolicy(user(r),id(r.params),parse(z.strictObject({browserEnabled:z.boolean()}),r.body).browserEnabled));
  app.put("/digital-activity/settings",limited,r=>{const p=parse(settingsInput,r.body);return saveSettings(user(r),activityZone(p.timezone),p.retentionDays);});
  app.get("/digital-activity/overview",limited,async r=>overview(user(r),r.query,(await settings(user(r))).timezone));
  app.get("/digital-activity/export",limited,async(r,reply)=>{
    const a=range(r.query,(await settings(user(r))).timezone);if(a.device)throw new HttpError(400,"Export all devices for the selected range.");
    reply.header("Content-Disposition",'attachment; filename="digital-activity-'+a.from+'.json"');
    return exportDigital(user(r),Math.floor(a.first/HOUR)*HOUR,Math.ceil(a.last/HOUR)*HOUR);
  });
  app.delete("/digital-activity/history",limited,async r=>{
    const p=parse(z.strictObject({from:z.iso.date(),to:z.iso.date(),confirm:z.literal(true)}),r.body);
    const a=range({from:p.from,to:p.to},(await settings(user(r))).timezone,365);
    return erase(user(r),a.first,Math.min(a.last,Date.now()));
  });
}
