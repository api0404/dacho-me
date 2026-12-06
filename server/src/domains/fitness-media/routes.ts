import type { FastifyInstance } from "fastify";
import path from "node:path";
import { z } from "zod";
import { uploadDir } from "../../shared/config.js";
import { serveFile } from "../../shared/delivery.js";
import { HttpError } from "../../shared/errors.js";
import { requireBrowser } from "../identity/authorization.js";
import { writeReceipt } from "../integrations/write-receipt.js";
import { authorizeMedia } from "./file-policy.js";
import { area, category, createInput, filters, resourceId, updateInput, validated } from "./contracts.js";
import { attachmentCounts, createMedia, libraryCandidates, listMedia, mediaFile, removeMedia, updateMedia } from "./service.js";

type Route = { Params: { area: string; id: string; variant: string } };
const picker = z.strictObject({
  category,
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  sharing: z.enum(["true", "false"]).optional(),
});

export async function registerFitnessMediaRoutes(app: FastifyInstance) {
  app.addHook("onRequest", requireBrowser);
  app.get<Route>("/fitness-media/:area", request =>
    listMedia(request.principal!.id, validated(area, request.params.area), validated(filters, request.query), true));
  app.get<Route>("/fitness-media/:area/library", request => {
    const input = validated(picker, request.query);
    const name = request.headers["x-library-filename"];
    let search = "";
    try {
      if (typeof name === "string") search = decodeURIComponent(name);
    } catch { throw new HttpError(400, "Invalid filename search."); }
    return libraryCandidates(request.principal!.id, validated(area, request.params.area),
      input.category, validated(z.string().trim().max(100), search), input.offset, input.sharing === "true");
  });
  app.get("/fitness-media/training/counts", request => attachmentCounts(request.principal!.id));
  app.post<Route>("/fitness-media/:area", (request, reply) => {
    const user = request.principal!.id, kind = validated(area, request.params.area);
    authorizeMedia(user, kind);
    const { requestId, ...input } = validated(createInput, request.body);
    reply.code(201);
    return requestId
      ? writeReceipt(user, "fitness-media-create", requestId, { kind, input }, () => createMedia(user, kind, input))
      : createMedia(user, kind, input);
  });
  app.patch<Route>("/fitness-media/:area/items/:id", request =>
    updateMedia(request.principal!.id, validated(area, request.params.area), validated(resourceId, request.params.id),
      validated(updateInput, request.body)));
  app.delete<Route>("/fitness-media/:area/items/:id", request =>
    removeMedia(request.principal!.id, validated(area, request.params.area), validated(resourceId, request.params.id)));
  app.get<Route>("/fitness-media/:area/items/:id/:variant", { exposeHeadRoute: true }, async (request, reply) => {
    const variant = validated(z.enum(["media", "poster", "download"]), request.params.variant);
    const file = mediaFile(request.principal!.id, validated(area, request.params.area), validated(resourceId, request.params.id));
    if (variant === "poster" && !file.poster_name) throw new HttpError(404, "Preview not available.");
    const record = variant === "poster"
      ? { ...file, mime: "image/jpeg", stored_name: file.poster_name! }
      : file;
    // Fitness views always use session authentication and no-store, even when
    // a photo has a separate, deliberately shared Library link.
    try {
      return await serveFile(request, reply, { ...record, visibility: "private" },
        path.join(uploadDir, record.stored_name), record.mime, variant === "download");
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT")
        throw new HttpError(404, "Library file not found.");
      throw error;
    }
  });
}
