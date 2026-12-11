import { postgresConnection } from "../../shared/postgres.js";
import { HttpError } from "../../shared/errors.js";
import type {
  BundleRecord,
  FileRecord,
  Principal,
} from "../../shared/types.js";
import {
  activeCollection,
  collectionColumns,
  collectionUrl,
  fileColumns,
  fileForAccount,
  publicRecord,
} from "./records.js";

export interface Page {
  limit: number;
  offset: number;
}
export interface FileSearch extends Page {
  query?: string;
  mime?: string;
  type?: "image" | "video" | "other";
  visibility?: "public" | "private" | "protected";
  created_after?: string;
  created_before?: string;
}
// Deliberately expose only metadata and existing URLs, never passwords, disk paths,
// global storage statistics, or a capability that bypasses delivery authorization.
function fileMetadata(record: FileRecord) {
  const file = publicRecord(record);
  return {
    id: file.id,
    name: file.name,
    mime: file.mime,
    size: file.size,
    createdAt: file.createdAt,
    expiresAt: file.expiresAt,
    visibility: file.visibility,
    status: file.status,
    url: file.url,
    viewUrl: file.viewUrl,
    downloadUrl: file.downloadUrl,
    access:
      file.visibility === "private"
        ? ("owner_session_required" as const)
        : file.visibility === "protected"
          ? ("share_password_required" as const)
          : ("public" as const),
  };
}
function pageResult<T>(items: T[], total: number, page: Page) {
  return {
    items,
    total,
    nextOffset:
      page.offset + items.length < total ? page.offset + items.length : null,
  };
}
export async function searchLibraryFiles(user: Principal, filters: FileSearch) {
  const conditions = [
    "f.user_id=$1",
    "f.status='ready'",
    "(f.expires_at IS NULL OR f.expires_at>CURRENT_TIMESTAMP)",
  ];
  const values: (string | Date)[] = [user.id];
  function filter(
    condition: (parameter: string) => string,
    value: string | Date,
  ) {
    values.push(value);
    conditions.push(condition("$" + values.length));
  }
  if (filters.query)
    filter(
      (parameter) => `strpos(lower(f.original_name),lower(${parameter}))>0`,
      filters.query,
    );
  if (filters.type === "other")
    conditions.push("f.mime NOT LIKE 'image/%' AND f.mime NOT LIKE 'video/%'");
  else if (filters.type)
    filter((parameter) => `f.mime LIKE ${parameter}`, filters.type + "/%");
  if (filters.mime)
    filter((parameter) => `f.mime=${parameter}`, filters.mime.toLowerCase());
  if (filters.visibility)
    filter((parameter) => `f.visibility=${parameter}`, filters.visibility);
  if (filters.created_after)
    filter(
      (parameter) => `f.created_at>=${parameter}`,
      new Date(filters.created_after),
    );
  if (filters.created_before)
    filter(
      (parameter) => `f.created_at<${parameter}`,
      new Date(filters.created_before),
    );
  const where = conditions.join(" AND ");
  const db = postgresConnection();
  const [
    {
      rows: [total],
    },
    { rows },
  ] = await Promise.all([
    db.query<{ total: string }>(
      `SELECT COUNT(*) AS total FROM library.files f WHERE ${where}`,
      values,
    ),
    db.query<FileRecord>(
      `
      SELECT ${fileColumns} FROM library.files f WHERE ${where} ORDER BY f.created_at DESC,f.id DESC
      LIMIT $${values.length + 1} OFFSET $${values.length + 2}
    `,
      [...values, filters.limit, filters.offset],
    ),
  ]);
  return pageResult(rows.map(fileMetadata), Number(total!.total), filters);
}

export async function getLibraryFile(user: Principal, fileId: string) {
  const file = await fileForAccount(user.id, fileId, true);
  if (!file) throw new HttpError(404, "File not found.");
  return fileMetadata(file);
}

function collectionMetadata(bundle: BundleRecord, fileCount: number) {
  return {
    id: bundle.id,
    name: bundle.name,
    createdAt: bundle.created_at,
    expiresAt: bundle.expires_at,
    visibility: bundle.visibility,
    url: collectionUrl(bundle.id),
    fileCount,
  };
}

export async function browseCollections(user: Principal, page: Page) {
  const where =
    "b.user_id=$1 AND (b.expires_at IS NULL OR b.expires_at>CURRENT_TIMESTAMP)";
  const db = postgresConnection();
  const [
    {
      rows: [total],
    },
    { rows },
  ] = await Promise.all([
    db.query<{ total: string }>(
      `SELECT COUNT(*) AS total FROM library.collections b WHERE ${where}`,
      [user.id],
    ),
    db.query<BundleRecord & { file_count: string }>(
      `
      SELECT ${collectionColumns}, (SELECT COUNT(*) FROM library.collection_files cf
        JOIN library.files f ON (cf.user_id,cf.file_id)=(f.user_id,f.id)
        WHERE cf.collection_id=b.id AND cf.user_id=b.user_id AND f.status='ready'
          AND (f.expires_at IS NULL OR f.expires_at>CURRENT_TIMESTAMP)) AS file_count
      FROM library.collections b WHERE ${where} ORDER BY b.created_at DESC,b.id DESC LIMIT $2 OFFSET $3
    `,
      [user.id, page.limit, page.offset],
    ),
  ]);
  return pageResult(
    rows.map((row) => collectionMetadata(row, Number(row.file_count))),
    Number(total!.total),
    page,
  );
}

export async function getLibraryCollection(
  user: Principal,
  collectionId: string,
  page: Page,
) {
  const bundle = await activeCollection(collectionId, user.id);
  if (!bundle) throw new HttpError(404, "Collection not found.");
  const source = `FROM library.files f JOIN library.collection_files cf ON (cf.user_id,cf.file_id)=(f.user_id,f.id)
    WHERE cf.collection_id=$1 AND cf.user_id=$2 AND f.status='ready' AND (f.expires_at IS NULL OR f.expires_at>CURRENT_TIMESTAMP)`;
  const db = postgresConnection(),
    key = [collectionId, user.id];
  const [
    {
      rows: [size],
    },
    { rows },
  ] = await Promise.all([
    db.query<{ total: string }>(`SELECT COUNT(*) AS total ${source}`, key),
    db.query<FileRecord>(
      `SELECT ${fileColumns} ${source} ORDER BY cf.position,f.created_at,f.id LIMIT $3 OFFSET $4`,
      [...key, page.limit, page.offset],
    ),
  ]);
  const total = Number(size!.total);
  return {
    collection: collectionMetadata(bundle, total),
    files: pageResult(rows.map(fileMetadata), total, page),
  };
}
