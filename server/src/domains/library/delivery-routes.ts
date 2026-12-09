import type { FastifyInstance } from "fastify";
import path from "node:path";
import { uploadDir } from "../../shared/config.js";
import { serveFile } from "../../shared/delivery.js";
import { verifyPassword } from "../../shared/security.js";
import type * as Models from "../../shared/types.js";
import type { ApiRoute } from "../../shared/types.js";
import {
  bundleAccessCookie,
  canTrySharePassword,
  clearSharePasswordAttempts,
  fileAccessCookie,
  mayReadBundle,
  mayReadFile,
} from "./access.js";
import { accessPage, bundlePage, viewPage } from "./pages.js";
import { activeCollection, activeFileByName, bundleFiles } from "./records.js";
import { ensureFinalHash } from "./storage.js";
import { serveBundleZip } from "./zip.js";
import { modulesFor } from "../identity/modules.js";
const fileUserId = async (request: { current: { user: { id: string } } | null }) => {
  const id = request.current?.user.id;
  return id && (await modulesFor(id)).files ? id : undefined;
};
const deliveryCachePolicy = (file: Models.FileRecord) =>
  file.fitness_media
    ? { ...file, visibility: "private" as const }
    : file;
export async function registerDeliveryRoutes(app: FastifyInstance) {
  app.route<ApiRoute>({
    method: ["GET", "HEAD"],
    url: "/media/:name",
    handler: async (request, response) => {
      const userId = await fileUserId(request);
      const mediaName = request.params.name;
      const record = await activeFileByName("stored_name", mediaName);
      if (!record)
        return response.code(404).send({ error: "File not found." });
      if (!await mayReadFile(request, record, userId))
        return response.code(403).send({ error: "This file is private." });
      return serveFile(
        request,
        response,
        deliveryCachePolicy(record),
        path.join(uploadDir, record.stored_name),
        record.mime,
      );
    },
  });
  app.route<ApiRoute>({
    method: ["GET", "HEAD"],
    url: "/download/:name",
    handler: async (request, response) => {
      const userId = await fileUserId(request);
      const downloadName = request.params.name;
      const record = await activeFileByName("stored_name", path.basename(downloadName));
      if (!record)
        return response.code(404).send({ error: "File not found." });
      if (!await mayReadFile(request, record, userId))
        return response.code(403).send({ error: "This file is private." });
      return serveFile(
        request,
        response,
        deliveryCachePolicy(record),
        path.join(uploadDir, record.stored_name),
        record.mime,
        true,
      );
    },
  });
  app.route<ApiRoute>({
    method: ["GET", "HEAD"],
    url: "/download/:name/*",
    handler: async (request, response) => {
      const userId = await fileUserId(request);
      const downloadName = request.params.name;
      const record = await activeFileByName("stored_name", path.basename(downloadName));
      if (!record)
        return response.code(404).send({ error: "File not found." });
      if (!await mayReadFile(request, record, userId))
        return response.code(403).send({ error: "This file is private." });
      return serveFile(
        request,
        response,
        deliveryCachePolicy(record),
        path.join(uploadDir, record.stored_name),
        record.mime,
        true,
      );
    },
  });
  app.route<ApiRoute>({
    method: ["GET", "HEAD"],
    url: "/thumb/:name",
    handler: async (request, response) => {
      const userId = await fileUserId(request);
      const thumbName = request.params.name;
      const record = await activeFileByName("poster_name", thumbName);
      if (
        !record ||
        !await mayReadFile(request, record, userId)
      )
        return response.code(404).send({ error: "Poster not found." });
      return serveFile(
        request,
        response,
        {
          ...deliveryCachePolicy(record),
          mime: "image/jpeg",
          original_name: `${record.original_name}.jpg`,
        },
        path.join(uploadDir, thumbName),
        "image/jpeg",
      );
    },
  });
  app.route<ApiRoute>({
    method: ["GET", "HEAD", "POST"],
    url: "/view/:name",
    handler: async (request, response) => {
      const userId = await fileUserId(request);
      const viewedName = request.params.name;
      const record = await activeFileByName("stored_name", viewedName);
      if (!record)
        return response.code(404).send({ error: "File not found." });
      if (["GET", "HEAD"].includes(request.method)) {
        if (record.visibility === "private" && record.user_id !== userId)
          return response.code(403).send({ error: "This file is private." });
        const locked =
          record.visibility === "protected" &&
          !await mayReadFile(request, record, userId);
        if (!locked) await ensureFinalHash(record);
        response.code(200).headers({
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
        });
        response.send(
          locked
            ? accessPage("Protected file", record.original_name)
            : viewPage(record),
        );
        return;
      }
      if (request.method === "POST" && record.visibility === "protected") {
        const key = `file:${record.id}:${request.headers["x-real-ip"] || request.raw.socket.remoteAddress}`;
        if (!canTrySharePassword(key)) {
          response
            .code(429)
            .headers({ "Content-Type": "text/html; charset=utf-8" });
          response.send(
            accessPage("Protected file", "Too many attempts. Try again later."),
          );
          return;
        }
        const body = new URLSearchParams(String(request.body || ""));
        if (
          !(await verifyPassword(body.get("password"), record.password_hash))
        ) {
          response
            .code(401)
            .headers({ "Content-Type": "text/html; charset=utf-8" });
          response.send(
            accessPage("Protected file", record.original_name, true),
          );
          return;
        }
        clearSharePasswordAttempts(key);
        response.code(303).headers({
          "Set-Cookie": fileAccessCookie(record),
          Location: `/view/${record.stored_name}`,
        });
        response.send();
        return;
      }
      return response.code(404).send({ error: "Not found" });
    },
  });
  app.route<ApiRoute>({
    method: ["GET", "HEAD"],
    url: "/bundle/:id/download",
    handler: async (request, response) => {
      const userId = await fileUserId(request);
      const downloadBundleId = request.params.id;
      const bundle = await activeCollection(downloadBundleId);
      if (!bundle)
        return response.code(404).send({ error: "Collection not found." });
      if (!mayReadBundle(request, bundle, userId))
        return response
          .code(403)
          .send({ error: "This collection is private." });
      const files = await bundleFiles(bundle.id);
      return serveBundleZip(request, response, bundle, files);
    },
  });
  app.route<ApiRoute>({
    method: ["GET", "HEAD", "POST"],
    url: "/bundle/:id",
    handler: async (request, response) => {
      const userId = await fileUserId(request);
      const bundleId = request.params.id;
      const bundle = await activeCollection(bundleId);
      if (!bundle)
        return response.code(404).send({ error: "Collection not found." });
      if (["GET", "HEAD"].includes(request.method)) {
        if (bundle.visibility === "private" && bundle.user_id !== userId)
          return response
            .code(403)
            .send({ error: "This collection is private." });
        const locked =
          bundle.visibility === "protected" &&
          !mayReadBundle(request, bundle, userId);
        response.code(200).headers({
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "private, no-store",
        });
        response.send(
          locked
            ? accessPage(bundle.name, "This collection is password protected.")
            : await bundlePage(bundle),
        );
        return;
      }
      if (request.method === "POST" && bundle.visibility === "protected") {
        const key = `bundle:${bundle.id}:${request.headers["x-real-ip"] || request.raw.socket.remoteAddress}`;
        if (!canTrySharePassword(key)) {
          response
            .code(429)
            .headers({ "Content-Type": "text/html; charset=utf-8" });
          response.send(
            accessPage(bundle.name, "Too many attempts. Try again later."),
          );
          return;
        }
        const body = new URLSearchParams(String(request.body || ""));
        if (
          !(await verifyPassword(body.get("password"), bundle.password_hash))
        ) {
          response
            .code(401)
            .headers({ "Content-Type": "text/html; charset=utf-8" });
          response.send(
            accessPage(
              bundle.name,
              "This collection is password protected.",
              true,
            ),
          );
          return;
        }
        clearSharePasswordAttempts(key);
        response.code(303).headers({
          "Set-Cookie": bundleAccessCookie(bundle),
          Location: `/collection/${bundle.id}`,
        });
        response.send();
        return;
      }
      return response.code(404).send({ error: "Not found" });
    },
  });
}
