import { localOrigin } from "../../shared/origins.js";
import type { FastifyRequest } from "fastify";
import { createHmac } from "node:crypto";
import { adminMaxBytes, authSecret, maxBytes } from "../../shared/config.js";
import { postgresConnection } from "../../shared/postgres.js";
import { collectionColumns } from "./records.js";
import { now, parseCookies, secureEqual } from "../../shared/security.js";
import type * as Models from "../../shared/types.js";

export const uploadPolicy = async (userId: string) => {
  const {
    rows: [user],
  } = await postgresConnection().query<{ role: string | null }>(
    'SELECT role FROM identity."user" WHERE id=$1',
    [userId],
  );
  return user?.role === "admin"
    ? { maxBytes: adminMaxBytes, defaultExpiry: "2d" }
    : { maxBytes, defaultExpiry: "permanent" };
};

const passwordAttempts = new Map<string, { count: number; reset: number }>();
const uploads = new Map<string, number[]>();

export const canTrySharePassword = (key: string) => {
  const entry = passwordAttempts.get(key);
  if (!entry || entry.reset < now()) {
    passwordAttempts.set(key, { count: 1, reset: now() + 600000 });
    return true;
  }
  entry.count += 1;
  return entry.count <= 8;
};

export const clearSharePasswordAttempts = (key: string) =>
  passwordAttempts.delete(key);

export const canStartUpload = (userId: string) => {
  const cutoff = now() - 3600000;
  const recent = (uploads.get(userId) || []).filter((value) => value > cutoff);
  if (recent.length >= 120) return false;
  recent.push(now());
  uploads.set(userId, recent);
  return true;
};

const signature = (value: string) =>
  createHmac("sha256", authSecret).update(value).digest("base64url");
const grant = (prefix: string, idValue: string) => {
  const expires = now() + 86400000;
  return `${prefix}_${idValue}=${expires}.${signature(`${prefix}.${idValue}.${expires}`)}; Path=/; Max-Age=86400; HttpOnly;${localOrigin ? "" : " Secure;"} SameSite=Strict`;
};
const hasGrant = (request: FastifyRequest, prefix: string, idValue: string) => {
  const [expires, signed] = (
    parseCookies(request)[`${prefix}_${idValue}`] || ""
  ).split(".");
  return (
    /^\d+$/.test(expires || "") &&
    Number(expires) > now() &&
    secureEqual(signed, signature(`${prefix}.${idValue}.${expires}`))
  );
};

export const fileAccessCookie = (record: Models.FileRecord) =>
  grant("dacho_media", record.id);
export const bundleAccessCookie = (bundle: Models.BundleRecord) =>
  grant("dacho_bundle", bundle.id);
export const mayReadBundle = (
  request: FastifyRequest,
  bundle: Models.BundleRecord,
  userId: string | undefined,
) =>
  bundle.visibility === "public" ||
  bundle.user_id === userId ||
  (bundle.visibility === "protected" &&
    hasGrant(request, "dacho_bundle", bundle.id));

export const mayReadFile = async (
  request: FastifyRequest,
  record: Models.FileRecord,
  userId: string | undefined,
) => {
  if (record.visibility === "public" || record.user_id === userId) return true;
  if (
    record.visibility === "protected" &&
    hasGrant(request, "dacho_media", record.id)
  )
    return true;
  const { rows: bundles } =
    await postgresConnection().query<Models.BundleRecord>(
      `
    SELECT ${collectionColumns} FROM library.collections b JOIN library.collection_files cf
      ON (cf.user_id,cf.collection_id)=(b.user_id,b.id)
    WHERE cf.user_id=$1 AND cf.file_id=$2 AND (b.expires_at IS NULL OR b.expires_at>CURRENT_TIMESTAMP)
  `,
      [record.user_id, record.id],
    );
  return bundles.some((bundle) => mayReadBundle(request, bundle, userId));
};
