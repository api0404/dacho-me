import { accountToday } from "../../shared/account-calendar.js";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { requireAnyModule } from "../identity/authorization.js";
import { HttpError } from "../../shared/errors.js";
import {
  foodUsage,
  nutritionDays,
  rankFoods,
  readNutritionDayBalance,
  withUsualPortions,
  withDayTargets,
} from "./queries.js";
import { readFoodComponents, resetOverride } from "./food-nutrients.js";
import { importReference, searchBls, searchOff } from "./discovery.js";
import { readProfile, saveSource } from "./nutrient-assessment.js";
import { nutrientPeriods, readNutrientView } from "./nutrient-view.js";
import { deleteMeal, readMeals, saveMeal } from "./meals.js";
import { adjustMeal, logMeal, suggestMeals } from "./meal-plans.js";
import {
  catalog,
  createEntry,
  deleteEntry,
  editEntry,
  loggedPortions,
  measuredInput,
  object,
  range,
  readGoals,
  saveFood,
  setDayComplete,
  setGoals,
  shiftDay,
  validDay,
} from "./data.js";

export async function registerNutritionRoutes(app: FastifyInstance) {
  app.addHook("onRequest", async (request, reply) => {
    reply
      .header("X-Robots-Tag", "noindex, nofollow")
      .header("Cache-Control", "no-store");
    await requireAnyModule("nutrition")(request);
  });

  const user = (request: FastifyRequest) => request.principal!.id;

  app.get("/nutrition/foods", async (request) => {
    const end = await accountToday(user(request));
    const [foods, recent, portions] = await Promise.all([
      catalog(user(request)),
      range(user(request), shiftDay(end, -29), end),
      loggedPortions(user(request), shiftDay(end, -89), end),
    ]);
    return {
      foods: withUsualPortions(
        rankFoods(foods, foodUsage(recent)),
        foodUsage(recent, true),
        portions,
      ),
    };
  });
  app.get<{ Querystring: { q?: string; provider?: string } }>(
    "/nutrition/foods/discovery",
    (request) => {
      const { q, provider } = request.query;
      if (
        typeof q !== "string" ||
        q.length > 120 ||
        (provider !== "bls" && provider !== "off")
      )
        throw new HttpError(400, "Choose a food name and provider.");
      return provider === "bls"
        ? searchBls(user(request), q)
        : searchOff(user(request), q);
    },
  );
  app.post("/nutrition/foods/discovery/import", (request) =>
    importReference(user(request), object(request.body)),
  );
  app.post("/nutrition/foods", (request) =>
    saveFood(user(request), object(request.body)),
  );
  app.patch<{ Params: { id: string } }>("/nutrition/foods/:id", (request) => {
    const input = object(request.body);
    return saveFood(
      user(request),
      input,
      request.params.id,
      typeof input.revision === "string" ? input.revision : undefined,
    );
  });
  app.get<{ Params: { id: string } }>(
    "/nutrition/foods/:id/components",
    (request) => readFoodComponents(user(request), request.params.id),
  );
  app.delete<{
    Params: { id: string; code: string };
    Querystring: { revision?: string };
  }>("/nutrition/foods/:id/nutrients/:code", (request) =>
    resetOverride(
      user(request),
      request.params.id,
      request.params.code,
      request.query.revision,
    ),
  );

  app.get<{ Querystring: { date?: string } }>(
    "/nutrition/day",
    async (request) => {
      const day = request.query.date
        ? validDay(request.query.date)
        : await accountToday(user(request));
      const [result] = await withDayTargets(
        user(request),
        await nutritionDays(user(request), day, day),
      );
      return result;
    },
  );
  app.put("/nutrition/day/completion", async (request, reply) => {
    const input = object(request.body);
    const day = validDay(input.day);
    if (typeof input.complete !== "boolean")
      throw new HttpError(400, "Choose a completion status.");
    await setDayComplete(user(request), day, input.complete);
    return reply.code(204).send();
  });
  app.get<{ Querystring: { days?: string } }>(
    "/nutrition/history",
    async (request) => {
      const days =
        request.query.days === "7" ? 7 : request.query.days === "98" ? 98 : 30;
      const end = await accountToday(user(request)),
        start = shiftDay(end, 1 - days);
      const history = await nutritionDays(user(request), start, end);
      return {
        days: await withDayTargets(
          user(request),
          history.map(({ entries: _entries, ...summary }) => summary),
        ),
      };
    },
  );

  app.post("/nutrition/entries", async (request) => {
    const { input, recorded } = await measuredInput(
      user(request),
      object(request.body),
    );
    return createEntry(user(request), input, recorded, { eatenNow: true });
  });
  app.patch<{ Params: { id: string } }>(
    "/nutrition/entries/:id",
    async (request) => {
      const { id } = request.params;
      const { input, recorded } = await measuredInput(
        user(request),
        object(request.body),
        id,
      );
      return editEntry(user(request), id, input, recorded);
    },
  );
  app.delete<{ Params: { id: string }; Querystring: { revision?: string } }>(
    "/nutrition/entries/:id",
    async (request, reply) => {
      await deleteEntry(
        user(request),
        request.params.id,
        request.query.revision,
      );
      return reply.code(204).send();
    },
  );

  type MealParams = { Params: { id: string } };
  app.get("/nutrition/meals", async (request) => ({
    meals: await readMeals(user(request)),
  }));
  app.post("/nutrition/meals", (request) =>
    saveMeal(user(request), request.body),
  );
  app.put<MealParams>("/nutrition/meals/:id", (request) =>
    saveMeal(user(request), request.body, {
      id: request.params.id,
      revision: object(request.body).revision,
    }),
  );
  app.delete<MealParams & { Querystring: { revision?: string } }>(
    "/nutrition/meals/:id",
    async (request, reply) => {
      await deleteMeal(
        user(request),
        request.params.id,
        request.query.revision,
      );
      return reply.code(204).send();
    },
  );
  app.post("/nutrition/plans/suggest", (request) =>
    suggestMeals(user(request), request.body),
  );
  app.post("/nutrition/plans/adjust", (request) =>
    adjustMeal(user(request), request.body),
  );
  app.post("/nutrition/plans/log", async (request) => {
    const { entries, day } = await logMeal(user(request), request.body, {
      eatenNow: true,
    });
    return {
      entries,
      balance: await readNutritionDayBalance(user(request), day),
    };
  });
  app.get("/nutrition/goals", (request) => readGoals(user(request)));
  app.put("/nutrition/goals", async (request) => {
    const { goals } = await setGoals(user(request), object(request.body));
    return { goals };
  });

  app.get<{ Querystring: { days?: string } }>(
    "/nutrition/nutrients",
    (request) => {
      const period = nutrientPeriods.find(
        (days) => String(days) === (request.query.days ?? "30"),
      );
      if (!period) throw new HttpError(400, "Choose 7, 30 or 90 days.");
      return readNutrientView(user(request), period);
    },
  );
  app.get("/nutrition/nutrient-profile", (request) =>
    readProfile(user(request)),
  );
  app.put("/nutrition/nutrient-profile", (request) =>
    saveSource(user(request), object(request.body).source),
  );
}
