import type { FastifyInstance } from "fastify";
import { db } from "../../shared/database.js";
import { HttpError } from "../../shared/errors.js";
import { activitySettings } from "../activity/store.js";
import { changeBoostcampConnection } from "../boostcamp/routes.js";
import { modulesFor } from "../identity/modules.js";
import { NotionError, plain, uuid, type Notion, type Page } from "./notion/client.js";
import { notionFor } from "./notion/connection.js";
import { sourcesFor } from "../nutrition/settings.js";
import { trainingSettings } from "../training/routes.js";
import { bodySourceFor, settingsFor } from "../weight/settings.js";
import { createTables, notionPageId } from "./notion-setup.js";

const trackers = [
  { key: "nutrition", title: "Nutrition", grant: "nutrition", source: (user: string) => sourcesFor(user)?.entries },
  { key: "weight", title: "Weight", grant: "weight", source: (user: string) => settingsFor(user).source },
  { key: "body", title: "Body Measurements", grant: "weight", source: (user: string) => bodySourceFor(user) },
  { key: "training", title: "Training", grant: "boostcamp", source: (user: string) => trainingSettings(user).logSource },
  { key: "activity", title: "Activity", grant: "boostcamp", source: (user: string) => activitySettings(user).source },
] as const;
db.exec(`CREATE TABLE IF NOT EXISTS notion_ai_activity (
  user_id TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
  source_id TEXT NOT NULL UNIQUE,
  database_id TEXT NOT NULL
)`);

type ActivityTable = { source_id: string; database_id: string };
const tableFor = db.prepare<[string], ActivityTable>(
  "SELECT source_id,database_id FROM notion_ai_activity WHERE user_id=?",
);
const saveTable = db.prepare("INSERT INTO notion_ai_activity (user_id,source_id,database_id) VALUES (?,?,?)");

function trackerFor(user: string, key: unknown) {
  const grants = modulesFor(user);
  const tracker = trackers.find(tracker => tracker.key === key && grants[tracker.grant]);
  if (!tracker) throw new HttpError(403, "This tracker is not enabled for your account.");
  return tracker;
}

function connectedSources(user: string) {
  const grants = modulesFor(user);
  const nutrition = grants.nutrition ? sourcesFor(user) : undefined;
  const training = grants.boostcamp ? trainingSettings(user) : undefined;
  return {
    entries: nutrition?.entries, catalog: nutrition?.catalog, daily: nutrition?.daily, goals: nutrition?.goals,
    weight: grants.weight ? settingsFor(user).source : undefined,
    body: grants.weight ? bodySourceFor(user) : undefined,
    log: training?.logSource, plan: training?.planSource, steps: grants.boostcamp ? activitySettings(user).source : undefined,
  };
}

async function readContext(user: string) {
  const table = tableFor.get(user);
  const notion = notionFor(user);
  const sources = notion ? connectedSources(user) : {};
  if (!table || !notion) return { sources, activity: null };
  try {
    const result = await notion.request<{ results: Page[] }>("/data_sources/" + table.source_id + "/query", "POST", {
      sorts: [{ timestamp: "created_time", direction: "ascending" }],
      page_size: 30,
    }, true);
    const unique = new Map<string, { assistant: string; tracker?: string; firstReported: string }>();
    for (const row of result.results) {
      if (row.object !== "page" || row.in_trash || row.is_archived || !Number.isFinite(Date.parse(row.created_time))) continue;
      const assistant = plain(row.properties.Assistant?.title).trim().slice(0, 80);
      if (assistant && !unique.has(assistant.toLowerCase())) {
        unique.set(assistant.toLowerCase(), { assistant, firstReported: row.created_time,
          tracker: trackers.find(item => item.title === row.properties.Tracker?.select?.name)?.title });
      }
    }
    return { sources, activity: {
      sourceId: table.source_id,
      url: "https://app.notion.com/p/" + table.database_id.replaceAll("-", ""),
      entries: [...unique.values()].slice(0, 5),
    } };
  } catch (error) {
    if (error instanceof NotionError && [403, 404].includes(error.upstreamStatus))
      return { sources, activity: null, activityError: "Restore the AI Activity table or share it with your dacho.me integration, then refresh." };
    throw error;
  }
}

async function parentPage(notion: Notion, primarySource: string) {
  const { parent } = await notion.source(primarySource);
  if (parent.database_id) {
    const database = await notion.request<{ parent: { type: string; page_id?: string } }>(
      "/databases/" + uuid(parent.database_id),
    );
    if (database.parent.type === "page_id") return uuid(database.parent.page_id);
  }
  throw new HttpError(422, "Choose a Notion page shared with your integration for the AI Activity table.");
}

export function registerNotionActivity(app: FastifyInstance) {
  app.get("/account/notion/ai-activity", {
    config: { rateLimit: { max: 20, timeWindow: "1 minute" } },
  }, async request => {
    return readContext(request.principal!.id);
  });

  app.post<{ Body: { tracker?: unknown; page?: unknown } }>("/account/notion/ai-activity", {
    bodyLimit: 4096,
    config: { rateLimit: { max: 6, timeWindow: "1 minute" } },
  }, async request => {
    const user = request.principal!.id;
    const tracker = trackerFor(user, request.body?.tracker);
    if (!tableFor.get(user)) {
      await changeBoostcampConnection(user, async () => {
        if (tableFor.get(user)) return;
        const notion = notionFor(user);
        const primary = tracker.source(user);
        if (!notion || !primary) throw new HttpError(409, "Connect this tracker’s Notion table first.");
        try {
          const pageId = request.body?.page === undefined
            ? await parentPage(notion, primary)
            : notionPageId(request.body.page);
          const page = await notion.page(pageId);
          if (page.object !== "page" || page.in_trash || page.is_archived)
            throw new HttpError(422, "Choose an active Notion page for AI Activity.");
          const source = await createTables(notion, user, pageId)("AI Activity", {
            Assistant: { title: {} },
            Tracker: { select: { options: trackers.map(({ title: name }) => ({ name })) } },
            "First reported": { created_time: {} },
          });
          const data = await notion.source(source);
          if (data.properties.Assistant?.type !== "title" || data.properties.Tracker?.type !== "select" ||
              data.properties["First reported"]?.type !== "created_time")
            throw new HttpError(422, "AI Activity needs the Assistant, Tracker and First reported properties.");
          saveTable.run(user, source, uuid(data.parent.database_id));
        } catch (error) {
          if (error instanceof NotionError && [403, 404].includes(error.upstreamStatus))
            throw new HttpError(422, "Share the destination page with your dacho.me integration and paste its link.");
          throw error;
        }
      });
    }
    return readContext(user);
  });
}

