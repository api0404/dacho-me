import { db } from "../../shared/database.js";
import type * as Models from "../../shared/types.js";

import type { FastifyInstance } from "fastify";
import { now } from "../../shared/security.js";
import type { ApiRoute } from "../../shared/types.js";
import { publicLink } from "./links.js";
import { serveQr } from "./qr.js";
import { publicBundle, publicRecord } from "./records.js";
export async function registerQrRoutes(app: FastifyInstance) {
  app.route<ApiRoute>({
    method: ["GET", "HEAD"],
    url: "/qr/:type/:id",
    handler: async (request, response) => {
      const user = request.principal!;
      const type = request.params.type,
        resourceId = request.params.id;
      if (!["file", "collection", "link"].includes(type))
        return response.code(404).send({ error: "Not found" });
      if (type === "file") {
        const record = db
          .prepare<unknown[], Models.FileRecord>(
            "SELECT * FROM files WHERE id=? AND user_id=? AND (expires_at IS NULL OR expires_at>?)",
          )
          .get(resourceId, user.id, now());
        if (!record) {
          response.code(404).send({ error: "File not found." });
          return;
        }
        await serveQr(
          request,
          response,
          publicRecord(record).url,
          `file-${record.id}-qr`,
        );
      } else if (type === "collection") {
        const bundle = db
          .prepare<unknown[], Models.BundleRecord>(
            "SELECT * FROM bundles WHERE id=? AND user_id=? AND (expires_at IS NULL OR expires_at>?)",
          )
          .get(resourceId, user.id, now());
        if (!bundle) {
          response.code(404).send({ error: "Collection not found." });
          return;
        }
        await serveQr(
          request,
          response,
          publicBundle(bundle).url,
          `collection-${bundle.id}-qr`,
        );
      } else {
        const link = db
          .prepare<unknown[], Models.LinkRecord>(
            "SELECT * FROM short_links WHERE id=? AND user_id=? AND (expires_at IS NULL OR expires_at>?)",
          )
          .get(resourceId, user.id, now());
        if (!link) {
          response.code(404).send({ error: "Short link not found." });
          return;
        }
        await serveQr(
          request,
          response,
          publicLink(link).url,
          `link-${link.slug}-qr`,
        );
      }
      return;
    },
  });
}
