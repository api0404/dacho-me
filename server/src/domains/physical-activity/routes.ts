import { accountOrAddress } from "../../shared/client-address.js";
import type { FastifyInstance } from "fastify";
import rateLimit from "@fastify/rate-limit";
import { z } from "zod";
import { withAccountWrite } from "../identity/account-deletion.js";
import { requireAnyModule } from "../identity/authorization.js";
import { HttpError } from "../../shared/errors.js";
import { providers } from "../../integrations/runtime/registry.js";
import {
  skilineStatus,
  requestSkilineCode,
  connectSkilineCode,
  connectSkilineToken,
  disconnectSkiline,
  refreshSkilineHistory,
} from "../../integrations/jobs/skiline.js";
import { manualInput, annotationInput, parse } from "./model.js";
import {
  saveManual,
  deleteManual,
  listSessions,
  skiDetail,
  getSession,
  updateManual,
  sessionSummary,
  updateActivityAnnotations,
} from "./store.js";
import {
  placeRuleConfig,
  savePlaceRule,
  deletePlaceRule,
  placeSuggestions,
  decidePlaceSuggestion,
  ruleInput,
  decisionInput,
} from "./place-suggestions.js";
const base = "/training/sports";
const page = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(1000000).default(0),
  sport: z.string().max(80).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
});
const params = z.object({ id: z.uuid() });
const email = z.email().max(254);
export async function registerPhysicalActivityRoutes(app: FastifyInstance) {
  // Compatibility grant; independent of actual Boostcamp connection.
  app.addHook("onRequest", requireAnyModule("boostcamp"));
  await app.register(rateLimit, {
    global: false,
    keyGenerator: accountOrAddress,
  });
  const rate = { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } };
  app.get(base, async (r) => {
    const p = parse(page, r.query);
    return listSessions(r.principal!.id, p.limit, p.offset, p);
  });
  app.get(base + "/summary", async (r) => {
    const p = parse(
      z.object({ from: z.iso.date(), to: z.iso.date() }),
      r.query,
    );
    if (p.from > p.to || Date.parse(p.to) - Date.parse(p.from) > 366 * 86400000)
      throw new HttpError(400, "Choose a date range of at most one year.");
    return sessionSummary(r.principal!.id, p.from, p.to);
  });
  app.get(base + "/place-rules", async (r) => placeRuleConfig(r.principal!.id));
  app.put(base + "/place-rules", async (r) =>
    withAccountWrite(r.principal!.id, () =>
      savePlaceRule(r.principal!.id, parse(ruleInput, r.body)),
    ),
  );
  app.delete(base + "/place-rules/:id", async (r) =>
    withAccountWrite(r.principal!.id, () =>
      deletePlaceRule(r.principal!.id, parse(params, r.params).id),
    ),
  );
  app.get(base + "/place-suggestions", async (r) =>
    placeSuggestions(r.principal!.id),
  );
  app.post(base + "/place-suggestions/decision", async (r) =>
    withAccountWrite(r.principal!.id, () =>
      decidePlaceSuggestion(r.principal!.id, parse(decisionInput, r.body)),
    ),
  );
  app.get(base + "/:id", async (r) =>
    getSession(r.principal!.id, parse(params, r.params).id),
  );
  app.post(base, async (r) =>
    withAccountWrite(r.principal!.id, () =>
      saveManual(r.principal!.id, parse(manualInput, r.body)),
    ),
  );
  app.put(base + "/:id", async (r) =>
    withAccountWrite(r.principal!.id, () =>
      updateManual(
        r.principal!.id,
        parse(params, r.params).id,
        parse(manualInput, r.body),
      ),
    ),
  );
  app.patch(base + "/:id/annotations", async (r) =>
    withAccountWrite(r.principal!.id, () =>
      updateActivityAnnotations(
        r.principal!.id,
        parse(params, r.params).id,
        parse(annotationInput, r.body),
      ),
    ),
  );
  app.delete(base + "/:id", async (r) =>
    withAccountWrite(r.principal!.id, () =>
      deleteManual(r.principal!.id, parse(params, r.params).id),
    ),
  );
  app.get(base + "/skiline/:id", async (r) =>
    skiDetail(r.principal!.id, parse(params, r.params).id),
  );
  app.get(base + "/providers", async (r) => ({
    providers,
    skiline: await skilineStatus(r.principal!.id),
  }));
  app.post(base + "/skiline/request-code", rate, async (r) =>
    requestSkilineCode(
      r.principal!.id,
      parse(z.object({ email }), r.body).email,
    ),
  );
  app.post(base + "/skiline/verify-code", rate, async (r) => {
    const p = parse(
      z.object({ email, code: z.string().regex(/^\d{5}$/) }),
      r.body,
    );
    return connectSkilineCode(r.principal!.id, p.email, p.code);
  });
  app.put(base + "/skiline/connection", rate, async (r) => {
    const p = parse(z.object({ token: z.string().max(16384) }), r.body);
    return connectSkilineToken(r.principal!.id, p.token);
  });
  app.delete(base + "/skiline/connection", async (r) =>
    disconnectSkiline(r.principal!.id),
  );
  app.post(base + "/skiline/sync", rate, async (r) => {
    parse(z.strictObject({}), r.body ?? {});
    return refreshSkilineHistory(r.principal!.id);
  });
}
