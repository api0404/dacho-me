import type { FastifyInstance } from "fastify";
import rateLimit from "@fastify/rate-limit";
import { registerNotionSetup } from "./notion-setup.js";
import { registerNotionActivity } from "./notion-activity.js";
import { db } from "../../shared/database.js";
import { HttpError } from "../../shared/errors.js";
import { requireAnyModule } from "../identity/authorization.js";
import { changeBoostcampConnection } from "../boostcamp/routes.js";
import { connection, ensureConnection, schedule, seal } from "../boostcamp/storage.js";
import { Notion } from "../nutrition/notion.js";

export async function registerNotionConnection(app: FastifyInstance) {
  app.addHook("onRequest", async (request, reply) => {
    reply.header("X-Robots-Tag", "noindex, nofollow");
    await requireAnyModule("boostcamp", "nutrition", "weight")(request);
  });
  await app.register(rateLimit, { global: false, keyGenerator: request => request.principal?.id || request.ip });
  registerNotionSetup(app);
  registerNotionActivity(app);
  app.get("/account/notion", async request => ({
    connected: !!connection(request.principal!.id)?.notion_secret,
  }));
  app.put<{ Body: { token?: string } }>("/account/notion", async request => {
    const userId = request.principal!.id;
    const token = request.body?.token;
    if (typeof token !== "string" || !/^[A-Za-z0-9_-]{20,256}$/.test(token.trim()))
      throw new HttpError(400, "Enter a valid Notion integration token.");
    const candidate = token.trim();
    await changeBoostcampConnection(userId, async () => {
      // Verify the credential independently. Individual data sources are validated in each module.
      await new Notion(candidate).request("/users/me");
      db.transaction(() => {
        ensureConnection(userId);
        db.prepare("UPDATE boostcamp_connections SET notion_secret=?,last_error=NULL WHERE user_id=?")
          .run(seal(userId, "notion", candidate), userId);
        schedule(userId);
      })();
    });
    return { connected: true };
  });
  app.delete("/account/notion", async request => {
    const userId = request.principal!.id;
    await changeBoostcampConnection(userId, async () => {
      db.prepare("UPDATE boostcamp_connections SET notion_secret=NULL,next_run=NULL,last_error=NULL WHERE user_id=?").run(userId);
    });
    return { connected: false };
  });
}
