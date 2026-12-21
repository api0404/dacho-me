import {
  publicOrigin,
  shortHostname,
  shortOrigin,
  shortPrefix,
} from "../../shared/origins.js";
import { standaloneStyle } from "../../shared/standalone-style.js";
import { randomBytes } from "node:crypto";
import { badRequest } from "../../shared/errors.js";
import type * as Models from "../../shared/types.js";

const alphabet = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export const randomSlug = (length = 8) => {
  const bytes = randomBytes(length);
  return [...bytes].map((byte) => alphabet[byte % alphabet.length]).join("");
};

export const validSlug = (value: unknown) => {
  const slug = String(value || "").trim();
  if (!/^[A-Za-z0-9_-]{3,64}$/.test(slug))
    throw badRequest(
      "Custom slugs need 3 to 64 letters, numbers, hyphens, or underscores.",
    );
  if (slug.toLowerCase() === "health")
    throw badRequest("That slug is reserved.");
  return slug;
};

export const normalizeTarget = (value: unknown) => {
  let target;
  try {
    target = new URL(String(value || "").trim());
  } catch {
    throw badRequest("Enter a valid destination URL.");
  }
  if (!["http:", "https:"].includes(target.protocol))
    throw badRequest("Only HTTP and HTTPS links are supported.");
  if (target.username || target.password)
    throw badRequest("URLs containing credentials are not supported.");
  if (
    target.hostname === shortHostname &&
    (!shortPrefix || target.pathname.startsWith(shortPrefix + "/"))
  )
    throw badRequest("A short link cannot point to another short link.");
  if (target.href.length > 2048)
    throw badRequest("The destination URL is too long.");
  return target.href;
};

export const publicLink = (record: Models.LinkRecord) => ({
  id: record.id,
  slug: record.slug,
  name: record.name,
  target: record.target,
  createdAt: record.created_at.getTime(),
  expiresAt: record.expires_at?.getTime() ?? null,
  accessCount: Number(record.access_count),
  lastAccessedAt: record.last_accessed_at?.getTime() ?? null,
  url: `${shortOrigin}${shortPrefix}/${record.slug}`,
});

export const shortNotFoundPage = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex"><title>Missing</title><style>${standaloneStyle}main{margin:auto;max-width:620px;padding:15vh 24px}h1{font-size:2.4rem;margin:0 0 8px}p{color:var(--muted)}</style></head><body><main><h1>link not found</h1><p>This short link does not exist or has expired.</p><a href="${publicOrigin}/">dacho.me</a></main></body></html>`;
