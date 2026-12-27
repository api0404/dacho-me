import { registerWidgetStudioTools } from "../widgets/mcp-tools.js";
import { registerTimelineTools } from "../timeline/mcp-tools.js";
import { registerConfigurationTools } from "./configuration-tools.js";
import { registerWorkspaceTools } from "../identity/workspace-tools.js";
import { registerSleepTools } from "../activity/mcp-tools.js";
import { registerPhysicalActivityTools } from "../physical-activity/mcp-tools.js";
import { registerReleaseTools } from "./release-tools.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Scope } from "./oauth.js";
import type { RunTool } from "./tool-contract.js";
import { registerAnalyticsTools } from "../analytics/mcp-tools.js";
import { registerPublicPageTools } from "../identity/public-page-tools.js";
import { registerJournalTools } from "../journal/mcp-tools.js";
import { registerNutritionTools } from "../nutrition/mcp-tools.js";
import { registerBodyTools } from "../weight/mcp-tools.js";
import { registerTrainingTools } from "../training/mcp-tools.js";
import { registerBoostcampTools } from "../boostcamp/mcp-tools.js";
import { registerGoalTools } from "../goals/mcp-tools.js";
import { registerDigitalActivityRuleTools } from "../digital-activity/mcp-tools.js";
import { registerContextDetailTools } from "./context-detail-tools.js";
import { registerPlacesTools } from "../places/mcp-tools.js";
import { registerTrackerTools } from "./tracker-tools.js";
import { registerInventoryTools } from "./inventory-tools.js";
import { registerSupplementalTrackerTools } from "./supplemental-tracker-tools.js";

// One tracker tool catalog for native MCP and the private Notion transport.
export function registerTrackerToolset(
  server: McpServer,
  user: string,
  run: RunTool,
  has: (scope: Scope) => boolean,
) {
  if (has("nutrition:read") || has("nutrition:write"))
    registerNutritionTools(server, user, run, has);
  if (has("body:read") || has("body:write"))
    registerBodyTools(server, user, run, has);
  if (has("training:read")) registerTrainingTools(server, user, run);
  if (has("training:read") || has("training:sync"))
    registerBoostcampTools(server, user, run, has);
  if (has("goals:read") || has("goals:write"))
    registerGoalTools(server, user, run, has);
  if (has("places:summary")) registerPlacesTools(server, user, run);
  if (
    (
      [
        "nutrition:read",
        "body:read",
        "activity:read",
        "training:read",
        "goals:read",
      ] as const
    ).some(has)
  )
    registerTrackerTools(server, user, run, has, has);
  registerInventoryTools(server, user, run, has);
  registerSupplementalTrackerTools(server, user, run, has);
  registerContextDetailTools(server, user, run, has);
  registerTimelineTools(server, user, run, has);
  registerDigitalActivityRuleTools(server, user, run, has);
  registerAnalyticsTools(server, user, run, has);
  registerJournalTools(server, user, run, has);
  registerPublicPageTools(server, user, run, has);
  registerSleepTools(server, user, run, has);
  registerPhysicalActivityTools(server, user, run, has);
  registerReleaseTools(server, user, run, has);
  registerConfigurationTools(server, user, run, has);
  registerWorkspaceTools(server, user, run, has);
  registerWidgetStudioTools(server, user, run, has);
}
