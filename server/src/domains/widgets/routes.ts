import { accountOrAddress } from "../../shared/client-address.js";
import { registerWidgetDeviceRoutes } from "./device-routes.js";
import { registerWidgetStudioRoutes } from "./studio-routes.js";
import type { FastifyInstance } from "fastify";
import rateLimit from "@fastify/rate-limit";
import { z } from "zod";
import { HttpError } from "../../shared/errors.js";
import { requireBrowser } from "../identity/authorization.js";
import {
  bundledWidget,
  widgetDefinition,
  widgetLibrary,
  widgetName,
} from "./studio.js";
import {
  authorizeWidget,
  createWidgetToken,
  listWidgetTokens,
  revokeWidgetToken,
  approveWidgetTokenBindings,
} from "./tokens.js";
import {
  executeBindings,
  validateBindings,
  bindingsSchema,
} from "./bindings.js";

export async function registerWidgetRoutes(app: FastifyInstance) {
  await app.register(rateLimit, {
    global: false,
    keyGenerator: accountOrAddress,
  });
  app.addHook("onRequest", async (_request, reply) => {
    reply
      .header("Cache-Control", "private, no-store")
      .header("X-Robots-Tag", "noindex, nofollow");
  });
  const browser = { onRequest: requireBrowser };
  const rate = { rateLimit: { max: 30, timeWindow: "1 minute" } };
  const input = <T>(schema: z.ZodType<T>, raw: unknown): T => {
    const result = schema.safeParse(raw);
    if (!result.success) throw new HttpError(400, "Invalid widget input.");
    return result.data;
  };
  app.get<{ Params: { widget: string } }>(
    "/widgets/v1/data/:widget",
    { config: rate },
    async (request) => {
      const widget = input(widgetName, request.params.widget);
      const { user, definition } = await authorizeWidget(
        request.headers.authorization,
        widget,
      );
      return {
        schemaVersion: 1,
        widget,
        generatedAt: new Date().toISOString(),
        refreshMinutes: definition.configuration.refreshMinutes,
        data: await executeBindings(user, definition.configuration.bindings),
      };
    },
  );
  app.get("/widgets/library", browser, async (request) => {
    const user = request.principal!.id;
    const library = await widgetLibrary(user);
    const widgets = [];
    for (const entry of library.widgets) {
      try {
        await validateBindings(user, entry.configuration.bindings);
        widgets.push(entry);
      } catch {
        /* Unavailable data sources are not offered. */
      }
    }
    return { widgets };
  });
  app.get("/widgets/tokens", browser, async (request) => ({
    credentials: await listWidgetTokens(request.principal!.id),
  }));
  app.post("/widgets/tokens", { ...browser, config: rate }, async (request) => {
    const { label, widget, bindings } = input(
      z.strictObject({
        label: z.string().trim().min(1).max(80),
        widget: widgetName,
        bindings: bindingsSchema,
        confirm: z.literal(true),
      }),
      request.body,
    );
    return createWidgetToken(request.principal!.id, label, widget, bindings);
  });
  app.put<{ Params: { id: string } }>(
    "/widgets/tokens/:id/bindings",
    browser,
    async (request) => {
      const { bindings } = input(
        z.strictObject({ bindings: bindingsSchema, confirm: z.literal(true) }),
        request.body,
      );
      return approveWidgetTokenBindings(
        request.principal!.id,
        input(z.uuid(), request.params.id),
        bindings,
      );
    },
  );
  app.delete<{ Params: { id: string } }>(
    "/widgets/tokens/:id",
    browser,
    async (request, reply) => {
      await revokeWidgetToken(
        request.principal!.id,
        input(z.uuid(), request.params.id),
      );
      return reply.code(204).send();
    },
  );
  app.get<{ Params: { widget: string } }>(
    "/widgets/download/:widget.js",
    browser,
    async (request, reply) => {
      const widget = input(widgetName, request.params.widget),
        user = request.principal!.id;
      const def = await widgetDefinition(user, widget);
      if (!def.builtIn)
        throw new HttpError(
          404,
          "Use the Development loader for a custom widget.",
        );
      await validateBindings(user, def.configuration.bindings);
      const source = await bundledWidget(widget, user);
      return reply
        .type("text/javascript; charset=utf-8")
        .header(
          "Content-Disposition",
          'attachment; filename="dacho ' + widget + '.js"',
        )
        .send(source);
    },
  );
  await registerWidgetDeviceRoutes(app);
  await registerWidgetStudioRoutes(app);
}
