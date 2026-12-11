import type { FastifyInstance } from "fastify";
import type { ApiRoute } from "../../shared/types.js";
import { findOwnedLink } from "./link-service.js";
import { publicLink } from "./links.js";
import { serveQr } from "./qr.js";
import {
  activeCollection,
  collectionUrl,
  fileForAccount,
  publicRecord,
} from "./records.js";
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
        const record = await fileForAccount(user.id, resourceId, true);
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
        const bundle = await activeCollection(resourceId, user.id);
        if (!bundle) {
          response.code(404).send({ error: "Collection not found." });
          return;
        }
        await serveQr(
          request,
          response,
          collectionUrl(bundle.id),
          `collection-${bundle.id}-qr`,
        );
      } else {
        const link = await findOwnedLink(user.id, resourceId, true);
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
