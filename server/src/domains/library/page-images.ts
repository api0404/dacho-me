import { readFile } from "node:fs/promises";
import path from "node:path";
import { uploadDir } from "../../shared/config.js";
import { HttpError } from "../../shared/errors.js";
import { imageType } from "../../shared/image-type.js";
import { postgresConnection } from "../../shared/postgres.js";
import { modulesFor } from "../identity/modules.js";
import { fileForAccount } from "./records.js";

export const maxPageImageBytes = 2 * 1024 * 1024;
const mimes = ["image/jpeg", "image/png", "image/webp"];
const pageSize = 24;

async function requireFiles(user: string) {
  if (!(await modulesFor(user)).files)
    throw new HttpError(403, "Files access is required.");
}

/** Images in Files that a public page can use, newest first. */
export async function pageImageChoices(
  user: string,
  search: string,
  offset: number,
) {
  await requireFiles(user);
  const { rows } = await postgresConnection().query<{
    id: string;
    name: string;
    mime: string;
    shared: boolean;
  }>(
    `
    SELECT f.id,f.original_name AS name,f.mime,f.visibility<>'private' AS shared
    FROM library.files f WHERE f.user_id=$1 AND f.status='ready' AND NOT f.keep_location
      AND (f.expires_at IS NULL OR f.expires_at>CURRENT_TIMESTAMP)
      AND f.mime=ANY($2::text[]) AND f.size<=$3 AND strpos(lower(f.original_name),lower($4))>0
    ORDER BY f.created_at DESC,f.id LIMIT $5 OFFSET $6
  `,
    [user, mimes, maxPageImageBytes, search, pageSize + 1, offset],
  );
  return {
    items: rows.slice(0, pageSize).map((file) => ({
      ...file,
      thumbnailUrl: "/api/account/public-pages/library/" + file.id,
    })),
    nextOffset: rows.length > pageSize ? offset + pageSize : null,
  };
}

/**
 * Read a copy of an owned image for a page. The page keeps its own copy, so
 * the file stays private and can be deleted without breaking the page.
 */
export async function readPageImageFile(user: string, fileId: string) {
  await requireFiles(user);
  const file = await fileForAccount(user, fileId, true);
  if (!file || file.stored_name !== path.basename(file.stored_name))
    throw new HttpError(404, "File not found.");
  if (!mimes.includes(file.mime))
    throw new HttpError(422, "Choose a JPEG, PNG, or WebP image.");
  if (file.size > maxPageImageBytes)
    throw new HttpError(413, "Page images must be at most 2 MB.");
  if (file.keep_location)
    throw new HttpError(
      422,
      "This image still contains its location. Upload it again with location removal enabled.",
    );
  const bytes = await readFile(path.join(uploadDir, file.stored_name));
  if (bytes.length > maxPageImageBytes || imageType(bytes) !== file.mime)
    throw new HttpError(422, "This image cannot be used on a page.");
  return { bytes, mime: file.mime };
}
