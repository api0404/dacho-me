import type { FastifyInstance } from "fastify";
import { streamParser } from "../../shared/streams.js";
import { requireBrowser, requireModule } from "../identity/authorization.js";
import { registerCollectionRoutes } from "./collection-routes.js";
import { registerFileRoutes } from "./file-routes.js";
import { registerLinkRoutes } from "./link-routes.js";
import { registerQrRoutes } from "./qr-routes.js";
import { registerUploadRoutes } from "./upload-routes.js";
export async function registerLibraryRoutes(app: FastifyInstance) {
  await app.register(async (browser) => {
    browser.addHook("onRequest", requireBrowser);
    browser.addHook("onRequest", requireModule("files"));
    await browser.register(registerFileRoutes);
    await browser.register(registerCollectionRoutes);
    await browser.register(registerLinkRoutes);
    await browser.register(registerQrRoutes);
  });
  await app.register(async (uploads) => {
    uploads.addHook("onRequest", requireModule("files"));
    uploads.addContentTypeParser(
      /^multipart\/form-data|^application\/octet-stream/,
      streamParser,
    );
    await uploads.register(registerUploadRoutes);
  });
}
