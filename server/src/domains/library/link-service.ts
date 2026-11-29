import { db } from "../../shared/database.js";
import { HttpError } from "../../shared/errors.js";
import { id, now } from "../../shared/security.js";
import type * as Models from "../../shared/types.js";
import { normalizeTarget, publicLink, randomSlug, validSlug } from "./links.js";
import { expiryFrom } from "./storage.js";

export async function listLinks(user: Models.Principal) {
  return {
    links: db
      .prepare<unknown[], Models.LinkRecord>(
        "SELECT * FROM short_links WHERE user_id=? ORDER BY created_at DESC LIMIT 1000",
      )
      .all(user.id)
      .map(publicLink),
  };
}

export async function createLink(
  user: Models.Principal,
  body: Models.MutationBody,
) {
  const target = normalizeTarget(body.target);
  const customSlug = String(body.slug || "").trim();
  const expiry = String(body.expiry || "permanent");
  if (!["permanent", "1h", "1d", "7d", "30d"].includes(expiry)) {
    throw new HttpError(400, "Invalid expiry.");
  }
  let slug = customSlug ? validSlug(customSlug) : null;
  if (
    slug &&
    db
      .prepare<unknown[], Models.LinkRecord>(
        "SELECT 1 FROM short_links WHERE slug=?",
      )
      .get(slug)
  ) {
    throw new HttpError(409, "That short link is already in use.");
  }
  if (!slug) {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const candidate = randomSlug();
      if (
        !db
          .prepare<unknown[], Models.LinkRecord>(
            "SELECT 1 FROM short_links WHERE slug=?",
          )
          .get(candidate)
      ) {
        slug = candidate;
        break;
      }
    }
  }
  if (!slug) {
    throw new HttpError(503, "Could not allocate a short link. Try again.");
  }
  const linkId = id();
  const name =
    String(body.name || new URL(target).hostname)
      .trim()
      .slice(0, 100) || new URL(target).hostname;
  db.prepare(
    "INSERT INTO short_links (id,slug,name,target,created_at,expires_at,user_id) VALUES (?,?,?,?,?,?,?)",
  ).run(linkId, slug, name, target, now(), expiryFrom(expiry), user.id);
  return {
    link: publicLink(
      db
        .prepare<unknown[], Models.LinkRecord>(
          "SELECT * FROM short_links WHERE id=?",
        )
        .get(linkId)!,
    ),
  };
}

export async function updateLink(
  user: Models.Principal,
  body: Models.MutationBody,
  resourceId: string,
) {
  const link = db
    .prepare<unknown[], Models.LinkRecord>(
      "SELECT * FROM short_links WHERE id=? AND user_id=?",
    )
    .get(resourceId, user.id);
  if (!link) {
    throw new HttpError(404, "Short link not found.");
  }

  const target =
    body.target === undefined ? link.target : normalizeTarget(body.target);
  const slug = body.slug === undefined ? link.slug : validSlug(body.slug);
  const name =
    body.name === undefined
      ? link.name
      : String(body.name).trim().slice(0, 100) || link.name;
  let expiresAt = link.expires_at;
  if (body.expiry !== undefined) {
    if (!["permanent", "1h", "1d", "7d", "30d"].includes(body.expiry)) {
      throw new HttpError(400, "Invalid expiry.");
    }
    expiresAt = expiryFrom(body.expiry);
  }
  if (
    db
      .prepare<unknown[], Models.LinkRecord>(
        "SELECT 1 FROM short_links WHERE slug=? AND id!=?",
      )
      .get(slug, link.id)
  ) {
    throw new HttpError(409, "That short link is already in use.");
  }
  db.prepare(
    "UPDATE short_links SET slug=?,name=?,target=?,expires_at=? WHERE id=?",
  ).run(slug, name, target, expiresAt, link.id);
  return {
    link: publicLink(
      db
        .prepare<unknown[], Models.LinkRecord>(
          "SELECT * FROM short_links WHERE id=?",
        )
        .get(link.id)!,
    ),
  };
}

export async function deleteLink(user: Models.Principal, resourceId: string) {
  const result = db
    .prepare("DELETE FROM short_links WHERE id=? AND user_id=?")
    .run(resourceId, user.id);
  if (!result.changes) throw new HttpError(404, "Short link not found.");
  return { deleted: true };
}
