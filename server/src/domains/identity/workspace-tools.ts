import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { Scope } from "../integrations/oauth.js";
import {
  readHints,
  security,
  type RunTool,
} from "../integrations/tool-contract.js";
import {
  deviceId,
  deviceLabel,
  homeLayout,
  listWorkspaceDevices,
  workspaceDevice,
  saveWorkspaceDevice,
} from "./workspace.js";
export function registerWorkspaceTools(
  server: McpServer,
  user: string,
  run: RunTool,
  has: (scope: Scope) => boolean,
) {
  const scope = "workspace:settings";
  if (!has(scope)) return;
  const write = {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  };
  server.registerTool(
    "list_workspace_devices",
    {
      description:
        "List account-owned browser installation profiles. Mobile and desktop profiles are independent; IDs are not credentials.",
      inputSchema: {},
      annotations: readHints,
      _meta: security(scope),
    },
    () => run(scope, () => listWorkspaceDevices(user)),
  );
  server.registerTool(
    "get_home_layout",
    {
      description:
        "Read one device dashboard, including its exact revision, widgets, ordering and visibility conditions.",
      inputSchema: { deviceId },
      annotations: readHints,
      _meta: security(scope),
    },
    (p) => run(scope, () => workspaceDevice(user, p.deviceId)),
  );
  server.registerTool(
    "update_home_layout",
    {
      description:
        "Replace only the selected registered device dashboard. Read first and preserve unrelated cards; use the exact revision. Other devices are unaffected.",
      inputSchema: { deviceId, expectedRevision: z.uuid(), layout: homeLayout },
      annotations: write,
      _meta: security(scope),
    },
    (p) =>
      run(scope, () =>
        saveWorkspaceDevice(user, p.deviceId, {
          expectedRevision: p.expectedRevision,
          layout: p.layout,
        }),
      ),
  );
  server.registerTool(
    "rename_workspace_device",
    {
      description:
        "Rename a registered device profile without changing its layout.",
      inputSchema: { deviceId, expectedRevision: z.uuid(), label: deviceLabel },
      annotations: write,
      _meta: security(scope),
    },
    (p) =>
      run(scope, () =>
        saveWorkspaceDevice(user, p.deviceId, {
          expectedRevision: p.expectedRevision,
          label: p.label,
        }),
      ),
  );
}
