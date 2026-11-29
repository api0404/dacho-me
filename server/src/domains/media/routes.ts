import { convertHeicToJpeg, jpegNameFor, readHeicRequest } from "./heic.js";

import type { FastifyInstance } from "fastify";
import { streamParser } from "../../shared/streams.js";
import type { ApiRoute } from "../../shared/types.js";
import { requireAnyModule } from "../identity/authorization.js";
export async function registerMediaRoutes(app: FastifyInstance) {
  // Existing grants still authorize the standalone media converter.
  app.addHook("onRequest", requireAnyModule("files", "atlas"));
  app.removeAllContentTypeParsers();
  app.addContentTypeParser("*", streamParser);
  app.post<ApiRoute>("/media/convert-heic", async (request, response) => {
    const jpeg = await convertHeicToJpeg(await readHeicRequest(request.raw));
    let sourceName = "photo.heic";
    try {
      sourceName = decodeURIComponent(
        String(request.headers["x-file-name"] || sourceName),
      );
    } catch {
      /* Use the safe default. */
    }
    const filename = jpegNameFor(sourceName);
    response.code(200).headers({
      "Content-Type": "image/jpeg",
      "Content-Length": jpeg.length,
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(filename)}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    });
    response.send(jpeg);
    return response;
  });
}
