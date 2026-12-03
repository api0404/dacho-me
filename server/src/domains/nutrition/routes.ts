import type { FastifyInstance, FastifyRequest } from "fastify";
import { requireAnyModule } from "../identity/authorization.js";
import { HttpError } from "../../shared/errors.js";
import { notionFor } from "../integrations/notion/connection.js";
import { assertSourcesOwned, saveSources, sourcesFor, validateSources } from "./settings.js";
import { uuid } from "../integrations/notion/client.js";
import { changeNutrition, nutritionContext, nutritionIntegration } from "./context.js";
import { foodUsage, nutritionDays, rankFoods } from "./queries.js";
import { deleteEntry, repairDailyLinks } from "./relations.js";
import {
  createEntry, editEntry, foodItem, foodProperties, object, range, readGoals,
  scopedPage, setDayComplete, setGoals, shift, today, validDay,
} from "./data.js";

export async function registerNutritionRoutes(app: FastifyInstance) {
  app.addHook("onRequest", async (request, reply) => {
    reply.header("X-Robots-Tag", "noindex, nofollow").header("Cache-Control", "no-store");
    await requireAnyModule("nutrition")(request);
  });

  const user = (request: FastifyRequest) => request.principal!.id;
  const context = (request: FastifyRequest) => nutritionContext(user(request));
  const change = <T>(request: FastifyRequest, action: () => Promise<T>) => changeNutrition(user(request), action);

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
    await validateSources(nutritionIntegration(user(request)), sources);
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
    return { foods: rankFoods(foods, foodUsage(recent)) };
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
    const [result] = await nutritionDays(notion, sources, day, day);
    result.entries.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return result;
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
    const history = await nutritionDays(notion, sources, start, end);
    return { days: history.map(({ entries: _entries, duplicateDay: _duplicate, ...summary }) => summary) };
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
