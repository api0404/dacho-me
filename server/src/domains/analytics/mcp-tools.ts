import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { HttpError } from "../../shared/errors.js";
import {
  activeMcpUser,
  scopeEnabled,
  type Scope,
} from "../integrations/oauth.js";
import {
  pageOf,
  readHints,
  security,
  type RunTool,
} from "../integrations/tool-contract.js";
import { analyticsScopes, catalog, publicDefinition } from "./catalog.js";
import {
  pagination,
  queryInput,
  correlationInput,
  queryMetrics,
  correlateMetrics,
} from "./service.js";
import { discoveryInput, discoverInsights } from "./discovery.js";

export function registerAnalyticsTools(
  server: McpServer,
  user: string,
  run: RunTool,
  has: (s: Scope) => boolean,
) {
  const allowed = analyticsScopes.filter(has);
  if (!allowed.length) return;
  const meta = { annotations: readHints, _meta: security(...allowed) };
  const currentHas = async () => {
    const account = await activeMcpUser(user);
    if (!account) throw new HttpError(403, "Account is unavailable.");
    return (scope: Scope) => has(scope) && scopeEnabled(account.grants, scope);
  };
  server.registerTool(
    "describe_metrics",
    {
      ...meta,
      description:
        "Discover authorized analytics metrics, units, versions, required filters, supported grains and maxRangeDays per query. Use search_training_exercises, search_nutrition_foods and list_zones for filter values.",
      inputSchema: { ...pagination, search: z.string().max(120).optional() },
    },
    (input) =>
      run(allowed, async () => {
        const search = input.search?.toLowerCase();
        const items = (await catalog(user, await currentHas()))
          .map(publicDefinition)
          .filter(
            (m) =>
              !search ||
              m.id.toLowerCase().includes(search) ||
              m.label.toLowerCase().includes(search),
          );
        return pageOf(items, input);
      }),
  );
  server.registerTool(
    "explain_metric",
    {
      ...meta,
      description:
        "Explain one authorized analytics metric and its definition.",
      inputSchema: { metric: z.string().min(1).max(200) },
    },
    ({ metric }) =>
      run(allowed, async () => {
        const found = (await catalog(user, await currentHas())).find(
          (m) => m.id === metric,
        );
        if (!found)
          throw new HttpError(404, "Metric is unavailable or not authorized.");
        return { metric: publicDefinition(found) };
      }),
  );

  server.registerTool(
    "query_metrics",
    {
      ...meta,
      description:
        "Query bounded calendar or workout observations with authorized metrics, typed filters, aggregation, windows and lag. Range limits per metric: 31 days for gym occupancy and 90 for Places and Digital Activity, both including lookback; otherwise 366. Missing or incomplete observations are excluded.",
      inputSchema: queryInput,
    },
    (input) =>
      run(allowed, async () => queryMetrics(user, await currentHas(), input)),
  );
  server.registerTool(
    "correlate_metrics",
    {
      ...meta,
      description:
        "Compute Pearson and/or Spearman association on paired aligned observations. Positive lagDays uses earlier source days. The per-metric range limits of query_metrics apply. No causal inference; small samples are exploratory.",
      inputSchema: correlationInput,
    },
    (input) =>
      run(allowed, async () =>
        correlateMetrics(user, await currentHas(), input),
      ),
  );
  server.registerTool(
    "discover_insights",
    {
      ...meta,
      description:
        "Explore a bounded family of authorized cross-domain associations with sample, coverage, temporal stability and trend checks. Descriptive only; never infer causation. Optional exercise variant enables curated session templates.",
      inputSchema: discoveryInput,
    },
    (input) =>
      run(allowed, async () =>
        discoverInsights(user, await currentHas(), input),
      ),
  );
}
