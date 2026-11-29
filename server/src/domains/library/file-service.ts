import { rm } from "node:fs/promises";
import path from "node:path";
import { uploadDir } from "../../shared/config.js";
import { db } from "../../shared/database.js";
import { HttpError } from "../../shared/errors.js";
import type * as Models from "../../shared/types.js";
import { publicRecord } from "./records.js";
import { cleanup, expiryFrom, storage } from "./storage.js";

const fileSorts = new Map([
  ["newest", "created_at DESC"],
  ["oldest", "created_at ASC"],
  ["name", "original_name COLLATE NOCASE ASC"],
  ["largest", "size DESC"],
]);

export async function listFiles(
  user: Models.Principal,
  filters: URLSearchParams,
) {
  await cleanup();
  const requestedLimit = Number(filters.get("limit") || 24);
  const requestedOffset = Number(filters.get("offset") || 0);
  const limit = Number.isSafeInteger(requestedLimit)
    ? Math.min(96, Math.max(1, requestedLimit))
    : 24;
  const offset = Number.isSafeInteger(requestedOffset)
    ? Math.min(1000000, Math.max(0, requestedOffset))
    : 0;
  const conditions = ["user_id=?"];
  const parameters = [user.id];
  const query = String(filters.get("q") || "")
    .trim()
    .slice(0, 100);
  const type = String(filters.get("type") || "all");
  const visibility = String(filters.get("visibility") || "all");
  if (query) {
    conditions.push("original_name LIKE ? ESCAPE '\\'");
    parameters.push(`%${query.replace(/[\\%_]/g, "\\$&")}%`);
  }
  if (["image", "video"].includes(type)) {
    conditions.push("mime LIKE ?");
    parameters.push(`${type}/%`);
  } else if (type === "other")
    conditions.push("mime NOT LIKE 'image/%' AND mime NOT LIKE 'video/%'");
  if (["public", "private", "protected"].includes(visibility)) {
    conditions.push("visibility=?");
    parameters.push(visibility);
  }
  const orderBy = fileSorts.get(filters.get("sort") || "") ?? fileSorts.get("newest");
  const where = ` WHERE ${conditions.join(" AND ")}`;
  const total = Number(
    db
      .prepare<unknown[], { count: number }>(
        `SELECT COUNT(*) count FROM files${where}`,
      )
      .get(...parameters)!.count,
  );
  const files = db
    .prepare<unknown[], Models.FileRecord>(
      `SELECT * FROM files${where} ORDER BY ${orderBy}, id ASC LIMIT ? OFFSET ?`,
    )
    .all(...parameters, limit, offset)
    .map(publicRecord);
  return {
    files,
    total,
    hasMore: offset + files.length < total,
    storage: await storage(),
  };
}

export async function updateFiles(
  user: Models.Principal,
  body: Models.MutationBody,
) {
  const ids = [...new Set(Array.isArray(body.ids) ? body.ids.map(String) : [])]
    .filter((value) => /^[A-Za-z0-9_-]+$/.test(value))
    .slice(0, 500);
  if (!ids.length) {
    throw new HttpError(400, "Select at least one file.");
  }
  const set = [];
  const values = [];
  if (body.expiry !== undefined) {
    if (!["permanent", "1h", "1d", "2d", "7d", "30d"].includes(body.expiry)) {
      throw new HttpError(400, "Invalid expiry.");
    }
    set.push("expires_at=?");
    values.push(expiryFrom(body.expiry));
  }
  if (body.visibility !== undefined) {
    if (!["public", "private"].includes(body.visibility)) {
      throw new HttpError(
        400,
        "Bulk visibility can only be public or private.",
      );
    }
    set.push("visibility=?", "password_hash=NULL");
    values.push(body.visibility);
  }
  if (!set.length) {
    throw new HttpError(400, "No changes requested.");
  }
  const placeholders = ids.map(() => "?").join(",");
  const result = db
    .prepare(
      `UPDATE files SET ${set.join(",")} WHERE user_id=? AND id IN (${placeholders})`,
    )
    .run(...values, user.id, ...ids);
  return { updated: Number(result.changes) };
}

export async function deleteFile(user: Models.Principal, resourceId: string) {
  const record = db
    .prepare<unknown[], Models.FileRecord>(
      "SELECT * FROM files WHERE id=? AND user_id=?",
    )
    .get(resourceId, user.id);
  if (!record) {
    throw new HttpError(404, "File not found.");
  }
  await rm(path.join(uploadDir, record.stored_name), { force: true });
  if (record.poster_name)
    await rm(path.join(uploadDir, record.poster_name), { force: true });
  db.prepare("DELETE FROM files WHERE id=?").run(record.id);
  return { deleted: true };
}
