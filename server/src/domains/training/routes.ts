import { createHash } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { db } from "../../shared/database.js";
import { HttpError } from "../../shared/errors.js";
import { legacySource } from "../boostcamp/storage.js";
import { connection } from "../integrations/connection-store.js";
import { requireAnyModule } from "../identity/authorization.js";
import { NotionError, uuid, type Notion, type Page } from "../integrations/notion/client.js";
import { notionFor } from "../integrations/notion/connection.js";
import { programFrom, sessionsFrom } from "./model.js";

db.exec(`CREATE TABLE IF NOT EXISTS training_settings (
  user_id TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
  plan_source TEXT
)`);
const originalPlan = "421c198e-f614-8155-982a-000b12e74f50";
export function trainingSettings(userId: string) {
  const row = connection(userId);
  const saved = db.prepare("SELECT plan_source FROM training_settings WHERE user_id=?").get(userId) as
    { plan_source: string | null } | undefined;
  return {
    connected: !!row?.notion_secret, logSource: row?.notion_source ?? null,
    planSource: saved ? saved.plan_source : row?.notion_source === legacySource ? originalPlan : null,
  };
}

const cache = new Map<string, { expires: number; result: Promise<Page[]> }>();
async function readPages(key: string, read: () => Promise<Page[]>) {
  const now = Date.now();
  const old = cache.get(key);
  if (old && old.expires > now) return old.result;
  for (const [id, entry] of cache) if (entry.expires <= now) cache.delete(id);
  if (cache.size >= 64) cache.delete(cache.keys().next().value!);
  const entry = { expires: Infinity, result: read() };
  cache.set(key, entry);
  try {
    const result = await entry.result;
    entry.expires = Date.now() + 90_000;
    return result;
  } catch (error) {
    if (cache.get(key) === entry) cache.delete(key);
    throw error;
  }
}

const fields = {
  Übung: ["title", "rich_text", "select"], Aktiv: ["checkbox"], Trainingstag: ["select"],
  Reihenfolge: ["number"], Sätze: ["number"], "Wdh min": ["number"], "Wdh max": ["number"],
  "RIR min": ["number"], "RIR max": ["number"], "Boostcamp-Name": ["rich_text", "select"],
};
export async function validateTrainingPlan(notion: Notion, source: string) {
  const schema = await notion.source(source);
  if (Object.entries(fields).some(([name, types]) => !types.includes(schema.properties[name]?.type)))
    throw new HttpError(422, "This data source is missing required training plan properties.");
}
export function saveTrainingPlan(userId: string, source: string | null, onlyIfMissing = false) {
  db.transaction(() => {
    if (onlyIfMissing && trainingSettings(userId).planSource) return;
    db.prepare(`INSERT INTO training_settings (user_id,plan_source) VALUES (?,?)
      ON CONFLICT(user_id) DO UPDATE SET plan_source=excluded.plan_source`).run(userId, source);
  }).immediate();
}

function issue(result: PromiseSettledResult<Page[]>, kind: string) {
  if (result.status === "fulfilled") return null;
  const error = result.reason;
  if (error instanceof NotionError && [401, 403, 404].includes(error.upstreamStatus))
    return `Notion could not open the ${kind}. Share it with your Account integration and check the data source ID.`;
  return `Could not load the ${kind} from Notion. Try again shortly.`;
}

export async function registerTrainingRoutes(app: FastifyInstance) {
  app.addHook("onRequest", async (request, reply) => {
    reply.header("X-Robots-Tag", "noindex, nofollow");
    await requireAnyModule("boostcamp")(request);
  });
  app.get("/training/settings", async request => trainingSettings(request.principal!.id));
  app.put<{ Body: { source?: unknown } }>("/training/settings", async request => {
    const id = request.principal!.id;
    const source = request.body?.source === null ? null : uuid(request.body?.source);
    if (source) {
      const notion = notionFor(id);
      if (!notion) throw new HttpError(409, "Connect your Notion integration in Account first.");
      await validateTrainingPlan(notion, source);
    }
    saveTrainingPlan(id, source);
    return trainingSettings(id);
  });
  app.get("/training/analytics", async request => trainingAnalytics(request.principal!.id));
}

export async function trainingAnalytics(id: string) {
    const config = trainingSettings(id);
    const notion = notionFor(id);
    const row = connection(id);
    const tokenVersion = createHash("sha256").update(row?.notion_secret ?? "").digest("base64url");
    const [plan, log] = await Promise.allSettled([
      notion && config.planSource ? readPages(JSON.stringify([id, tokenVersion, "plan", config.planSource]),
        () => notion.query(config.planSource!, { property: "Aktiv", checkbox: { equals: true } })) : [],
      notion && config.logSource ? readPages(JSON.stringify([id, tokenVersion, "log", config.logSource, row?.last_success]),
        () => notion.query(config.logSource!)) : [],
    ]);
    const program = programFrom(plan.status === "fulfilled" ? plan.value : []);
    return {
      ...config, program, ...sessionsFrom(log.status === "fulfilled" ? log.value : [], program),
      planError: issue(plan, "training plan"), logError: issue(log, "training log"),
    };
}
