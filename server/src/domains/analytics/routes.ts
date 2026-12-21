import { appHostname } from "../../shared/origins.js";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { HttpError } from "../../shared/errors.js";
import { postgresConnection } from "../../shared/postgres.js";
import { requireBrowser } from "../identity/authorization.js";
import {
  activeMcpUser,
  scopeEnabled,
  type Scope,
} from "../integrations/oauth.js";
import { analyticsScopes, catalog, publicDefinition } from "./catalog.js";
import {
  queryInput,
  correlationInput,
  queryMetrics,
  correlateMetrics,
} from "./service.js";
import { discoveryInput, discoverInsights } from "./discovery.js";
import { studios } from "../occupancy/storage.js";

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success)
    throw new HttpError(
      400,
      "Invalid analytics request: " + result.error.issues[0]?.message,
    );
  return result.data;
}
async function access(r: FastifyRequest) {
  await requireBrowser(r);
  const user = r.principal!.id,
    account = await activeMcpUser(user);
  if (!account) throw new HttpError(403, "Account is unavailable.");
  const has = (s: Scope) => scopeEnabled(account.grants, s);
  if (!analyticsScopes.some(has))
    throw new HttpError(403, "No analytics modules are enabled.");
  return { user, has };
}
export async function registerAnalyticsRoutes(app: FastifyInstance) {
  app.addHook("onRequest", async (r, reply) => {
    if (r.hostname !== appHostname) return reply.code(404).send();
    await requireBrowser(r);
    reply.header("Referrer-Policy", "no-referrer");
    reply.header("Cache-Control", "no-store");
  });
  app.get("/analytics/catalog", async (r) => {
    const { user, has } = await access(r);
    return { metrics: (await catalog(user, has)).map(publicDefinition) };
  });
  app.get("/analytics/options", async (r) => {
    const { user, has } = await access(r);
    const input = parse(
      z.strictObject({
        metric: z.string().min(1).max(200),
        search: z.string().max(120).default(""),
      }),
      r.query,
    );
    const metric = (await catalog(user, has)).find(
      (m) => m.id === input.metric,
    );
    if (!metric)
      throw new HttpError(404, "Metric is unavailable or not authorized.");
    const db = postgresConnection(),
      options: Record<string, { value: string | number; label: string }[]> = {};
    const term = "%" + input.search + "%";
    if (metric.filters.includes("exerciseVariantId")) {
      const { rows } = await db.query<{ value: string; label: string }>(
        "SELECT series AS value,name || ' · ' || mode AS label FROM training.exercise_variants WHERE user_id=$1 AND mode IN ('barbell','dumbbell','equipment','weighted') AND name ILIKE $2 ORDER BY name,series LIMIT 100",
        [user, term],
      );
      options.exerciseVariantId = rows;
    }
    if (metric.filters.includes("foodId")) {
      const { rows } = await db.query<{ value: string; label: string }>(
        "SELECT id AS value,name || CASE WHEN brand='' THEN '' ELSE ' · ' || brand END AS label FROM nutrition.foods WHERE user_id=$1 AND (name ILIKE $2 OR brand ILIKE $2) ORDER BY name,id LIMIT 100",
        [user, term],
      );
      options.foodId = rows;
    }
    if (metric.filters.includes("category")) {
      const { rows } = await db.query<{ value: string; label: string }>(
        "SELECT DISTINCT category AS value,category AS label FROM places.zones WHERE user_id=$1 AND category ILIKE $2 ORDER BY category LIMIT 100",
        [user, term],
      );
      options.category = rows;
    }
    if (metric.filters.includes("studioId")) {
      const { rows } = await db.query<{ role: string | null }>(
        'SELECT role FROM identity."user" WHERE id=$1',
        [user],
      );
      options.studioId = (await studios())
        .filter(
          (s) =>
            s.enabled &&
            (s.shared || rows[0]?.role === "admin") &&
            s.name.toLowerCase().includes(input.search.toLowerCase()),
        )
        .slice(0, 100)
        .map((s) => ({ value: s.id, label: s.name }));
    }
    return { options };
  });
  const limits = { bodyLimit: 32 * 1024 };
  app.post("/analytics/query", limits, async (r) => {
    const { user, has } = await access(r);
    return queryMetrics(user, has, parse(z.strictObject(queryInput), r.body));
  });
  app.post("/analytics/correlate", limits, async (r) => {
    const { user, has } = await access(r);
    return correlateMetrics(
      user,
      has,
      parse(z.strictObject(correlationInput), r.body),
    );
  });
  app.post("/analytics/discover", limits, async (r) => {
    const { user, has } = await access(r);
    return discoverInsights(
      user,
      has,
      parse(z.strictObject(discoveryInput), r.body),
    );
  });
}
