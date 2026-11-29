import type { FastifyRequest } from "fastify";
import { createHmac } from "node:crypto";
import { adminMaxBytes, authSecret, maxBytes } from "../../shared/config.js";
import { db } from "../../shared/database.js";
import { now, parseCookies, secureEqual } from "../../shared/security.js";
import type * as Models from "../../shared/types.js";

export const uploadPolicy = (userId: string) => {
  const user = db.prepare<unknown[], { role: string | null }>(
    "SELECT role FROM user WHERE id=?",
  ).get(userId);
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
  return `${prefix}_${idValue}=${expires}.${signature(`${prefix}.${idValue}.${expires}`)}; Path=/; Max-Age=86400; HttpOnly; Secure; SameSite=Strict`;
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

export const mayReadFile = (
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
  const bundles = db
    .prepare<unknown[], Models.BundleRecord>(
      "SELECT b.* FROM bundles b JOIN bundle_files bf ON bf.bundle_id=b.id WHERE bf.file_id=? AND (b.expires_at IS NULL OR b.expires_at>?)",
    )
    .all(record.id, now());
  return bundles.some((bundle) => mayReadBundle(request, bundle, userId));
};
