import type { FastifyInstance } from "fastify";
import path from "node:path";
import { uploadDir } from "../../shared/config.js";
import { db } from "../../shared/database.js";
import { serveFile } from "../../shared/delivery.js";
import { now, verifyPassword } from "../../shared/security.js";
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
import { hasFitnessAssociation } from "./records.js";
import { ensureFinalHash } from "./storage.js";
import { serveBundleZip } from "./zip.js";
import { modulesFor } from "../identity/modules.js";
const fileUserId = (request: { current: { user: { id: string } } | null }) => {
  const id = request.current?.user.id;
  return id && modulesFor(id).files ? id : undefined;
};
const deliveryCachePolicy = (file: Models.FileRecord) =>
  hasFitnessAssociation(file.id)
    ? { ...file, visibility: "private" as const }
    : file;
export async function registerDeliveryRoutes(app: FastifyInstance) {
  app.route<ApiRoute>({
    method: ["GET", "HEAD"],
    url: "/media/:name",
    handler: async (request, response) => {
      const userId = fileUserId(request);
      const mediaName = request.params.name;
      const record = db
        .prepare<unknown[], Models.FileRecord>(
          "SELECT * FROM files WHERE stored_name=?",
        )
        .get(mediaName);
      if (!record || (record.expires_at && record.expires_at <= now()))
        return response.code(404).send({ error: "File not found." });
      if (!mayReadFile(request, record, userId))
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
      const userId = fileUserId(request);
      const downloadName = request.params.name;
      const record = db
        .prepare<unknown[], Models.FileRecord>(
          "SELECT * FROM files WHERE stored_name=?",
        )
        .get(path.basename(downloadName));
      if (!record || (record.expires_at && record.expires_at <= now()))
        return response.code(404).send({ error: "File not found." });
      if (!mayReadFile(request, record, userId))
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
      const userId = fileUserId(request);
      const downloadName = request.params.name;
      const record = db
        .prepare<unknown[], Models.FileRecord>(
          "SELECT * FROM files WHERE stored_name=?",
        )
        .get(path.basename(downloadName));
      if (!record || (record.expires_at && record.expires_at <= now()))
        return response.code(404).send({ error: "File not found." });
      if (!mayReadFile(request, record, userId))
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
      const userId = fileUserId(request);
      const thumbName = request.params.name;
      const record = db
        .prepare<unknown[], Models.FileRecord>(
          "SELECT * FROM files WHERE poster_name=?",
        )
        .get(thumbName);
      if (
        !record ||
        (record.expires_at && record.expires_at <= now()) ||
        !mayReadFile(request, record, userId)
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
      const userId = fileUserId(request);
      const viewedName = request.params.name;
      const record = db
        .prepare<unknown[], Models.FileRecord>(
          "SELECT * FROM files WHERE stored_name=?",
        )
        .get(viewedName);
      if (!record || (record.expires_at && record.expires_at <= now()))
        return response.code(404).send({ error: "File not found." });
      if (["GET", "HEAD"].includes(request.method)) {
        if (record.visibility === "private" && record.user_id !== userId)
          return response.code(403).send({ error: "This file is private." });
        const locked =
          record.visibility === "protected" &&
          !mayReadFile(request, record, userId);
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
      const userId = fileUserId(request);
      const downloadBundleId = request.params.id;
      const bundle = db
        .prepare<unknown[], Models.BundleRecord>(
          "SELECT * FROM bundles WHERE id=? AND (expires_at IS NULL OR expires_at>?)",
        )
        .get(downloadBundleId, now());
      if (!bundle)
        return response.code(404).send({ error: "Collection not found." });
      if (!mayReadBundle(request, bundle, userId))
        return response
          .code(403)
          .send({ error: "This collection is private." });
      const files = db
        .prepare<unknown[], Models.FileRecord>(
          "SELECT f.* FROM files f JOIN bundle_files bf ON bf.file_id=f.id JOIN bundles b ON b.id=bf.bundle_id AND b.user_id=f.user_id WHERE bf.bundle_id=? AND (f.expires_at IS NULL OR f.expires_at>?) ORDER BY bf.position,f.created_at",
        )
        .all(bundle.id, now());
      return serveBundleZip(request, response, bundle, files);
    },
  });
  app.route<ApiRoute>({
    method: ["GET", "HEAD", "POST"],
    url: "/bundle/:id",
    handler: async (request, response) => {
      const userId = fileUserId(request);
      const bundleId = request.params.id;
      const bundle = db
        .prepare<unknown[], Models.BundleRecord>(
          "SELECT * FROM bundles WHERE id=? AND (expires_at IS NULL OR expires_at>?)",
        )
        .get(bundleId, now());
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
            : bundlePage(bundle),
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
