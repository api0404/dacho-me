import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { Scope } from "../integrations/oauth.js";
import { readHints,security,type RunTool } from "../integrations/tool-contract.js";
import { withAccountWrite } from "../identity/account-deletion.js";
import { manualInput,parse } from "./model.js";
import { listSessions,saveManual,skiDetail } from "./store.js";
export function registerPhysicalActivityTools(server:McpServer,user:string,run:RunTool,has:(scope:Scope)=>boolean){
  if(has("physical-activity:read")){
    server.registerTool("list_activity_sessions",{
      description:"List physical sport sessions including strength training projections, manual records and reconciled skiing. Imported duration is provider-reported; unknown time is null.",
      inputSchema:{limit:z.number().int().min(1).max(100).default(50),offset:z.number().int().min(0).max(1000000).default(0)},
      annotations:readHints,_meta:security("physical-activity:read"),
    },p=>run("physical-activity:read",()=>listSessions(user,p.limit,p.offset)));
    server.registerTool("get_ski_activity",{
      description:"Get the original normalized ski-day records and modelled graph coordinates for a canonical ski session. Multiple records may describe the same activity; do not sum them blindly.",
      inputSchema:{id:z.uuid()},annotations:readHints,_meta:security("physical-activity:read"),
    },p=>run("physical-activity:read",()=>skiDetail(user,p.id)));
  }
  if(has("physical-activity:write")){
    server.registerTool("create_activity_session",{
      description:"Record a manual activity. Only sport, local date and request ID are required. Optional interval requires timezone; no fabricated timestamps. Retry identical request with the same ID.",
      inputSchema:manualInput.shape,
      annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:true,openWorldHint:false},
      _meta:security("physical-activity:write"),
    },p=>run("physical-activity:write",()=>withAccountWrite(user,()=>saveManual(user,parse(manualInput,p)))));
  }
}
