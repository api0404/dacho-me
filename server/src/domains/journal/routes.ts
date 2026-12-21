import { appHostname } from "../../shared/origins.js";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAnyModule } from "../identity/authorization.js";
import {
  parse,
  entryInput,
  metricInput,
  ruleInput,
  defaultsInput,
  removeInput,
  resolveInput,
  listInput,
} from "./model.js";
import * as journal from "./store.js";

export async function registerJournalRoutes(app: FastifyInstance) {
  app.addHook("onRequest", async (r, reply) => {
    if (r.hostname !== appHostname) return reply.code(404).send();
    await requireAnyModule("journal")(r);
    reply.header("Referrer-Policy", "no-referrer");
  });
  const user = (r: { principal?: { id: string } | null }) => r.principal!.id;
  const params = z.object({ id: z.uuid() });
  const options = { bodyLimit: 64 * 1024 };
  app.get("/journal/entries", (r) =>
    journal.listEntries(user(r), parse(listInput, r.query)),
  );
  app.get("/journal/entries/:id", (r) =>
    journal.getEntry(user(r), parse(params, r.params).id),
  );
  app.post("/journal/entries", options, (r) =>
    journal.saveEntry(user(r), parse(entryInput, r.body)),
  );
  app.delete("/journal/entries", options, (r) =>
    journal.removeEntry(user(r), parse(removeInput, r.body)),
  );
  app.get("/journal/reference-options", (r) =>
    journal.referenceOptions(user(r)),
  );
  app.get("/journal/metrics", (r) => journal.listMetrics(user(r)));
  app.post("/journal/metrics", options, (r) =>
    journal.saveMetric(user(r), parse(metricInput, r.body)),
  );
  app.put("/journal/defaults", options, (r) =>
    journal.saveDefaults(user(r), parse(defaultsInput, r.body)),
  );
  app.get("/journal/rules", (r) => journal.listRules(user(r)));
  app.post("/journal/rules", options, (r) =>
    journal.saveRule(user(r), parse(ruleInput, r.body)),
  );
  app.get("/journal/prompts", (r) => journal.listPrompts(user(r)));
  app.post("/journal/prompts/resolve", options, (r) =>
    journal.resolvePrompt(user(r), parse(resolveInput, r.body)),
  );
}
