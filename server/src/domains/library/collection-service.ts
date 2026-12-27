import {
  inTransaction,
  postgresConnection,
  postgresPool,
} from "../../shared/postgres.js";
import { HttpError } from "../../shared/errors.js";
import { hashPassword, id } from "../../shared/security.js";
import type * as Models from "../../shared/types.js";
import { collectionColumns, fileForAccount, publicBundle } from "./records.js";
import { cleanup, expiryFrom } from "./storage.js";

const sharingLevels = new Set(["public", "private", "protected"]);
const expiryTime = (value: string | undefined) => {
  const expiry = expiryFrom(value);
  return expiry === null ? null : new Date(expiry);
};

export function changeLibrarySharing<T>(
  user: string,
  operation: () => Promise<T>,
) {
  return inTransaction(postgresPool(), async (db) => {
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
      "library-sharing:" + user,
    ]);
    return operation();
  });
}

async function ownedCollection(
  user: string,
  resourceId: string,
  activeOnly = false,
) {
  const {
    rows: [bundle],
  } = await postgresConnection().query<Models.BundleRecord>(
    `
    SELECT ${collectionColumns} FROM library.collections b WHERE b.user_id=$1 AND b.id=$2
      AND (NOT $3::boolean OR b.expires_at IS NULL OR b.expires_at>CURRENT_TIMESTAMP) FOR UPDATE
  `,
    [user, resourceId, activeOnly],
  );
  if (!bundle) throw new HttpError(404, "Collection not found.");
  return bundle;
}

export async function listCollections(user: Models.Principal) {
  await cleanup();
  const { rows } = await postgresConnection().query<Models.BundleRecord>(
    `
    SELECT ${collectionColumns} FROM library.collections b WHERE b.user_id=$1 AND (b.expires_at IS NULL OR b.expires_at>CURRENT_TIMESTAMP)
    ORDER BY b.created_at DESC,b.id
  `,
    [user.id],
  );
  return { bundles: await Promise.all(rows.map(publicBundle)) };
}

export async function createCollection(
  user: Models.Principal,
  body: Models.MutationBody,
) {
  const name = body.name?.trim().slice(0, 100) || "Untitled collection";
  const visibility =
    body.visibility && sharingLevels.has(body.visibility)
      ? body.visibility
      : "private";
  if (visibility === "protected" && (body.password?.length ?? 0) < 10)
    throw new HttpError(
      400,
      "Protected collections need a password of at least 10 characters.",
    );
  const fileIds = [
    ...new Set(Array.isArray(body.fileIds) ? body.fileIds.map(String) : []),
  ].slice(0, 500);
  const bundleId = id();
  const passwordHash =
    visibility === "protected" ? await hashPassword(body.password!) : null;
  return changeLibrarySharing(user.id, async () => {
    const db = postgresConnection();
    if (visibility === "public" && body.confirmExposure !== true) {
      const result = await db.query(
        `
        SELECT 1 FROM library.files WHERE user_id=$1 AND id=ANY($2::text[]) AND visibility<>'public' LIMIT 1
      `,
        [user.id, fileIds],
      );
      if (result.rowCount)
        throw new HttpError(
          400,
          "Confirm before exposing non-public files through this collection.",
        );
    }
    await db.query(
      `
      INSERT INTO library.collections (id,name,created_at,expires_at,visibility,password_hash,user_id)
      VALUES ($1,$2,CURRENT_TIMESTAMP,$3,$4,$5,$6)
    `,
      [
        bundleId,
        name,
        expiryTime(body.expiry),
        visibility,
        passwordHash,
        user.id,
      ],
    );
    await db.query(
      `
      INSERT INTO library.collection_files (collection_id,file_id,user_id,position)
      SELECT $1,f.id,$2,(requested.position-1)::integer
      FROM unnest($3::text[]) WITH ORDINALITY AS requested(id,position) JOIN library.files f ON f.id=requested.id
      WHERE f.user_id=$2 AND f.status='ready' ON CONFLICT DO NOTHING
    `,
      [bundleId, user.id, fileIds],
    );
    return {
      bundle: await publicBundle(await ownedCollection(user.id, bundleId)),
    };
  });
}

async function addMember(
  bundle: Models.BundleRecord,
  fileId: string,
  confirmed: boolean,
) {
  const file = await fileForAccount(bundle.user_id, fileId, true);
  if (!file) throw new HttpError(404, "File not found.");
  if (
    bundle.visibility === "public" &&
    file.visibility !== "public" &&
    !confirmed
  )
    throw new HttpError(
      400,
      "Confirm before exposing this non-public file through a public collection.",
    );
  await postgresConnection().query(
    `
    INSERT INTO library.collection_files (collection_id,file_id,user_id,position)
    SELECT $1,$2,$3,coalesce(max(position),-1)+1 FROM library.collection_files WHERE collection_id=$1 AND user_id=$3
    ON CONFLICT DO NOTHING
  `,
    [bundle.id, fileId, bundle.user_id],
  );
}

export function addCollectionFile(
  user: Models.Principal,
  body: Models.MutationBody,
  resourceId: string,
) {
  return changeLibrarySharing(user.id, async () => {
    const bundle = await ownedCollection(user.id, resourceId, true);
    await addMember(
      bundle,
      String(body.fileId || ""),
      body.confirmExposure === true,
    );
    return { bundle: await publicBundle(bundle) };
  });
}

export async function removeCollectionFile(
  user: Models.Principal,
  resourceId: string,
  fileId: string,
) {
  await changeLibrarySharing(user.id, () =>
    postgresConnection().query(
      "DELETE FROM library.collection_files WHERE user_id=$1 AND collection_id=$2 AND file_id=$3",
      [user.id, resourceId, fileId],
    ),
  );
  return { removed: true };
}

export function updateCollection(
  user: Models.Principal,
  body: Models.MutationBody,
  resourceId: string,
) {
  return changeLibrarySharing(user.id, async () => {
    const bundle = await ownedCollection(user.id, resourceId, true);
    const db = postgresConnection();
    const name = body.name?.trim().slice(0, 100) || bundle.name;
    const visibility =
      body.visibility && sharingLevels.has(body.visibility)
        ? body.visibility
        : bundle.visibility;
    if (
      visibility === "public" &&
      bundle.visibility !== "public" &&
      !body.confirmExposure
    ) {
      const members = await db.query(
        `
        SELECT 1 FROM library.files f JOIN library.collection_files cf ON (cf.user_id,cf.file_id)=(f.user_id,f.id)
        WHERE cf.user_id=$1 AND cf.collection_id=$2 AND f.visibility<>'public' LIMIT 1
      `,
        [user.id, resourceId],
      );
      if (members.rowCount)
        throw new HttpError(
          400,
          "Confirm before exposing non-public files through this collection.",
        );
    }
    let passwordHash = visibility === "protected" ? bundle.password_hash : null;
    if (visibility === "protected" && body.password) {
      if (body.password.length < 10)
        throw new HttpError(400, "Password must be at least 10 characters.");
      passwordHash = await hashPassword(body.password);
    }
    if (visibility === "protected" && !passwordHash)
      throw new HttpError(400, "Set a collection password.");
    const expiresAt =
      body.expiry === undefined
        ? bundle.expires_at === null
          ? null
          : new Date(bundle.expires_at)
        : expiryTime(body.expiry);
    await db.query(
      `
      UPDATE library.collections SET name=$1,visibility=$2,password_hash=$3,expires_at=$4 WHERE user_id=$5 AND id=$6
    `,
      [name, visibility, passwordHash, expiresAt, user.id, bundle.id],
    );
    // The listed files come first, in that order. Files not listed keep theirs after them.
    if (Array.isArray(body.fileIds))
      await db.query(
        `
        UPDATE library.collection_files member SET position=ranked.position
        FROM (SELECT cf.file_id,(row_number() OVER (ORDER BY array_position($3::text[],cf.file_id) NULLS LAST,cf.position,cf.file_id)-1)::integer AS position
          FROM library.collection_files cf WHERE cf.user_id=$1 AND cf.collection_id=$2) ranked
        WHERE member.user_id=$1 AND member.collection_id=$2 AND member.file_id=ranked.file_id
      `,
        [user.id, resourceId, body.fileIds.map(String)],
      );
    return {
      bundle: await publicBundle(await ownedCollection(user.id, resourceId)),
    };
  });
}

export function saveCollectionMembership(
  user: Models.Principal,
  resourceId: string,
  changes: { name?: string; add: string[]; remove: string[] },
) {
  return changeLibrarySharing(user.id, async () => {
    const bundle = await ownedCollection(user.id, resourceId, true);
    const db = postgresConnection();
    if (changes.name)
      await db.query(
        "UPDATE library.collections SET name=$1 WHERE user_id=$2 AND id=$3",
        [changes.name, user.id, resourceId],
      );
    for (const fileId of changes.add) await addMember(bundle, fileId, false);
    if (changes.remove.length)
      await db.query(
        "DELETE FROM library.collection_files WHERE user_id=$1 AND collection_id=$2 AND file_id=ANY($3::text[])",
        [user.id, resourceId, changes.remove],
      );
  });
}

export async function deleteCollection(
  user: Models.Principal,
  resourceId: string,
) {
  await changeLibrarySharing(user.id, () =>
    postgresConnection().query(
      "DELETE FROM library.collections WHERE id=$1 AND user_id=$2",
      [resourceId, user.id],
    ),
  );
  return { deleted: true };
}
