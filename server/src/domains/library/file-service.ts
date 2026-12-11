import { postgresConnection } from "../../shared/postgres.js";
import { cleanupAccountFiles } from "../identity/account-deletion.js";
import { changeLibrarySharing } from "./collection-service.js";
import { HttpError } from "../../shared/errors.js";
import type * as Models from "../../shared/types.js";
import { fileColumns, publicRecord } from "./records.js";
import { cleanup, expiryFrom, storage } from "./storage.js";

const fileSorts = new Map([
  ["newest", "f.created_at DESC"],
  ["oldest", "f.created_at ASC"],
  ["name", "lower(original_name) ASC"],
  ["largest", "f.size DESC"],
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
  const conditions = [
    "f.user_id=$1",
    "f.status='ready'",
    "(f.expires_at IS NULL OR f.expires_at>CURRENT_TIMESTAMP)",
  ];
  const parameters = [user.id];
  const query = String(filters.get("q") || "")
    .trim()
    .slice(0, 100);
  const type = String(filters.get("type") || "all");
  const visibility = String(filters.get("visibility") || "all");
  if (query) {
    parameters.push(query);
    conditions.push(
      `strpos(lower(f.original_name),lower($${parameters.length}))>0`,
    );
  }
  if (["image", "video"].includes(type)) {
    parameters.push(`${type}/%`);
    conditions.push(`mime LIKE $${parameters.length}`);
  } else if (type === "other")
    conditions.push("mime NOT LIKE 'image/%' AND mime NOT LIKE 'video/%'");
  if (["public", "private", "protected"].includes(visibility)) {
    parameters.push(visibility);
    conditions.push(`visibility=$${parameters.length}`);
  }
  const orderBy =
    fileSorts.get(filters.get("sort") || "") ?? fileSorts.get("newest");
  const where = ` WHERE ${conditions.join(" AND ")}`;
  const db = postgresConnection();
  const [
    {
      rows: [size],
    },
    { rows },
  ] = await Promise.all([
    db.query<{ count: string }>(
      `SELECT COUNT(*) AS count FROM library.files f${where}`,
      parameters,
    ),
    db.query<Models.FileRecord>(
      `
      SELECT ${fileColumns} FROM library.files f${where} ORDER BY ${orderBy}, f.id
      LIMIT $${parameters.length + 1} OFFSET $${parameters.length + 2}
    `,
      [...parameters, limit, offset],
    ),
  ]);
  const total = Number(size!.count),
    files = rows.map(publicRecord);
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
  const set: string[] = [];
  const values: (string | Date | null)[] = [];
  if (body.expiry !== undefined) {
    if (!["permanent", "1h", "1d", "2d", "7d", "30d"].includes(body.expiry)) {
      throw new HttpError(400, "Invalid expiry.");
    }
    const expiry = expiryFrom(body.expiry);
    values.push(expiry === null ? null : new Date(expiry));
    set.push(`expires_at=$${values.length}`);
  }
  if (body.visibility !== undefined) {
    if (!["public", "private"].includes(body.visibility)) {
      throw new HttpError(
        400,
        "Bulk visibility can only be public or private.",
      );
    }
    values.push(body.visibility);
    set.push(`visibility=$${values.length}`, "password_hash=NULL");
  }
  if (!set.length) {
    throw new HttpError(400, "No changes requested.");
  }
  const { rowCount } = await changeLibrarySharing(user.id, () =>
    postgresConnection().query(
      `
    UPDATE library.files SET ${set.join(",")} WHERE user_id=$${values.length + 1} AND id=ANY($${values.length + 2}::text[])
  `,
      [...values, user.id, ids],
    ),
  );
  return { updated: rowCount };
}

export async function deleteFile(user: Models.Principal, resourceId: string) {
  await changeLibrarySharing(user.id, async () => {
    const db = postgresConnection();
    const {
      rows: [record],
    } = await db.query<{ stored_name: string; poster_name: string | null }>(
      `
      DELETE FROM library.files WHERE id=$1 AND user_id=$2 RETURNING stored_name,poster_name
    `,
      [resourceId, user.id],
    );
    if (!record) throw new HttpError(404, "File not found.");
    await db.query(
      `
      INSERT INTO core.account_disk_cleanup (directory,name) SELECT 'upload',name
      FROM unnest($1::text[]) AS names(name) WHERE name IS NOT NULL ON CONFLICT DO NOTHING
    `,
      [[record.stored_name, record.poster_name]],
    );
  });
  await cleanupAccountFiles();
  return { deleted: true };
}
