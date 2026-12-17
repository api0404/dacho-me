import { registerWidgetStudioRoutes } from "./studio-routes.js";
import type { FastifyInstance } from "fastify";
import rateLimit from "@fastify/rate-limit";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { HttpError } from "../../shared/errors.js";
import { requireAnyModule } from "../identity/authorization.js";
import { authorizeWidget, createWidgetToken, listWidgetTokens, nutritionScope, revokeWidgetToken } from "./tokens.js";
import { readNutritionWidget } from "./nutrition.js";

export async function registerWidgetRoutes(app: FastifyInstance) {
  await app.register(rateLimit, { global: false });
  app.addHook("onRequest", async (_request, reply) => {
    reply.header("Cache-Control", "private, no-store").header("X-Robots-Tag", "noindex, nofollow");
  });
  const browser = requireAnyModule("nutrition");
  const rate = { rateLimit: { max: 30, timeWindow: "1 minute" } };
  app.get("/widgets/v1/nutrition", { config: rate }, async request =>
    readNutritionWidget(await authorizeWidget(request.headers.authorization, nutritionScope)),
  );
  app.get("/widgets/tokens", { onRequest: browser }, async request =>
    ({ credentials: await listWidgetTokens(request.principal!.id) }),
  );
  app.post("/widgets/tokens", { onRequest: browser, config: rate }, async request => {
    const input = z.object({ label: z.string().trim().min(1).max(80) }).strict().safeParse(request.body);
    if (!input.success) throw new HttpError(400, "Enter a device label.");
    return createWidgetToken(request.principal!.id, input.data.label, nutritionScope);
  });
  app.delete<{ Params: { id: string } }>("/widgets/tokens/:id", { onRequest: browser }, async (request, reply) => {
    if (!z.uuid().safeParse(request.params.id).success) throw new HttpError(400, "Invalid credential ID.");
    await revokeWidgetToken(request.principal!.id, request.params.id);
    return reply.code(204).send();
  });
  app.get("/widgets/download/nutrition.js", { onRequest: browser }, async (_request, reply) => {
    const script = await readFile(new URL("../../../templates/widgets/Nutrition.js", import.meta.url), "utf8");
    return reply.type("text/javascript; charset=utf-8")
      .header("Content-Disposition", 'attachment; filename="dacho Nutrition.js"').send(script);
  });
  await registerWidgetStudioRoutes(app);
}
