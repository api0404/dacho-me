import type { FastifyInstance } from "fastify";
import { shortNotFoundPage } from "../domains/library/links.js";
import { db } from "../shared/database.js";
import { now } from "../shared/security.js";
import type { ApiRoute, LinkRecord } from "../shared/types.js";
export async function registerShortLinkHost(app: FastifyInstance) {
  app.addHook("onRoute", (route) => {
    route.constraints = {
      ...route.constraints,
      host: /^s\.dacho\.me(?::\d+)?$/i,
    };
  });
  app.addHook("onRequest", async (_req, reply) => {
    reply.headers({
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    });
  });
  app.get("/", async (_req, reply) =>
    reply.redirect("https://app.dacho.me/files#links", 302),
  );
  app.get<ApiRoute>("/:slug", async (request, reply) => {
    const slug = request.params.slug;
    const link = /^[A-Za-z0-9_-]{3,64}$/.test(slug)
      ? db
          .prepare<unknown[], LinkRecord>(
            "SELECT * FROM short_links WHERE slug=? AND (expires_at IS NULL OR expires_at>?)",
          )
          .get(slug, now())
      : undefined;
    if (!link)
      return reply
        .code(404)
        .type("text/html; charset=utf-8")
        .send(shortNotFoundPage);
    if (request.method === "GET")
      db.prepare(
        "UPDATE short_links SET access_count=access_count+1,last_accessed_at=? WHERE id=?",
      ).run(now(), link.id);
    return reply.redirect(link.target, 302);
  });
}
