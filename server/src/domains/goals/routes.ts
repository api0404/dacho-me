import { recordsChanged } from "../../shared/record-events.js";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { requireBrowser } from "../identity/authorization.js";
import { modulesFor } from "../identity/modules.js";
import { notionFor } from "../integrations/notion/connection.js";
import { HttpError } from "../../shared/errors.js";
import { serialize } from "../../shared/serialize.js";
import { uuid } from "../integrations/notion/client.js";
import { sourcesFor } from "./store.js";
import { goalOverview } from "./service.js";
import {
  configureGoalSources, setupGoalSources, importLegacyGoals, createMilestone,
  updateMilestone, deleteMilestone, saveGoal, deleteGoal,
} from "./commands.js";

type IdParams = { Params: { id: string } };
const write = (request: FastifyRequest, action: (user: string) => Promise<unknown>) =>
  serialize("goals:" + request.principal!.id, async () => {
    const result=await action(request.principal!.id);
    recordsChanged(request.principal!.id);
    return result;
  });

export async function registerGoalRoutes(app: FastifyInstance) {
  app.addHook("onRequest", async request => {
    await requireBrowser(request);
    const grants = modulesFor(request.principal!.id);
    if (!["GET", "HEAD"].includes(request.method) && !grants.weight && !grants.boostcamp)
      throw new HttpError(403, "Tracking access is required.");
  });
  app.get("/goals/overview", request =>
    serialize("goals:" + request.principal!.id, () => goalOverview(request.principal!.id)));
  app.get("/goals/settings", async request => ({
    connected: !!notionFor(request.principal!.id), sources: sourcesFor(request.principal!.id),
  }));
  app.put("/goals/settings", request => write(request, user => configureGoalSources(user, request.body)));
  app.post("/goals/setup", request => write(request, user => setupGoalSources(user, request.body)));
  app.post("/goals/import", request => write(request, user => importLegacyGoals(user, request.body)));
  app.post("/goals/milestones", request => write(request, user => createMilestone(user, request.body)));
  app.put<IdParams>("/goals/milestones/:id", request =>
    write(request, user => updateMilestone(user, request.params.id, request.body)));
  app.delete<IdParams>("/goals/milestones/:id", request =>
    write(request, user => deleteMilestone(user, request.params.id)));
  app.post("/goals", request => write(request, user => saveGoal(user, request.body)));
  app.put<IdParams>("/goals/:id", request =>
    write(request, user => saveGoal(user, request.body, uuid(request.params.id))));
  app.delete<IdParams>("/goals/:id", request =>
    write(request, user => deleteGoal(user, request.params.id)));
}
