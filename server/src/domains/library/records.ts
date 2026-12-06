import { inlineTypes } from "../../shared/config.js";
import { db } from "../../shared/database.js";
import type * as Models from "../../shared/types.js";


const lookupFitnessFile = db.prepare("SELECT 1 FROM fitness_media WHERE file_id=?");
export const hasFitnessAssociation = (fileId: string) => Boolean(lookupFitnessFile.get(fileId));

export const rawUrl = (record: Models.FileRecord) =>
  `https://f.dacho.me/raw/${record.stored_name}`;
export const viewUrl = (record: Models.FileRecord) =>
  `https://f.dacho.me/view/${record.stored_name}`;
export const downloadUrl = (record: Models.FileRecord) =>
  `https://f.dacho.me/download/${record.stored_name}` +
    (hasFitnessAssociation(record.id) ? "" : "/" + encodeURIComponent(record.original_name));
export const publicUrl = (record: Models.FileRecord) =>
  record.visibility === "protected" ? viewUrl(record) : rawUrl(record);

export const publicRecord = (record: Models.FileRecord) => ({
  id: record.id,
  name: record.original_name,
  mime: record.mime,
  size: record.size,
  createdAt: record.created_at,
  expiresAt: record.expires_at,
  visibility: record.visibility,
  status: record.status,
  duplicate: Boolean(record.duplicate),
  hash: record.final_hash || null,
  url: publicUrl(record),
  mediaUrl: rawUrl(record),
  viewUrl: viewUrl(record),
  downloadUrl: downloadUrl(record),
  previewable: inlineTypes.has(record.mime),
  posterUrl: record.poster_name
    ? `https://f.dacho.me/thumb/${record.poster_name}`
    : null,
});

export const bundleFiles = (bundleId: string) =>
  db
    .prepare<unknown[], Models.FileRecord>(
      "SELECT f.* FROM files f JOIN bundle_files bf ON bf.file_id=f.id JOIN bundles b ON b.id=bf.bundle_id AND b.user_id=f.user_id WHERE bf.bundle_id=? AND (f.expires_at IS NULL OR f.expires_at>?) ORDER BY bf.position,f.created_at",
    )
    .all(bundleId, Date.now());

export const publicBundle = (bundle: Models.BundleRecord) => ({
  id: bundle.id,
  name: bundle.name,
  createdAt: bundle.created_at,
  expiresAt: bundle.expires_at,
  visibility: bundle.visibility,
  url: `https://f.dacho.me/collection/${bundle.id}`,
  downloadUrl: `https://f.dacho.me/collection/${bundle.id}/download`,
  files: bundleFiles(bundle.id).map(publicRecord),
});
