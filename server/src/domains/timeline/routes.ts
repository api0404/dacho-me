import { appHostname } from "../../shared/origins.js";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { HttpError } from "../../shared/errors.js";
import { requireBrowser } from "../identity/authorization.js";
import { activeMcpUser, scopeEnabled } from "../integrations/oauth.js";
import { timelineInput } from "./model.js";
import { readTimeline } from "./service.js";
export async function registerTimelineRoutes(app: FastifyInstance) {
  app.get("/timeline", async (r, reply) => {
    if (r.hostname !== appHostname) return reply.code(404).send();
    await requireBrowser(r);
    const user = r.principal!.id,
      account = await activeMcpUser(user);
    if (!account) throw new HttpError(403, "Account is unavailable.");
    const input = z
      .strictObject({
        from: timelineInput.from,
        to: timelineInput.to,
        sources: z
          .string()
          .optional()
          .transform((s) => (s ? s.split(",") : undefined)),
        mode: z.enum(["detail", "summary"]).default("detail"),
      })
      .safeParse(r.query);
    if (!input.success) throw new HttpError(400, "Invalid timeline range.");
    const { mode, ...query } = input.data;
    const parsed = z.strictObject(timelineInput).safeParse(query);
    if (!parsed.success) throw new HttpError(400, "Invalid timeline source.");
    reply
      .header("Cache-Control", "no-store")
      .header("Referrer-Policy", "no-referrer");
    return readTimeline(
      user,
      parsed.data,
      (scope) => scopeEnabled(account.grants, scope),
      mode === "summary",
    );
  });
}
