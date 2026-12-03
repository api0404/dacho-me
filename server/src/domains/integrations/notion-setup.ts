import { createHash } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { HttpError } from "../../shared/errors.js";
import { validateActivitySource } from "../activity/notion.js";
import { activityFields, activitySettings, saveActivitySource } from "../activity/store.js";
import { changeBoostcampConnection, attachTrainingLog } from "../boostcamp/routes.js";
import { modulesFor } from "../identity/modules.js";
import { createOnce, serialize } from "../nutrition/data.js";
import { NotionError, plain, text, uuid, type Json, type Notion } from "./notion/client.js";
import { notionFor } from "./notion/connection.js";
import {
  catalogFields, dailyFields, entryFields, goalFields, requestProperty, saveSources, sourcesFor, validateSources,
} from "../nutrition/settings.js";
import { saveTrainingPlan, trainingSettings, validateTrainingPlan } from "../training/routes.js";
import { readBodySchema } from "../weight/body.js";
import {
  bodySourceFor, marker, saveBodySource, saveSource, settingsFor, validateSource, weightFields,
} from "../weight/settings.js";

import { goalFields as performanceGoalFields, milestoneFields, saveSources as saveGoalSources, sourcesFor as goalSources, validateSources as validateGoalSources } from "../goals/store.js";

const areas = [
  { key: "nutrition", module: "nutrition", label: "Nutrition", href: "/nutrition", ready: (user: string) => !!sourcesFor(user) },
  { key: "goals", module: "weight", label: "Goals & Milestones", href: "/goals", ready: (user: string) => !!goalSources(user) },
  { key: "weight", module: "weight", label: "Weight", href: "/weight", ready: (user: string) => !!settingsFor(user).source },
  { key: "body", module: "weight", label: "Body Measurements", href: "/weight?view=body", ready: (user: string) => !!bodySourceFor(user) },
  { key: "activity", module: "boostcamp", label: "Daily Activity", href: "/training#activity", ready: (user: string) => !!activitySettings(user).source },
  { key: "training", module: "boostcamp", label: "Training", href: "/training", ready: (user: string) => {
    const settings = trainingSettings(user);
    return !!(settings.logSource && settings.planSource);
  } },
] as const;
type Area = typeof areas[number]["key"];

function available(user: string) {
  const modules = modulesFor(user);
  return areas.filter(area => area.key === "goals" ? modules.weight || modules.boostcamp : modules[area.module]);
}

function status(user: string) {
  return { areas: available(user).map(({ key, label, href, ready }) => ({ key, label, href, ready: ready(user) })) };
}

export function notionPageId(value: unknown): string {
  const invalid = () => new HttpError(400, "Paste a Notion page link. Open the page in Notion and choose Copy link.");
  if (typeof value !== "string" || value.length > 2048) throw invalid();
  const input = value.trim();
  if (/^[a-f0-9-]{32,36}$/i.test(input)) {
    try { return uuid(input); } catch { throw invalid(); }
  }
  try {
    const url = new URL(input);
    const host = url.hostname;
    if (url.protocol !== "https:" || url.port || url.username || url.password ||
        !(host === "notion.so" || host.endsWith(".notion.so") ||
          host === "notion.com" || host.endsWith(".notion.com") ||
          host === "notion.site" || host.endsWith(".notion.site"))) throw invalid();
    const slug = url.pathname.split("/").filter(Boolean).at(-1) ?? "";
    const id = slug.match(/(?:^|-)([a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i)?.[1];
    return uuid(id);
  } catch { throw invalid(); }
}

const properties = (fields: Record<string, string>): Json =>
  Object.fromEntries(Object.entries(fields).map(([name, type]) => [name, { [type]: {} }]));
const options = (...names: string[]) => ({ select: { options: names.map(name => ({ name })) } });
const relation = (id: string) => ({ relation: { type: "single_property", single_property: {}, data_source_id: id } });
const trainingDays = () => options("Limbs A", "Torso A", "Limbs B", "Torso B");

type Database = {
  id: string;
  in_trash?: boolean;
  is_archived?: boolean;
  description?: Parameters<typeof plain>[0];
  data_sources: { id: string }[];
};
type Children = {
  results: { id: string; type: string; in_trash?: boolean; child_database?: { title: string } }[];
  has_more: boolean;
  next_cursor: string | null;
};

async function findDatabase(notion: Notion, parent: string, label: string, marker: string) {
  let cursor: string | null = null;
  do {
    const result: Children = await notion.request("/blocks/" + parent + "/children" +
      (cursor ? "?start_cursor=" + encodeURIComponent(cursor) : ""));
    for (const child of result.results) {
      if (child.in_trash || child.type !== "child_database" || child.child_database?.title !== label) continue;
      const db = await notion.request<Database>("/databases/" + child.id);
      if (!db.in_trash && !db.is_archived && plain(db.description) === marker) return db;
    }
    if (result.has_more && (!result.next_cursor || result.next_cursor === cursor))
      throw new HttpError(502, "Notion returned an incomplete page. Retry setup with the same page.");
    cursor = result.has_more ? result.next_cursor : null;
  } while (cursor);
}

export function createTables(notion: Notion, user: string, page: string) {
  return async (label: string, schema: Json) => {
    const key = createHash("sha256").update(JSON.stringify([user, page, label])).digest("hex").slice(0, 24);
    const description = "Created by dacho.me setup (" + key + ").";
    const database = await createOnce("notion-setup:" + key,
      () => findDatabase(notion, page, label, description),
      () => notion.request<Database>("/databases", "POST", {
        parent: { type: "page_id", page_id: page },
        title: text(label),
        description: text(description),
        initial_data_source: { properties: schema },
      }));
    if (database.data_sources.length !== 1)
      throw new HttpError(409, label + " must contain exactly one Notion data source.");
    return uuid(database.data_sources[0].id);
  };
}

async function provision(user: string, notion: Notion, page: string, area: Area) {
  const table = createTables(notion, user, page);
  switch (area) {
    case "goals": { await provisionGoalSources(user, notion, page); return; }
    case "nutrition": {
      const catalog = await table("Food Catalog", {
        ...properties(catalogFields), Basis: options("100 g", "100 ml"), Quelle: options("Etikett", "Standardwert", "Schätzung"),
      });
      const daily = await table("Daily Log", {
        ...properties(dailyFields), Quelle: options("Manuell"),
        Vollständigkeit: options("Vollständig", "Unvollständig"),
      });
      const entries = await table("Food Entries", {
        ...properties(entryFields), Lebensmittel: relation(catalog), Tageslog: relation(daily),
        Einheit: options("g", "ml"), Mengenstatus: options("Genau", "Geschätzt"), Quelle: options("Manuell"),
        [requestProperty]: { rich_text: {} },
      });
      const goals = await table("Nutrition Goals", properties(goalFields));
      const sources = { catalog, daily, entries, goals };
      await validateSources(notion, sources);
      await serialize("nutrition-user:" + user, async () => saveSources(user, sources, true));
      return;
    }
    case "weight": {
      const source = await table("Weight", {
        ...properties(weightFields), Quelle: options("Manuell"), [marker]: { rich_text: {} },
      });
      await validateSource(notion, source);
      saveSource(user, source, true);
      return;
    }
    case "body": {
      const source = await table("Body Measurements", properties({
        Measurement: "title", Date: "date", "Waist (cm)": "number", "Hips (cm)": "number",
        "Chest (cm)": "number", Notes: "rich_text",
      }));
      await readBodySchema(notion, source);
      saveBodySource(user, source, true);
      return;
    }
    case "activity": {
      const source = await table("Daily Activity", properties(activityFields));
      await validateActivitySource(notion, source);
      saveActivitySource(user, source, true);
      return;
    }
    case "training": {
      const config = trainingSettings(user);
      if (!config.planSource) {
        const plan = await table("Training Plan", {
          ...properties({
            Übung: "title", Aktiv: "checkbox", Reihenfolge: "number", Sätze: "number",
            "Wdh min": "number", "Wdh max": "number", "RIR min": "number", "RIR max": "number",
            "Boostcamp-Name": "rich_text", Primärgruppe: "rich_text", "Je Seite": "checkbox",
            Technikfokus: "checkbox", Notiz: "rich_text", Planversion: "rich_text",
          }),
          Trainingstag: trainingDays(),
          Wochentag: options("Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"),
        });
        await validateTrainingPlan(notion, plan);
        saveTrainingPlan(user, plan, true);
      }
      if (!config.logSource) {
        const log = await table("Training Log", {
          ...properties({
            Eintrag: "title", Datum: "date", Übung: "select", Satznummer: "number", "Gewicht (kg)": "number",
            Wiederholungen: "number", RIR: "number", Notiz: "rich_text", "Boostcamp-ID": "rich_text",
            "Boostcamp-Quelle": "rich_text",
          }),
          Trainingstag: trainingDays(),
        });
        await attachTrainingLog(user, log);
      }
      return;
    }
  }
}

export function registerNotionSetup(app: FastifyInstance) {
  app.get("/account/notion/setup", async request => status(request.principal!.id));
  app.post<{ Body: { page?: unknown; area?: unknown } }>("/account/notion/setup", {
    bodyLimit: 4096,
    config: { rateLimit: { max: 12, timeWindow: "1 minute" } },
  }, async request => {
    const user = request.principal!.id;
    const area = available(user).find(area => area.key === request.body?.area);
    if (!area) throw new HttpError(403, "This setup option is not enabled for your account.");
    if (area.ready(user)) return status(user);
    const pageId = notionPageId(request.body?.page);

    await changeBoostcampConnection(user, async () => {
      if (area.ready(user)) return;
      const notion = notionFor(user);
      if (!notion) throw new HttpError(409, "Save your Notion integration token first.");
      let page;
      try { page = await notion.page(pageId); }
      catch (error) {
        if (error instanceof NotionError && [403, 404].includes(error.upstreamStatus))
          throw new HttpError(409, "Open the page in Notion, select ••• → Add connections, choose your integration, then try the same page link again.");
        throw error;
      }
      if (page.object !== "page" || page.in_trash || page.is_archived)
        throw new HttpError(422, "Choose an active Notion page to hold your tables.");
      try { await provision(user, notion, pageId, area.key); }
      catch (error) {
        if (error instanceof NotionError && error.upstreamStatus === 403)
          throw new HttpError(409, "Give the Notion integration permission to read, insert, and update content, then retry the same page.");
        if (error instanceof NotionError && error.upstreamStatus === 400)
          throw new HttpError(422, "Notion could not create or validate a setup table. Retry with the same page, or use the module’s manual settings.");
        throw error;
      }
    });
    return status(user);
  });
}


export async function provisionGoalSources(user: string, notion: Notion, parent: string) {
  const existing = goalSources(user);
  if (existing) return existing;
  const table = createTables(notion, user, parent);
  const milestones = await table("Milestones", properties(milestoneFields));
  const goals = await table("Goals", { ...properties(performanceGoalFields), Milestone: relation(milestones), Type: options("body_weight", "weight_reps", "sets_reps") });
  await validateGoalSources(notion, goals, milestones);
  saveGoalSources(user, goals, milestones);
  return { goals, milestones };
}
