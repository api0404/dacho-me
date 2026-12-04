import type { Scope } from "../integrations/oauth.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { withAccountWrite } from "../identity/account-deletion.js";
import { readHints, security, type RunTool } from "../integrations/tool-contract.js";
import { writeReceipt } from "../integrations/write-receipt.js";
import { boostcampRun, startBoostcampRun } from "./routes.js";

export function registerBoostcampTools(server: McpServer, user: string, run: RunTool, has: (scope: Scope) => boolean) {
  if (has("training:sync")) server.registerTool("start_boostcamp_sync", {
    description: "Start a Boostcamp import or reuse the user's running import. Poll get_boostcamp_sync using the returned runId.",
    inputSchema: { requestId: z.uuid().optional().describe("Reuse to retrieve the same launched run on retry.") },
    annotations: { destructiveHint: false, openWorldHint: true }, _meta: security("training:sync"),
  }, ({ requestId }) => run("training:sync", () => withAccountWrite(user, () => requestId
    ? writeReceipt(user, "boostcamp-sync", requestId, {}, () => startBoostcampRun(user, true))
    : startBoostcampRun(user, true))));
  server.registerTool("get_boostcamp_sync", {
    description: "Check an import by run ID, or report the most recent run. Successful imports report added and changed session IDs for get_training_session.",
    inputSchema: { runId: z.uuid().optional() }, annotations: readHints, _meta: security("training:read", "training:sync"),
  }, ({ runId }) => run(["training:read", "training:sync"], () => boostcampRun(user, runId)));
}
