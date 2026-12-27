import { recordsChanged } from "../../shared/record-events.js";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { requireBrowser } from "../identity/authorization.js";
import { modulesFor } from "../identity/modules.js";
import { HttpError } from "../../shared/errors.js";
import { serialize } from "../../shared/serialize.js";
import { goalOverview } from "./service.js";
import { readGoalDefinitions } from "./store.js";
import {
  createMilestone,
  updateMilestone,
  deleteMilestone,
  saveGoal,
  deleteGoal,
} from "./commands.js";

type IdParams = { Params: { id: string } };
const write = (
  request: FastifyRequest,
  action: (user: string) => Promise<unknown>,
) =>
  serialize("goals:" + request.principal!.id, async () => {
    const result = await action(request.principal!.id);
    recordsChanged(request.principal!.id);
    return result;
  });

export async function registerGoalRoutes(app: FastifyInstance) {
  app.addHook("onRequest", async (request) => {
    await requireBrowser(request);
    const grants = await modulesFor(request.principal!.id);
    if (
      !["GET", "HEAD"].includes(request.method) &&
      !grants.weight &&
      !grants.boostcamp
    )
      throw new HttpError(403, "Tracking access is required.");
  });
  app.get("/goals/overview", (request) =>
    serialize("goals:" + request.principal!.id, () =>
      goalOverview(request.principal!.id),
    ),
  );
  app.post("/goals/milestones", (request) =>
    write(request, (user) => createMilestone(user, request.body)),
  );
  app.put<IdParams>("/goals/milestones/:id", (request) =>
    write(request, (user) =>
      updateMilestone(user, request.params.id, request.body),
    ),
  );
  app.delete<IdParams>("/goals/milestones/:id", (request) =>
    write(request, (user) => deleteMilestone(user, request.params.id)),
  );
  app.post("/goals", (request) =>
    write(request, (user) => saveGoal(user, request.body)),
  );
  app.put<IdParams>("/goals/:id", (request) =>
    write(request, (user) => saveGoal(user, request.body, request.params.id)),
  );
  app.get<IdParams>("/goals/:id/history", (request) =>
    readGoalDefinitions(request.principal!.id, request.params.id, 20, 0),
  );
  app.delete<IdParams>("/goals/:id", (request) =>
    write(request, (user) => deleteGoal(user, request.params.id)),
  );
}
