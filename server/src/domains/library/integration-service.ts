import { db } from "../../shared/database.js";
import { HttpError } from "../../shared/errors.js";
import type { BundleRecord, FileRecord, Principal } from "../../shared/types.js";
import { publicRecord } from "./records.js";

export interface Page { limit: number; offset: number }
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
    id: file.id, name: file.name, mime: file.mime, size: file.size,
    createdAt: file.createdAt, expiresAt: file.expiresAt, visibility: file.visibility,
    status: file.status, url: file.url, viewUrl: file.viewUrl, downloadUrl: file.downloadUrl,
    access: file.visibility === "private" ? "owner_session_required" as const :
      file.visibility === "protected" ? "share_password_required" as const : "public" as const,
  };
}
function pageResult<T>(items: T[], total: number, page: Page) {
  return { items, total, nextOffset: page.offset + items.length < total ? page.offset + items.length : null };
}
export function searchLibraryFiles(user: Principal, filters: FileSearch) {
  const conditions = ["user_id=?", "(expires_at IS NULL OR expires_at>?)"];
  const values: (string | number)[] = [user.id, Date.now()];
  if (filters.query) {
    conditions.push("original_name LIKE ? ESCAPE '\\'");
    values.push(`%${filters.query.replace(/[\\%_]/g, "\\$&")}%`);
  }
  if (filters.type === "other") conditions.push("mime NOT LIKE 'image/%' AND mime NOT LIKE 'video/%'");
  else if (filters.type) { conditions.push("mime LIKE ?"); values.push(`${filters.type}/%`); }
  if (filters.mime) { conditions.push("mime=?"); values.push(filters.mime.toLowerCase()); }
  if (filters.visibility) { conditions.push("visibility=?"); values.push(filters.visibility); }
  if (filters.created_after) { conditions.push("created_at>=?"); values.push(Date.parse(filters.created_after)); }
  if (filters.created_before) { conditions.push("created_at<?"); values.push(Date.parse(filters.created_before)); }
  const where = conditions.join(" AND ");
  const total = db.prepare<unknown[], { total: number }>(`SELECT COUNT(*) total FROM files WHERE ${where}`).get(...values)!.total;
  const files = db.prepare<unknown[], FileRecord>(`SELECT * FROM files WHERE ${where} ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?`)
    .all(...values, filters.limit, filters.offset).map(fileMetadata);
  return pageResult(files, total, filters);
}
export function getLibraryFile(user: Principal, fileId: string) {
  const file = db.prepare<unknown[], FileRecord>("SELECT * FROM files WHERE id=? AND user_id=? AND (expires_at IS NULL OR expires_at>?)")
    .get(fileId, user.id, Date.now());
  if (!file) throw new HttpError(404, "File not found.");
  return fileMetadata(file);
}
function collectionMetadata(bundle: BundleRecord, fileCount: number) {
  return { id: bundle.id, name: bundle.name, createdAt: bundle.created_at, expiresAt: bundle.expires_at,
    visibility: bundle.visibility, url: `https://f.dacho.me/collection/${bundle.id}`, fileCount };
}
export function browseCollections(user: Principal, page: Page) {
  const now = Date.now();
  const total = db.prepare<unknown[], { total: number }>("SELECT COUNT(*) total FROM bundles WHERE user_id=? AND (expires_at IS NULL OR expires_at>?)").get(user.id, now)!.total;
  const rows = db.prepare<unknown[], BundleRecord & { file_count: number }>(`
    SELECT b.*, (SELECT COUNT(*) FROM bundle_files bf JOIN files f ON f.id=bf.file_id
      WHERE bf.bundle_id=b.id AND f.user_id=? AND (f.expires_at IS NULL OR f.expires_at>?)) file_count
    FROM bundles b WHERE b.user_id=? AND (b.expires_at IS NULL OR b.expires_at>?) ORDER BY b.created_at DESC,b.id DESC LIMIT ? OFFSET ?
  `).all(user.id, now, user.id, now, page.limit, page.offset);
  return pageResult(rows.map((row) => collectionMetadata(row, row.file_count)), total, page);
}
export function getLibraryCollection(user: Principal, collectionId: string, page: Page) {
  const now = Date.now();
  const bundle = db.prepare<unknown[], BundleRecord>("SELECT * FROM bundles WHERE id=? AND user_id=? AND (expires_at IS NULL OR expires_at>?)").get(collectionId, user.id, now);
  if (!bundle) throw new HttpError(404, "Collection not found.");
  const where = "bf.bundle_id=? AND f.user_id=? AND (f.expires_at IS NULL OR f.expires_at>?)";
  const total = db.prepare<unknown[], { total: number }>(`SELECT COUNT(*) total FROM files f JOIN bundle_files bf ON bf.file_id=f.id WHERE ${where}`).get(bundle.id, user.id, now)!.total;
  const files = db.prepare<unknown[], FileRecord>(`SELECT f.* FROM files f JOIN bundle_files bf ON bf.file_id=f.id WHERE ${where} ORDER BY bf.position,f.created_at,f.id LIMIT ? OFFSET ?`)
    .all(bundle.id, user.id, now, page.limit, page.offset).map(fileMetadata);
  return { collection: collectionMetadata(bundle, total), files: pageResult(files, total, page) };
}
