import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  readHints,
  security,
  type RunTool,
} from "../integrations/tool-contract.js";
import { readPlaces } from "./analytics.js";
import { day, historyLimit } from "./model.js";
import { zonesFor } from "./store.js";

export function registerPlacesTools(
  server: McpServer,
  user: string,
  run: RunTool,
) {
  const scope = "places:summary";
  const read = { annotations: readHints, _meta: security(scope) };
  const inputSchema = { from: day.optional(), to: day.optional() };
  server.registerTool(
    "get_places_overview",
    {
      ...read,
      inputSchema: {
        ...inputSchema,
        lastDays: z
          .number()
          .int()
          .min(1)
          .max(historyLimit)
          .optional()
          .describe("Rolling local calendar days including today; omit from/to."),
      },
      description:
        "Summarize private Places coverage and visit frequency by zone. Use lastDays for a rolling range including today, or from/to for fixed dates. Omits coordinates, devices, and individual visit times.",
    },
    (input) =>
      run(scope, async () => {
        const data = await readPlaces(user, input);
        return {
          from: data.from,
          to: data.to,
          timezone: data.timezone,
          sampleCount: data.sampleCount,
          totalsMilliseconds: data.totals,
          unassignedMunicipalities: data.byMunicipality,
          reconstructedMilliseconds: data.reconstructedDuration,
          zones: data.byZone.map(
            ({ name, category, count, duration, average }) => ({
              name,
              category,
              count,
              duration,
              average,
            }),
          ),
        };
      }),
  );
  server.registerTool(
    "get_time_distribution",
    {
      ...read,
      inputSchema,
      description:
        "Get duration in milliseconds by zone category and local calendar day. Unknown periods are reported separately.",
    },
    (input) =>
      run(scope, async () => {
        const data = await readPlaces(user, input);
        return {
          from: data.from,
          to: data.to,
          timezone: data.timezone,
          categories: data.byCategory,
          unassignedMunicipalities: data.byMunicipality,
          periods: data.periods,
        };
      }),
  );
  server.registerTool(
    "get_mobility_summary",
    {
      ...read,
      inputSchema,
      description:
        "Get estimated travel duration, counts, and observed distance from reliable adjacent fixes. Observed distance is not total travel distance.",
    },
    (input) =>
      run(scope, async () => {
        const { mobility, timezone, from, to } = await readPlaces(user, input);
        const {
          observedMeters,
          legCount,
          tripCount,
          travelDuration,
          commuteDuration,
        } = mobility;
        return {
          from,
          to,
          timezone,
          observedMeters,
          legCount,
          tripCount,
          travelDuration,
          commuteDuration,
        };
      }),
  );
  server.registerTool(
    "list_zones",
    {
      ...read,
      description:
        "List your zone names, categories, and enabled status. Omits coordinates, notes, and device identity.",
    },
    () =>
      run(scope, async () => ({
        zones: (await zonesFor(user)).map(({ name, category, enabled }) => ({
          name,
          category,
          enabled,
        })),
      })),
  );
}
