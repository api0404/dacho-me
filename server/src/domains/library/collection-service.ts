import { db } from "../../shared/database.js";
import { HttpError } from "../../shared/errors.js";
import { hashPassword, id, now } from "../../shared/security.js";
import type * as Models from "../../shared/types.js";
import { publicBundle } from "./records.js";
import { cleanup, expiryFrom } from "./storage.js";

export async function listCollections(user: Models.Principal) {
  await cleanup();
  return {
    bundles: db
      .prepare<unknown[], Models.BundleRecord>(
        "SELECT * FROM bundles WHERE user_id=? ORDER BY created_at DESC",
      )
      .all(user.id)
      .map(publicBundle),
  };
}

export async function createCollection(
  user: Models.Principal,
  body: Models.MutationBody,
) {
  const name =
    String(body.name || "Untitled collection")
      .trim()
      .slice(0, 100) || "Untitled collection";
  const visibility = ["public", "private", "protected"].includes(
    body.visibility || "",
  )
    ? body.visibility!
    : "private";
  if (visibility === "protected" && String(body.password || "").length < 10) {
    throw new HttpError(
      400,
      "Protected collections need a password of at least 10 characters.",
    );
  }
  const fileIds = [
    ...new Set(Array.isArray(body.fileIds) ? body.fileIds.map(String) : []),
  ].slice(0, 500);
  const bundleId = id();
  const passwordHash =
    visibility === "protected"
      ? await hashPassword(String(body.password))
      : null;
  db.exec("BEGIN");
  try {
    db.prepare(
      "INSERT INTO bundles (id,name,created_at,expires_at,visibility,password_hash,user_id) VALUES (?,?,?,?,?,?,?)",
    ).run(
      bundleId,
      name,
      now(),
      expiryFrom(body.expiry),
      visibility,
      passwordHash,
      user.id,
    );
    const add = db.prepare<unknown[], Models.FileRecord>(
      "INSERT OR IGNORE INTO bundle_files (bundle_id,file_id,position) SELECT ?,id,? FROM files WHERE id=? AND user_id=?",
    );
    fileIds.forEach((fileId, position) =>
      add.run(bundleId, position, fileId, user.id),
    );
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return {
    bundle: publicBundle(
      db
        .prepare<unknown[], Models.BundleRecord>(
          "SELECT * FROM bundles WHERE id=?",
        )
        .get(bundleId)!,
    ),
  };
}

export function addCollectionFile(
  user: Models.Principal,
  body: Models.MutationBody,
  resourceId: string,
) {
  const bundle = db
    .prepare<unknown[], Models.BundleRecord>(
      "SELECT * FROM bundles WHERE id=? AND user_id=?",
    )
    .get(resourceId, user.id);
  if (!bundle) {
    throw new HttpError(404, "Collection not found.");
  }

  const file = db
    .prepare<unknown[], Models.FileRecord>(
      "SELECT id,visibility FROM files WHERE id=? AND user_id=?",
    )
    .get(String(body.fileId || ""), user.id);
  if (!file) {
    throw new HttpError(404, "File not found.");
  }
  if (
    bundle.visibility === "public" &&
    file.visibility !== "public" &&
    body.confirmExposure !== true
  ) {
    throw new HttpError(
      400,
      "Confirm before exposing this non-public file through a public collection.",
    );
  }
  const position = Number(
    db
      .prepare<unknown[], { next: number }>(
        "SELECT COALESCE(MAX(position),-1)+1 next FROM bundle_files WHERE bundle_id=?",
      )
      .get(bundle.id)!.next,
  );
  db.prepare(
    "INSERT OR IGNORE INTO bundle_files (bundle_id,file_id,position) VALUES (?,?,?)",
  ).run(bundle.id, file.id, position);
  return { bundle: publicBundle(bundle) };
}

export function removeCollectionFile(
  user: Models.Principal,
  resourceId: string,
  fileId: string,
) {
  db.prepare<unknown[], Record<string, unknown>>(
    "DELETE FROM bundle_files WHERE bundle_id IN (SELECT id FROM bundles WHERE id=? AND user_id=?) AND file_id IN (SELECT id FROM files WHERE id=? AND user_id=?)",
  ).run(resourceId, user.id, fileId, user.id);
  return { removed: true };
}

export async function updateCollection(
  user: Models.Principal,
  body: Models.MutationBody,
  resourceId: string,
) {
  const bundle = db
    .prepare<unknown[], Models.BundleRecord>(
      "SELECT * FROM bundles WHERE id=? AND user_id=?",
    )
    .get(resourceId, user.id);
  if (!bundle) {
    throw new HttpError(404, "Collection not found.");
  }

  const name =
    body.name === undefined
      ? bundle.name
      : String(body.name).trim().slice(0, 100) || bundle.name;
  const visibility =
    body.visibility === undefined
      ? bundle.visibility
      : ["public", "private", "protected"].includes(body.visibility)
        ? body.visibility
        : bundle.visibility;
  if (visibility === "public" && bundle.visibility !== "public") {
    const privateCount = Number(
      db
        .prepare<unknown[], { count: number }>(
          "SELECT COUNT(*) count FROM files f JOIN bundle_files bf ON bf.file_id=f.id JOIN bundles b ON b.id=bf.bundle_id AND b.user_id=f.user_id WHERE bf.bundle_id=? AND f.visibility!='public'",
        )
        .get(bundle.id)!.count,
    );
    if (privateCount && body.confirmExposure !== true) {
      throw new HttpError(
        400,
        "Confirm before exposing non-public files through this collection.",
      );
    }
  }
  let passwordHash = bundle.password_hash;
  if (visibility === "protected" && body.password) {
    if (String(body.password).length < 10) {
      throw new HttpError(400, "Password must be at least 10 characters.");
    }
    passwordHash = await hashPassword(String(body.password));
  }
  if (visibility === "protected" && !passwordHash) {
    throw new HttpError(400, "Set a collection password.");
  }
  if (visibility !== "protected") passwordHash = null;
  const expiresAt =
    body.expiry === undefined ? bundle.expires_at : expiryFrom(body.expiry);
  db.prepare(
    "UPDATE bundles SET name=?,visibility=?,password_hash=?,expires_at=? WHERE id=?",
  ).run(name, visibility, passwordHash, expiresAt, bundle.id);
  return {
    bundle: publicBundle(
      db
        .prepare<unknown[], Models.BundleRecord>(
          "SELECT * FROM bundles WHERE id=?",
        )
        .get(bundle.id)!,
    ),
  };
}

export function saveCollectionMembership(user: Models.Principal, resourceId: string,
  changes: { name?: string; add: string[]; remove: string[] }) {
  return db.transaction(() => {
    const bundle = db.prepare<[string, string, number], Models.BundleRecord>(
      "SELECT * FROM bundles WHERE id=? AND user_id=? AND (expires_at IS NULL OR expires_at>?)",
    ).get(resourceId, user.id, Date.now());
    if (!bundle) throw new HttpError(404, "Collection not found.");
    if (changes.name) db.prepare("UPDATE bundles SET name=? WHERE id=? AND user_id=?").run(changes.name, resourceId, user.id);
    for (const fileId of changes.add) addCollectionFile(user, { fileId }, resourceId);
    for (const fileId of changes.remove) removeCollectionFile(user, resourceId, fileId);
  }).immediate();
}

export async function deleteCollection(
  user: Models.Principal,
  resourceId: string,
) {
  db.prepare("DELETE FROM bundles WHERE id=? AND user_id=?").run(
    resourceId,
    user.id,
  );
  return { deleted: true };
}
