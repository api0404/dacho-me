import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { Scope } from "../integrations/oauth.js";
import {
  readHints,
  security,
  type RunTool,
} from "../integrations/tool-contract.js";
import { withAccountWrite } from "../identity/account-deletion.js";
import { manualInput, annotationInput, parse } from "./model.js";
import {
  listSessions,
  saveManual,
  skiDetail,
  getSession,
  updateManual,
  deleteManual,
  sessionSummary,
  updateActivityAnnotations,
} from "./store.js";
export function registerPhysicalActivityTools(
  server: McpServer,
  user: string,
  run: RunTool,
  has: (scope: Scope) => boolean,
) {
  if (has("physical-activity:read")) {
    server.registerTool(
      "list_activity_sessions",
      {
        description:
          "List physical sport sessions including strength training projections, manual records and reconciled skiing. Imported duration is provider-reported; ski intervalSource identifies graph estimates or manual times; unknown time is null.",
        inputSchema: {
          limit: z.number().int().min(1).max(100).default(50),
          offset: z.number().int().min(0).max(1000000).default(0),
          sport: z.string().max(80).optional(),
          from: z.iso.date().optional(),
          to: z.iso.date().optional(),
        },
        annotations: readHints,
        _meta: security("physical-activity:read"),
      },
      (p) =>
        run("physical-activity:read", () =>
          listSessions(user, p.limit, p.offset, p),
        ),
    );
    server.registerTool(
      "get_activity_session",
      {
        description: "Get a single physical activity.",
        inputSchema: { id: z.string().min(1).max(200) },
        annotations: readHints,
        _meta: security("physical-activity:read"),
      },
      (p) => run("physical-activity:read", () => getSession(user, p.id)),
    );
    server.registerTool(
      "summarize_activity_sessions",
      {
        description:
          "Summarize activity sessions by sport over a date range of up to one year. Review-required durations are excluded; overlapping timed sessions are not necessarily moving time.",
        inputSchema: { from: z.iso.date(), to: z.iso.date() },
        annotations: readHints,
        _meta: security("physical-activity:read"),
      },
      (p) =>
        run("physical-activity:read", () => sessionSummary(user, p.from, p.to)),
    );
    server.registerTool(
      "get_ski_activity",
      {
        description:
          "Get the original normalized ski-day records and modelled graph coordinates for a canonical ski session. Multiple records may describe the same activity; do not sum them blindly.",
        inputSchema: { id: z.uuid() },
        annotations: readHints,
        _meta: security("physical-activity:read"),
      },
      (p) => run("physical-activity:read", () => skiDetail(user, p.id)),
    );
  }
  if (has("physical-activity:write")) {
    server.registerTool(
      "update_activity_session",
      {
        description:
          "Replace the fields of a manual activity. Preserve optional existing values by reading the record first.",
        inputSchema: { id: z.uuid(), activity: manualInput },
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
        _meta: security("physical-activity:write"),
      },
      (p) =>
        run("physical-activity:write", () =>
          withAccountWrite(user, () => updateManual(user, p.id, p.activity)),
        ),
    );
    server.registerTool(
      "update_activity_annotations",
      {
        description:
          "Update personal session RPE and notes; optionally set a ski session interval using local HH:mm times and its timezone, or null to restore a graph estimate. Omit interval to preserve it. Read existing values first; null clears RPE. Provider duration and raw data are unchanged.",
        inputSchema: { id: z.uuid(), annotations: annotationInput },
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
        _meta: security("physical-activity:write"),
      },
      (p) =>
        run("physical-activity:write", () =>
          withAccountWrite(user, () =>
            updateActivityAnnotations(user, p.id, p.annotations),
          ),
        ),
    );
    server.registerTool(
      "delete_activity_session",
      {
        description:
          "Delete a manual activity; imported workouts and ski records cannot be deleted here.",
        inputSchema: { id: z.uuid() },
        annotations: {
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: false,
          openWorldHint: false,
        },
        _meta: security("physical-activity:write"),
      },
      (p) =>
        run("physical-activity:write", () =>
          withAccountWrite(user, () => deleteManual(user, p.id)),
        ),
    );
    server.registerTool(
      "create_activity_session",
      {
        description:
          "Record a manual activity. Only sport, local date and request ID are required. Optional interval requires timezone; no fabricated timestamps. Retry identical request with the same ID.",
        inputSchema: manualInput.shape,
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
        _meta: security("physical-activity:write"),
      },
      (p) =>
        run("physical-activity:write", () =>
          withAccountWrite(user, () => saveManual(user, parse(manualInput, p))),
        ),
    );
  }
}
