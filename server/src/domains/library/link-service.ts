import {
  inTransaction,
  postgresConnection,
  postgresPool,
} from "../../shared/postgres.js";
import { HttpError } from "../../shared/errors.js";
import { id } from "../../shared/security.js";
import type {
  LinkRecord,
  MutationBody,
  Principal,
} from "../../shared/types.js";
import { normalizeTarget, publicLink, randomSlug, validSlug } from "./links.js";

const days = 86_400_000;
const expiryDurations = new Map([
  ["1h", days / 24],
  ["1d", days],
  ["7d", 7 * days],
  ["30d", 30 * days],
]);

function expiryDate(expiry: string) {
  if (expiry === "permanent") return null;
  const duration = expiryDurations.get(expiry);
  if (!duration) throw new HttpError(400, "Invalid expiry.");
  return new Date(Date.now() + duration);
}

export async function listLinks(user: Principal) {
  const { rows } = await postgresConnection().query<LinkRecord>(
    "SELECT * FROM library.short_links WHERE user_id=$1 ORDER BY created_at DESC LIMIT 1000",
    [user.id],
  );
  return { links: rows.map(publicLink) };
}

export async function browseLinks(
  user: Principal,
  input: {
    query: string;
    status?: "active" | "expired";
    limit: number;
    offset: number;
  },
) {
  const db = postgresConnection();
  const where = `WHERE user_id=$1 AND (strpos(lower(name), lower($2))>0 OR strpos(lower(target), lower($2))>0)
    AND (CASE $3::text WHEN 'active' THEN expires_at IS NULL OR expires_at>$4
      WHEN 'expired' THEN expires_at<=$4 ELSE true END)`;
  const now = new Date();
  const parameters = [user.id, input.query, input.status ?? null, now];
  const [
    {
      rows: [size],
    },
    { rows },
  ] = await Promise.all([
    db.query<{ count: string }>(
      "SELECT COUNT(*) AS count FROM library.short_links " + where,
      parameters,
    ),
    db.query<LinkRecord>(
      "SELECT * FROM library.short_links " +
        where +
        " ORDER BY created_at DESC,id DESC LIMIT $5 OFFSET $6",
      [...parameters, input.limit, input.offset],
    ),
  ]);
  const total = Number(size!.count);
  const items = rows.map((row) => ({
    ...publicLink(row),
    status: row.expires_at && row.expires_at <= now ? "expired" : "active",
  }));
  return {
    items,
    total,
    nextOffset:
      input.offset + items.length < total ? input.offset + items.length : null,
  };
}

export async function findOwnedLink(
  userId: string,
  linkId: string,
  activeOnly = false,
  lock = false,
) {
  const {
    rows: [link],
  } = await postgresConnection().query<LinkRecord>(
    `
    SELECT * FROM library.short_links WHERE id=$1 AND user_id=$2
      AND (NOT $3::boolean OR expires_at IS NULL OR expires_at>CURRENT_TIMESTAMP)
    ${lock ? "FOR UPDATE" : ""}
  `,
    [linkId, userId, activeOnly],
  );
  if (!link) throw new HttpError(404, "Short link not found.");
  return link;
}

export async function createLink(user: Principal, body: MutationBody) {
  const target = normalizeTarget(body.target);
  const customSlug = body.slug?.trim() ? validSlug(body.slug) : null;
  const expiresAt = expiryDate(body.expiry || "permanent");
  const name = body.name?.trim().slice(0, 100) || new URL(target).hostname;
  const linkId = id();
  for (let attempt = 0; attempt < 10; attempt++) {
    const {
      rows: [link],
    } = await postgresConnection().query<LinkRecord>(
      `
      INSERT INTO library.short_links (id,slug,name,target,created_at,expires_at,user_id)
      VALUES ($1,$2,$3,$4,CURRENT_TIMESTAMP,$5,$6) ON CONFLICT (slug) DO NOTHING RETURNING *
    `,
      [linkId, customSlug ?? randomSlug(), name, target, expiresAt, user.id],
    );
    if (link) return { link: publicLink(link) };
    if (customSlug)
      throw new HttpError(409, "That short link is already in use.");
  }
  throw new HttpError(503, "Could not allocate a short link. Try again.");
}

export async function updateLink(
  user: Principal,
  body: MutationBody,
  resourceId: string,
) {
  try {
    return await inTransaction(postgresPool(), async (db) => {
      const current = await findOwnedLink(user.id, resourceId, false, true);
      const target =
        body.target === undefined
          ? current.target
          : normalizeTarget(body.target);
      const slug =
        body.slug === undefined ? current.slug : validSlug(body.slug);
      const name = body.name?.trim().slice(0, 100) || current.name;
      const expiresAt =
        body.expiry === undefined
          ? current.expires_at
          : expiryDate(body.expiry);
      const {
        rows: [updated],
      } = await db.query<LinkRecord>(
        `
        UPDATE library.short_links SET slug=$1,name=$2,target=$3,expires_at=$4 WHERE id=$5 AND user_id=$6 RETURNING *
      `,
        [slug, name, target, expiresAt, resourceId, user.id],
      );
      return { link: publicLink(updated!) };
    });
  } catch (error) {
    if ((error as { code?: string }).code === "23505")
      throw new HttpError(409, "That short link is already in use.");
    throw error;
  }
}

export async function disableLink(user: Principal, resourceId: string) {
  const {
    rows: [link],
  } = await postgresConnection().query<LinkRecord>(
    `
    UPDATE library.short_links SET expires_at=least(expires_at,CURRENT_TIMESTAMP)
    WHERE id=$1 AND user_id=$2 RETURNING *
  `,
    [resourceId, user.id],
  );
  if (!link) throw new HttpError(404, "Short link not found.");
  return { link: publicLink(link), disabled: true };
}

export async function deleteLink(user: Principal, resourceId: string) {
  const result = await postgresConnection().query(
    "DELETE FROM library.short_links WHERE id=$1 AND user_id=$2",
    [resourceId, user.id],
  );
  if (!result.rowCount) throw new HttpError(404, "Short link not found.");
  return { deleted: true };
}
