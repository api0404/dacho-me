import { registerWidgetStudioRoutes } from "./studio-routes.js";
import type { FastifyInstance } from "fastify";
import rateLimit from "@fastify/rate-limit";
import { bundledWidget } from "./studio.js";
import { z } from "zod";
import { isBuiltIn, moduleForScope, widgetCatalog, widgetScopes } from "./catalog.js";
import { readGymWidget, readNextWorkoutWidget, readWeightWidget } from "./overview.js";
import { activeWidgetAdmin } from "./studio.js";
import { HttpError } from "../../shared/errors.js";
import { requireAnyModule } from "../identity/authorization.js";
import { authorizeWidget, createWidgetToken, listWidgetTokens, nutritionScope, revokeWidgetToken } from "./tokens.js";
import { readNutritionWidget } from "./nutrition.js";

export async function registerWidgetRoutes(app: FastifyInstance) {
  await app.register(rateLimit, { global: false });
  app.addHook("onRequest", async (_request, reply) => {
    reply.header("Cache-Control", "private, no-store").header("X-Robots-Tag", "noindex, nofollow");
  });
  const browser = requireAnyModule("nutrition","boostcamp","weight");
  const rate = { rateLimit: { max: 30, timeWindow: "1 minute" } };
  app.get("/widgets/v1/nutrition", { config: rate }, async request =>
    readNutritionWidget(await authorizeWidget(request.headers.authorization, nutritionScope)),
  );
  app.get("/widgets/v1/gym-occupancy", { config: rate }, async request => {
    const user = await authorizeWidget(request.headers.authorization,"widgets:gym-occupancy");
    return readGymWidget(user,await activeWidgetAdmin(user));
  });
  app.get("/widgets/v1/next-workout", { config: rate }, async request =>
    readNextWorkoutWidget(await authorizeWidget(request.headers.authorization,"widgets:next-workout")));
  app.get("/widgets/v1/body-weight", { config: rate }, async request =>
    readWeightWidget(await authorizeWidget(request.headers.authorization,"widgets:body-weight")));
  app.get("/widgets/tokens", { onRequest: browser }, async request =>
    ({ credentials: await listWidgetTokens(request.principal!.id) }),
  );
  app.post("/widgets/tokens", { onRequest: browser, config: rate }, async request => {
    const input = z.object({ label: z.string().trim().min(1).max(80), scope:z.enum(widgetScopes).default(nutritionScope) }).strict().safeParse(request.body);
    if (!input.success) throw new HttpError(400, "Enter a device label.");
    await requireAnyModule(moduleForScope(input.data.scope))(request);
    return createWidgetToken(request.principal!.id, input.data.label, input.data.scope);
  });
  app.delete<{ Params: { id: string } }>("/widgets/tokens/:id", { onRequest: browser }, async (request, reply) => {
    if (!z.uuid().safeParse(request.params.id).success) throw new HttpError(400, "Invalid credential ID.");
    await revokeWidgetToken(request.principal!.id, request.params.id);
    return reply.code(204).send();
  });
  app.get<{ Params: { widget: string } }>("/widgets/download/:widget.js", { onRequest: browser }, async (request, reply) => {
    const widget = request.params.widget;
    if (!isBuiltIn(widget)) throw new HttpError(404,"Widget not found.");
    await requireAnyModule(widgetCatalog[widget].module)(request);
    const script = await bundledWidget(widget);
    return reply.type("text/javascript; charset=utf-8")
      .header("Content-Disposition", 'attachment; filename="dacho '+widget+'.js"').send(script);
  });
  await registerWidgetStudioRoutes(app);
}
