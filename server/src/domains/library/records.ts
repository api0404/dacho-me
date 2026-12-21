import { fileOrigin } from "../../shared/origins.js";
import { inlineTypes } from "../../shared/config.js";
import { postgresConnection } from "../../shared/postgres.js";
import type * as Models from "../../shared/types.js";

export const epochMillis = (column: string) =>
  `floor(extract(epoch from ${column}) * 1000)::float8`;
export const fileColumns = `
  f.id,f.user_id,f.stored_name,f.original_name,f.mime,f.size::float8 AS size,
  ${epochMillis("f.created_at")} AS created_at,${epochMillis("f.expires_at")} AS expires_at,
  f.visibility,f.password_hash,f.poster_name,f.status,f.source_hash,f.source_mime,
  f.transcode::int AS transcode,f.keep_location::int AS keep_location,f.mute_audio::int AS mute_audio,f.final_hash,
  EXISTS (SELECT 1 FROM library.fitness_media m WHERE m.user_id=f.user_id AND m.file_id=f.id) AS fitness_media
`;
export const collectionColumns = `
  b.id,b.user_id,b.name,b.visibility,b.password_hash,
  ${epochMillis("b.created_at")} AS created_at,${epochMillis("b.expires_at")} AS expires_at
`;

export async function activeFileByName(
  column: "stored_name" | "poster_name",
  name: string,
) {
  const {
    rows: [file],
  } = await postgresConnection().query<Models.FileRecord>(
    `
    SELECT ${fileColumns} FROM library.files f WHERE f.${column}=$1 AND f.status='ready'
      AND (f.expires_at IS NULL OR f.expires_at>CURRENT_TIMESTAMP)
  `,
    [name],
  );
  return file;
}

export async function fileForAccount(
  user: string,
  id: string,
  activeOnly = false,
) {
  const {
    rows: [file],
  } = await postgresConnection().query<Models.FileRecord>(
    `
    SELECT ${fileColumns} FROM library.files f WHERE f.user_id=$1 AND f.id=$2
      AND (NOT $3::boolean OR (f.status='ready' AND (f.expires_at IS NULL OR f.expires_at>CURRENT_TIMESTAMP)))
  `,
    [user, id, activeOnly],
  );
  return file;
}

export async function activeCollection(id: string, owner?: string) {
  const {
    rows: [collection],
  } = await postgresConnection().query<Models.BundleRecord>(
    `
    SELECT ${collectionColumns} FROM library.collections b WHERE b.id=$1 AND ($2::text IS NULL OR b.user_id=$2)
      AND (b.expires_at IS NULL OR b.expires_at>CURRENT_TIMESTAMP)
  `,
    [id, owner ?? null],
  );
  return collection;
}

export const rawUrl = (record: Models.FileRecord) =>
  `${fileOrigin}/raw/${record.stored_name}`;
export const viewUrl = (record: Models.FileRecord) =>
  `${fileOrigin}/view/${record.stored_name}`;
export const downloadUrl = (record: Models.FileRecord) =>
  `${fileOrigin}/download/${record.stored_name}` +
  (record.fitness_media ? "" : "/" + encodeURIComponent(record.original_name));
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
    ? `${fileOrigin}/thumb/${record.poster_name}`
    : null,
});

export async function bundleFiles(bundleId: string) {
  const { rows } = await postgresConnection().query<Models.FileRecord>(
    `
    SELECT ${fileColumns} FROM library.files f JOIN library.collection_files cf ON (cf.user_id,cf.file_id)=(f.user_id,f.id)
    WHERE cf.collection_id=$1 AND f.status='ready' AND (f.expires_at IS NULL OR f.expires_at>CURRENT_TIMESTAMP)
    ORDER BY cf.position,f.created_at,f.id
  `,
    [bundleId],
  );
  return rows;
}

export const collectionUrl = (id: string) => `${fileOrigin}/collection/${id}`;

export const publicBundle = async (bundle: Models.BundleRecord) => ({
  id: bundle.id,
  name: bundle.name,
  createdAt: bundle.created_at,
  expiresAt: bundle.expires_at,
  visibility: bundle.visibility,
  url: collectionUrl(bundle.id),
  downloadUrl: collectionUrl(bundle.id) + "/download",
  files: (await bundleFiles(bundle.id)).map(publicRecord),
});
