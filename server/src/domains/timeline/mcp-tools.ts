import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { Scope } from "../integrations/oauth.js";
import {
  pageInput,
  pageOf,
  readHints,
  security,
  type RunTool,
} from "../integrations/tool-contract.js";
import { timelineInput } from "./model.js";
import { readTimeline, timelineScopes } from "./service.js";
export function registerTimelineTools(
  server: McpServer,
  user: string,
  run: RunTool,
  has: (scope: Scope) => boolean,
) {
  const scopes = timelineScopes.filter(has);
  if (!scopes.length) return;
  const metadata = { annotations: readHints, _meta: security(...scopes) };
  server.registerTool(
    "get_timeline",
    {
      ...metadata,
      inputSchema: { ...timelineInput, ...pageInput },
      description:
        "Read an account-scoped cross-domain timeline for up to seven days. Only granted sources are included; date-only entries have no invented time. Paginated events.",
    },
    (input) =>
      run(scopes, async () => {
        const data = await readTimeline(user, input, (scope) =>
          scopes.includes(scope),
        );
        const { days, ...rest } = data;
        const events = days.flatMap((day) =>
          day.events.map((e) => ({ ...e, day: day.day })),
        );
        return {
          ...rest,
          days: days.map(({ events, ...day }) => day),
          ...pageOf(events, input),
        };
      }),
  );
  server.registerTool(
    "get_daily_context",
    {
      ...metadata,
      inputSchema: { day: z.iso.date() },
      description:
        "Summarize one local calendar day across granted timeline sources, without raw GPS, device IDs or private journal bodies.",
    },
    (input) =>
      run(scopes, async () => {
        const data = await readTimeline(
          user,
          { from: input.day, to: input.day },
          (scope) => scopes.includes(scope),
          true,
        );
        return { ...data, days: data.days.map(({ events, ...day }) => day) };
      }),
  );
}
