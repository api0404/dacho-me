import type { FastifyInstance, FastifyRequest } from "fastify";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { HttpError } from "../../shared/errors.js";
import { requireAdmin } from "../identity/authorization.js";
import { postgresConnection } from "../../shared/postgres.js";
import { isBuiltIn, scopeForWidget } from "./catalog.js";
import { authorizeWidgetDevelopment } from "./tokens.js";
import { assertWidgetAdmin, developmentScript, draftInput, publishInput, saveWidgetDraft, publishWidgetDevelopment, studioState, studioVersion, validateWidgetSource, sourceInput, widgetName, createWidgetInput, createWidget, listWidgetLibrary, widgetStylesheet, composeWidgetSource } from "./studio.js";

const input = <T>(schema: z.ZodType<T>, value: unknown): T => {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new HttpError(400,"Invalid widget studio input.");
  return parsed.data;
};
const admin = async (request: FastifyRequest) => {
  await requireAdmin(request);
  await assertWidgetAdmin(request.principal!.id);
};
export async function registerWidgetStudioRoutes(app: FastifyInstance) {
  const guard = { onRequest: admin, bodyLimit: 160_000 };
  const query = z.object({widget:widgetName.default("nutrition")});
  app.get("/widgets/studio/stylesheet", guard, () => widgetStylesheet());
  app.get("/widgets/studio/library", guard, request => listWidgetLibrary(request.principal!.id));
  app.post("/widgets/studio/library", guard, request => createWidget(request.principal!.id,input(createWidgetInput,request.body)));
  app.get("/widgets/studio", guard, request => studioState(request.principal!.id,input(query,request.query).widget));
  app.get<{ Params: { id: string } }>("/widgets/studio/versions/:id", guard, request =>
    studioVersion(request.principal!.id,input(query,request.query).widget,input(z.uuid(),request.params.id)));
  app.post("/widgets/studio/validate", guard, async request =>
    validateWidgetSource(await composeWidgetSource(input(z.strictObject({source:sourceInput}),request.body).source)));
  app.post("/widgets/studio/draft", guard, request => saveWidgetDraft(request.principal!.id,input(draftInput,request.body)));
  app.post("/widgets/studio/publish", guard, request => publishWidgetDevelopment(request.principal!.id,input(publishInput,request.body)));
  app.put<{ Params: { id: string } }>("/widgets/studio/devices/:id", guard, async request => {
    const id = input(z.uuid(),request.params.id);
    const { enabled, confirm } = input(z.strictObject({enabled:z.boolean(),confirm:z.literal(true)}),request.body);
    if (!confirm) throw new HttpError(400,"Explicit device consent required.");
    const result = await postgresConnection().query(
      "UPDATE identity.widget_tokens SET development_enabled=$3 WHERE user_id=$1 AND id=$2 AND revoked_at IS NULL AND expires_at>now()",
      [request.principal!.id,id,enabled],
    );
    if (!result.rowCount) throw new HttpError(404,"Active widget credential not found.");
    return { enabled };
  });
  app.get("/widgets/download/development.js", guard, async (_request,reply) => {
    const source = await readFile(new URL("../../../templates/widgets/Development.js",import.meta.url),"utf8");
    return reply.type("text/javascript; charset=utf-8").header("Content-Disposition",'attachment; filename="dacho Nutrition Development.js"').send(source);
  });
  app.get<{ Params: { widget: string } }>("/widgets/download/development/:widget", guard, async (request,reply) => {
    const widget = input(widgetName,request.params.widget);
    await studioState(request.principal!.id,widget);
    const template = await readFile(new URL("../../../templates/widgets/Development.js",import.meta.url),"utf8");
    const source = template.replace('const DEV_WIDGET = "nutrition";', "const DEV_WIDGET = "+JSON.stringify(widget)+";");
    return reply.type("text/javascript; charset=utf-8").header("Content-Disposition",'attachment; filename="dacho '+widget+' Development.js"').send(source);
  });
  app.get<{ Params: { widget: string } }>("/widgets/v1/development/:widget", { config:{rateLimit:{max:30,timeWindow:"1 minute"}} }, async request =>
    {
      const widget = input(widgetName,request.params.widget);
      return developmentScript(await authorizeWidgetDevelopment(request.headers.authorization,isBuiltIn(widget) ? scopeForWidget(widget) : "widgets:nutrition"),widget);
    });
}
