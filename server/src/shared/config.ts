import path from "node:path";
import { fileURLToPath } from "node:url";

export const projectDir = path.dirname(
  path.dirname(path.dirname(fileURLToPath(import.meta.url))),
);
export const port = Number(process.env.PORT || 8787);
export const uploadDir = process.env.UPLOAD_DIR || "/var/lib/dacho-me/uploads";
export const dataDir = path.dirname(uploadDir);
export const tempDir = path.join(dataDir, "pending");
export const authSecret = process.env.BETTER_AUTH_SECRET || "";
// Optional. Once set, it must stay in the environment and in its backup.
export const credentialKey = process.env.DACHO_CREDENTIAL_KEY || "";
export const adminEmail = String(process.env.ADMIN_EMAIL || "")
  .trim()
  .toLowerCase();
export const adminName = String(
  process.env.ADMIN_NAME || "Nikolas Dacho",
).trim();
export const mailgun = {
  apiKey: process.env.MAILGUN_API_KEY,
  domain: process.env.MAILGUN_DOMAIN,
  from: process.env.MAILGUN_FROM,
  baseUrl:
    String(process.env.MAILGUN_REGION || "US").toUpperCase() === "EU"
      ? "https://api.eu.mailgun.net"
      : "https://api.mailgun.net",
};
export const emailTransport = process.env.EMAIL_TRANSPORT || "mailgun";
export const maxBytes = Number(
  process.env.MAX_UPLOAD_BYTES || 2 * 1024 * 1024 * 1024,
);
export const adminMaxBytes = 10 * 1024 * 1024 * 1024;
export const quotaBytes = Number(
  process.env.STORAGE_QUOTA_BYTES || 50 * 1024 * 1024 * 1024,
);
export const minFreeBytes = Number(
  process.env.MIN_FREE_BYTES || 5 * 1024 * 1024 * 1024,
);
export const chunkSize = 8 * 1024 * 1024;

export const mediaTypes = new Map([
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/gif", "gif"],
  ["image/webp", "webp"],
  ["image/avif", "avif"],
  ["image/heic", "heic"],
  ["image/heif", "heif"],
  ["video/mp4", "mp4"],
  ["video/webm", "webm"],
  ["video/quicktime", "mov"],
  ["video/x-matroska", "mkv"],
  ["video/x-msvideo", "avi"],
]);
export const inlineTypes = new Set([
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  "image/avif",
  "video/mp4",
  "video/webm",
  "video/quicktime",
]);
export const mimeByExt = new Map(
  [...mediaTypes].map(([mime, extension]) => [extension, mime]),
);

export const resolveMime = (claimed: string, filename: string) => {
  if (mediaTypes.has(claimed)) return claimed;
  const extensionMime = mimeByExt.get(
    path
      .extname(filename || "")
      .slice(1)
      .toLowerCase(),
  );
  if (extensionMime) return extensionMime;
  return /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(claimed || "")
    ? claimed
    : "application/octet-stream";
};

export const extensionFor = (mime: string, filename: string) => {
  if (mediaTypes.has(mime)) return mediaTypes.get(mime);
  const extension = path
    .extname(filename || "")
    .slice(1)
    .toLowerCase();
  return /^[a-z0-9]{1,12}$/.test(extension) ? extension : "bin";
};

if (!authSecret || authSecret.length < 32) {
  throw new Error("BETTER_AUTH_SECRET must be at least 32 characters.");
}
if (credentialKey && credentialKey.length < 32) {
  throw new Error("DACHO_CREDENTIAL_KEY must be at least 32 characters.");
}
