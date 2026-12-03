import type { FastifyInstance, FastifyRequest } from "fastify";
import { requireAnyModule } from "../identity/authorization.js";
import { HttpError } from "../../shared/errors.js";
import { notionFor } from "../integrations/notion/connection.js";
import { assertSourcesOwned, saveSources, sourcesFor, validateSources } from "./settings.js";
import { uuid } from "../integrations/notion/client.js";
import { deleteEntry, repairDailyLinks } from "./relations.js";
import {
  createEntry, dayOf, editEntry, entryItem, foodItem, foodProperties, object, range, readGoals,
  scopedPage, serialize, setDayComplete, setGoals, shift, summarize, today, validDay,
} from "./data.js";

export async function registerNutritionRoutes(app: FastifyInstance) {
  app.addHook("onRequest", async (request, reply) => {
    reply.header("X-Robots-Tag", "noindex, nofollow").header("Cache-Control", "no-store");
    await requireAnyModule("nutrition")(request);
  });

  const user = (request: FastifyRequest) => request.principal!.id;
  function integration(request: FastifyRequest) {
    const notion = notionFor(user(request));
    if (!notion) throw new HttpError(409, "Connect Notion with the existing Notion integration in Account first.");
    return notion;
  }
  function context(request: FastifyRequest) {
    const notion = integration(request);
    const sources = sourcesFor(user(request));
    if (!sources) throw new HttpError(409, "Enter the Notion data source IDs in Nutrition settings.");
    assertSourcesOwned(user(request), sources);
    return { notion, sources };
  }
  const change = <T>(request: FastifyRequest, action: () => Promise<T>) =>
    serialize("nutrition-user:" + user(request), action);

  app.get("/nutrition/settings", async request => ({
    connected: !!notionFor(user(request)), sources: sourcesFor(user(request)) ?? null,
  }));
  app.put("/nutrition/settings", async request => change(request, async () => {
    const input = object(request.body);
    const existing = sourcesFor(user(request));
    const daily = uuid(input.daily);
    const sources = {
      catalog: uuid(input.catalog), entries: uuid(input.entries), daily,
      goals: input.goals && typeof input.goals === "string" && input.goals.trim() ? uuid(input.goals) : null,
    };
    if (daily !== existing?.daily && sources.goals && sources.goals === existing?.goals)
      throw new HttpError(422, "Clear the previous goals source or enter the goals source for the new daily log.");
    assertSourcesOwned(user(request), sources);
    await validateSources(integration(request), sources);
    saveSources(user(request), sources);
    return { connected: true, sources };
  }));
  app.post("/nutrition/check", async request => {
    const { notion, sources } = context(request);
    await validateSources(notion, sources);
    return { ok: true };
  });

  app.get("/nutrition/foods", async request => {
    const { notion, sources } = context(request);
    const end = today();
    const [foods, recent] = await Promise.all([
      notion.query(sources.catalog),
      range(notion, sources.entries, shift(end, -29), end),
    ]);
    const frequency = new Map<string, { count: number; latest: string; quantity: number | null; unit: string }>();
    for (const page of recent) {
      const entry = entryItem(page);
      if (!entry.foodId || entry.quantityStatus !== "Genau" || entry.source === "Schätzung") continue;
      const previous = frequency.get(entry.foodId);
      const timestamp = entry.day + "/" + entry.createdAt;
      if (!previous || timestamp > previous.latest)
        frequency.set(entry.foodId, { count: (previous?.count ?? 0) + 1, latest: timestamp, quantity: entry.quantity, unit: entry.unit });
      else previous.count++;
    }
    const catalog = foods.map(foodItem).sort((a, b) => {
      const entryA = frequency.get(a.id), entryB = frequency.get(b.id);
      return Number(!!entryB) - Number(!!entryA) ||
        (entryB?.latest.slice(0, 10) ?? "").localeCompare(entryA?.latest.slice(0, 10) ?? "") ||
        (entryB?.count ?? 0) - (entryA?.count ?? 0) ||
        Number(b.favorite) - Number(a.favorite) || b.mentions - a.mentions || a.name.localeCompare(b.name);
    });
    return { foods: catalog.map(food => {
      const use = frequency.get(food.id);
      return { ...food, suggested: use?.unit === food.unit && use.quantity ? use.quantity : food.typical };
    }) };
  });
  app.post("/nutrition/foods", async request => change(request, async () => {
    const { notion, sources } = context(request);
    return foodItem(await notion.create(sources.catalog, foodProperties(object(request.body))));
  }));
  app.patch<{ Params: { id: string } }>("/nutrition/foods/:id", async request => change(request, async () => {
    const { notion, sources } = context(request);
    const id = uuid(request.params.id);
    await scopedPage(notion, sources.catalog, id);
    return foodItem(await notion.patch(id, { properties: foodProperties(object(request.body)) }));
  }));

  app.get<{ Querystring: { date?: string } }>("/nutrition/day", async request => {
    const { notion, sources } = context(request);
    const day = request.query.date ? validDay(request.query.date) : today();
    const [records, logs] = await Promise.all([range(notion, sources.entries, day, day), range(notion, sources.daily, day, day)]);
    const entries = records.map(entryItem).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return { entries, ...summarize(day, entries, logs[0]), duplicateDay: logs.length > 1 };
  });
  app.put("/nutrition/day/completion", async (request, reply) => change(request, async () => {
    const { notion, sources } = context(request);
    const input = object(request.body);
    const day = validDay(input.day);
    if (typeof input.complete !== "boolean") throw new HttpError(400, "Choose a completion status.");
    await setDayComplete(notion, sources, day, input.complete);
    return reply.code(204).send();
  }));
  app.get<{ Querystring: { days?: string } }>("/nutrition/history", async request => {
    const { notion, sources } = context(request);
    const days = request.query.days === "7" ? 7 : request.query.days === "98" ? 98 : 30;
    const end = today(), start = shift(end, 1 - days);
    const [records, logs] = await Promise.all([range(notion, sources.entries, start, end), range(notion, sources.daily, start, end)]);
    const entries = records.map(entryItem);
    return { days: Array.from({ length: days }, (_, index) => {
      const day = shift(end, -index);
      return summarize(day, entries.filter(entry => entry.day === day),
        logs.find(page => dayOf(page.properties.Datum?.date?.start) === day));
    }) };
  });

  app.post("/nutrition/entries", async request => change(request, async () => {
    const { notion, sources } = context(request);
    return createEntry(notion, sources, object(request.body));
  }));
  app.patch<{ Params: { id: string } }>("/nutrition/entries/:id", async request => change(request, async () => {
    const { notion, sources } = context(request);
    return editEntry(notion, sources, uuid(request.params.id), object(request.body));
  }));
  app.delete<{ Params: { id: string }; Querystring: { revision?: string } }>(
    "/nutrition/entries/:id", async (request, reply) => change(request, async () => {
      const { notion, sources } = context(request);
      await deleteEntry(notion, sources, uuid(request.params.id), request.query.revision);
      return reply.code(204).send();
    }),
  );
  app.post("/nutrition/repair", async request => change(request, async () => {
    const { notion, sources } = context(request);
    return repairDailyLinks(notion, sources);
  }));
  app.get("/nutrition/goals", async request => {
    const { notion, sources } = context(request);
    return readGoals(notion, sources.goals);
  });
  app.put("/nutrition/goals", async request => change(request, async () => {
    const { notion, sources } = context(request);
    return setGoals(notion, user(request), sources, object(request.body));
  }));
}
