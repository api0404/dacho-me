import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import {
  inTransaction,
  postgresConnection,
  postgresPool,
} from "../../shared/postgres.js";
import { imageType } from "../../shared/image-type.js";
import { fingerprint } from "../../shared/intent.js";
import { HttpError } from "../../shared/errors.js";
import { requireBrowser } from "./authorization.js";
import { normalizeProfileSlug } from "./profile-slugs.js";

type Link = { label: string; url: string; pinned: boolean };
type Feature =
  | { kind: "link"; label: string; description: string; url: string }
  | {
      kind: "collection";
      label: string;
      description: string;
      collectionId: string;
    };
type Details = {
  name: string;
  bio: string;
  instagram: string;
  github: string;
  website: string;
};
export type PageInput = Pick<Details, "name" | "bio"> &
  Partial<Pick<Details, "instagram" | "github" | "website">> & {
    seoTitle?: string;
    seoDescription?: string;
    introduction?: string;
    featuredTitle?: string;
    indexable?: boolean;
    image?: string | null;
    slug?: string;
    links: Link[];
    featured: {
      kind: "link" | "collection";
      label: string;
      description: string;
      url?: string;
      collectionId?: string;
    }[];
  };
type PageRow = Details & {
  seo_title: string;
  seo_description: string;
  introduction: string;
  featured_title: string;
  indexable: boolean;
  id: string;
  user_id: string;
  slug: string | null;
  links: string;
  featured: string;
  imageVersion?: string | null;
};

export async function indexablePublicPaths() {
  const { rows } = await postgresConnection().query<{ slug: string }>(
    "SELECT slug FROM identity.public_pages WHERE slug IS NOT NULL AND indexable ORDER BY slug",
  );
  return rows.map(({ slug }) => (slug ? "/" + slug : "/"));
}

async function readOwned(user: string) {
  const { rows } = await postgresConnection().query<PageRow>(
    `
    SELECT p.*,i.version AS "imageVersion" FROM identity.public_pages p
    LEFT JOIN identity.public_page_images i ON i.page_id=p.id
    WHERE p.user_id=$1 ORDER BY (p.slug='') DESC NULLS LAST,p.sort_order
  `,
    [user],
  );
  return rows;
}

async function publicCollections(user: string) {
  const { rows } = await postgresConnection().query<{
    id: string;
    name: string;
  }>(
    `
    SELECT id,name FROM library.collections WHERE user_id=$1 AND visibility='public'
      AND (expires_at IS NULL OR expires_at>CURRENT_TIMESTAMP) ORDER BY created_at DESC
  `,
    [user],
  );
  return rows;
}

export async function ownsHomepage(user: string) {
  return !!(
    await postgresConnection().query(
      "SELECT 1 FROM identity.public_pages WHERE user_id=$1 AND slug=''",
      [user],
    )
  ).rowCount;
}

const readLinks = (row: PageRow) => JSON.parse(row.links) as Link[];
const readFeatured = (row: PageRow) => JSON.parse(row.featured) as Feature[];
const pageImageUrl = (
  slug: string | null,
  version: string | null | undefined,
) =>
  slug != null && version
    ? "/api/profile/avatar?" +
      (slug ? "slug=" + encodeURIComponent(slug) + "&" : "") +
      "image=" +
      version
    : null;

export async function readPageImage(pageId: string) {
  return (
    await postgresConnection().query<{ mime: string; bytes: Buffer }>(
      "SELECT mime,bytes FROM identity.public_page_images WHERE page_id=$1",
      [pageId],
    )
  ).rows[0];
}

export async function ownedPublicPages(user: string) {
  return (await readOwned(user)).map((row) => {
    const { id, slug, name, bio, instagram, github, website } = row;
    return {
      id,
      slug,
      name,
      bio,
      instagram,
      github,
      website,
      seoTitle: row.seo_title,
      seoDescription: row.seo_description,
      introduction: row.introduction,
      featuredTitle: row.featured_title,
      indexable: row.indexable,
      links: readLinks(row),
      featured: readFeatured(row),
      pageImage: pageImageUrl(slug, row.imageVersion),
    };
  });
}

export async function getPublicPage(raw: unknown) {
  let slug = "";
  if (raw !== undefined) {
    if (typeof raw !== "string") throw new HttpError(404, "Profile not found.");
    const normalized = normalizeProfileSlug(raw);
    if (!normalized) throw new HttpError(404, "Profile not found.");
    slug = normalized;
  }
  const {
    rows: [row],
  } = await postgresConnection().query<
    PageRow & { image: string | null; updatedAt: Date }
  >(
    `
    SELECT p.*,u.image,u."updatedAt",i.version AS "imageVersion" FROM identity.public_pages p
    JOIN identity."user" u ON u.id=p.user_id
    LEFT JOIN identity.public_page_images i ON i.page_id=p.id WHERE lower(p.slug)=$1
  `,
    [slug],
  );
  if (!row) throw new HttpError(404, "Profile not found.");
  return row;
}

export const avatarMime = (image: string | null) =>
  image?.match(
    /^\/api\/account\/avatar\?type=(image\/(?:jpeg|png|webp))$/,
  )?.[1];

export async function displayPublicPage(
  row: Awaited<ReturnType<typeof getPublicPage>>,
) {
  const slug = row.slug ?? "";
  const root = slug === "";
  const items = readFeatured(row);
  const collections = new Map(
    items.some((item) => item.kind === "collection")
      ? (await publicCollections(row.user_id)).map((collection) => [
          collection.id,
          collection.name,
        ])
      : [],
  );
  const featured = items.flatMap((item) => {
    if (item.kind === "link")
      return [
        { label: item.label, description: item.description, url: item.url },
      ];
    const name = collections.get(item.collectionId);
    return name
      ? [
          {
            label: item.label || name,
            description: item.description,
            url:
              "https://f.dacho.me/collection/" +
              encodeURIComponent(item.collectionId),
          },
        ]
      : [];
  });
  const links = readLinks(row).sort(
    (a, b) => Number(b.pinned) - Number(a.pinned),
  );
  const { name, bio, instagram, github, website } = row;
  return {
    seoTitle: row.seo_title,
    seoDescription: row.seo_description,
    introduction: row.introduction,
    featuredTitle: row.featured_title,
    indexable: !!row.indexable,
    name,
    slug,
    path: root ? "/" : "/" + slug,
    bio,
    instagram,
    github,
    website,
    root,
    links,
    featured,
    image:
      pageImageUrl(row.slug, row.imageVersion) ??
      (avatarMime(row.image)
        ? "/api/profile/avatar?" +
          (root ? "" : "slug=" + encodeURIComponent(slug) + "&") +
          "v=" +
          row.updatedAt.getTime()
        : null),
  };
}

const limited = (maxLength: number) => ({ type: "string", maxLength });
const linkSchema = {
  type: "object",
  additionalProperties: false,
  required: ["label", "url", "pinned"],
  properties: {
    label: limited(80),
    url: limited(2048),
    pinned: { type: "boolean" },
  },
};
const featureSchema = {
  type: "object",
  additionalProperties: false,
  required: ["kind", "label", "description"],
  properties: {
    kind: { type: "string", enum: ["link", "collection"] },
    label: limited(80),
    description: limited(180),
    url: limited(2048),
    collectionId: limited(128),
  },
};
const formSchema = {
  type: "object",
  additionalProperties: false,
  required: ["name", "bio", "links", "featured"],
  properties: {
    seoTitle: limited(120),
    seoDescription: limited(300),
    introduction: limited(1500),
    featuredTitle: limited(80),
    indexable: { type: "boolean" },
    name: limited(80),
    bio: limited(500),
    instagram: limited(30),
    github: limited(30),
    website: limited(2048),
    slug: limited(30),
    image: {
      type: ["string", "null"],
      maxLength: Math.ceil((2 * 1024 * 1024) / 3) * 4 + 32,
    },
    links: { type: "array", maxItems: 15, items: linkSchema },
    featured: { type: "array", maxItems: 6, items: featureSchema },
  },
};

function httpsUrl(value: string | undefined) {
  try {
    const url = new URL(value?.trim() ?? "");
    if (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      url.href.length <= 2048
    )
      return url.href;
  } catch {}
  throw new HttpError(400, "Use a valid HTTPS address for each link.");
}

function decodePageImage(value: string) {
  const match = /^data:(image\/(?:jpeg|png|webp));base64,/.exec(value);
  if (!match) throw new HttpError(400, "Upload a JPEG, PNG, or WebP image.");
  const encoded = value.slice(match[0].length);
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.length > 2 * 1024 * 1024)
    throw new HttpError(413, "Page images must be at most 2 MB.");
  const mime = imageType(bytes);
  if (mime !== match[1] || encoded !== bytes.toString("base64"))
    throw new HttpError(400, "Upload a valid JPEG, PNG, or WebP image.");
  return { bytes, mime };
}

function cleanForm(
  input: PageInput,
  knownCollections: Set<string>,
  existing: PageRow | undefined,
) {
  const name = input.name.trim();
  if (!name) throw new HttpError(400, "Enter a page name.");
  const handle = (raw: string) => {
    const text = raw.trim().replace(/^@/, "");
    if (!/^[A-Za-z0-9._-]{0,30}$/.test(text))
      throw new HttpError(400, "Enter a valid social handle.");
    return text;
  };
  const links = input.links.map(({ label, url, pinned }) => {
    if (!label.trim()) throw new HttpError(400, "Enter a label for each link.");
    return { label: label.trim(), url: httpsUrl(url), pinned };
  });
  const featured: Feature[] = input.featured.map(
    ({ kind, label, description, url, collectionId }) => {
      const display = { label: label.trim(), description: description.trim() };
      if (kind === "link") {
        if (!display.label)
          throw new HttpError(400, "Enter a title for each featured link.");
        return { kind, ...display, url: httpsUrl(url) };
      }
      if (!collectionId || !knownCollections.has(collectionId))
        throw new HttpError(
          400,
          "Choose one of your public collections to feature.",
        );
      return { kind, ...display, collectionId };
    },
  );
  const website = (input.website ?? existing?.website ?? "").trim();
  return {
    name,
    bio: input.bio.trim(),
    instagram: handle(input.instagram ?? existing?.instagram ?? ""),
    github: handle(input.github ?? existing?.github ?? ""),
    website: website ? httpsUrl(website) : "",
    links,
    featured,
  };
}

async function save(
  user: string,
  admin: boolean,
  input: PageInput,
  id?: string,
  keepUnpublished = false,
) {
  try {
    return await inTransaction(postgresPool(), async (db) => {
      await db.query('SELECT id FROM identity."user" WHERE id=$1 FOR UPDATE', [
        user,
      ]);
      const existing = id
        ? (
            await db.query<PageRow>(
              "SELECT * FROM identity.public_pages WHERE id=$1 AND user_id=$2",
              [id, user],
            )
          ).rows[0]
        : undefined;
      if (id && !existing) throw new HttpError(404, "Page not found.");
      if (!existing && !admin && (await readOwned(user)).length)
        throw new HttpError(409, "Edit your existing public page.");
      const slug = keepUnpublished
        ? null
        : existing?.slug === "" || (admin && !existing && input.slug === "")
          ? ""
          : normalizeProfileSlug(input.slug ?? "");
      if (slug === null && !keepUnpublished)
        throw new HttpError(
          400,
          "Choose an available address using letters, numbers, and hyphens.",
        );
      const allowed = new Set(
        (await publicCollections(user)).map((item) => item.id),
      );
      for (const item of existing ? readFeatured(existing) : []) {
        if (item.kind === "collection") allowed.add(item.collectionId);
      }
      const { name, bio, instagram, github, website, links, featured } =
        cleanForm(input, allowed, existing);
      const image =
        typeof input.image === "string"
          ? decodePageImage(input.image)
          : input.image;
      const pageId = existing?.id ?? randomUUID();
      await db.query(
        `
        INSERT INTO identity.public_pages (id,user_id,slug,name,bio,instagram,github,website,links,featured,
          seo_title,seo_description,introduction,featured_title,indexable)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
        ON CONFLICT(id) DO UPDATE SET slug=excluded.slug,name=excluded.name,bio=excluded.bio,
          instagram=excluded.instagram,github=excluded.github,website=excluded.website,links=excluded.links,
          featured=excluded.featured,seo_title=excluded.seo_title,seo_description=excluded.seo_description,
          introduction=excluded.introduction,featured_title=excluded.featured_title,indexable=excluded.indexable
      `,
        [
          pageId,
          user,
          slug,
          name,
          bio,
          instagram,
          github,
          website,
          JSON.stringify(links),
          JSON.stringify(featured),
          input.seoTitle?.trim() ?? existing?.seo_title ?? "",
          input.seoDescription?.trim() ?? existing?.seo_description ?? "",
          input.introduction?.trim() ?? existing?.introduction ?? "",
          input.featuredTitle?.trim() ||
            existing?.featured_title ||
            "Selected projects",
          input.indexable ?? existing?.indexable ?? true,
        ],
      );
      if (image === null)
        await db.query(
          "DELETE FROM identity.public_page_images WHERE page_id=$1",
          [pageId],
        );
      if (image)
        await db.query(
          `
        INSERT INTO identity.public_page_images (page_id,version,mime,bytes) VALUES ($1,$2,$3,$4)
        ON CONFLICT(page_id) DO UPDATE SET version=excluded.version,mime=excluded.mime,bytes=excluded.bytes
      `,
          [pageId, randomUUID(), image.mime, image.bytes],
        );
      const {
        rows: [storedImage],
      } = await db.query<{ version: string }>(
        "SELECT version FROM identity.public_page_images WHERE page_id=$1",
        [pageId],
      );
      return {
        id: pageId,
        pageImage: pageImageUrl(slug, storedImage?.version),
      };
    });
  } catch (error) {
    if ((error as { code?: string }).code === "23505")
      throw new HttpError(409, "That address is already taken.");
    throw error;
  }
}

export type OwnedPublicPage = Awaited<ReturnType<typeof ownedPublicPages>>[number];

export function pageSnapshot(page: OwnedPublicPage) {
  return { ...page, revision: fingerprint(page), published: page.slug !== null,
    url: page.slug === null ? null : "https://dacho.me/" + page.slug };
}

export async function ownedPage(user: string, id: string) {
  const page = (await ownedPublicPages(user)).find(item => item.id === id);
  if (!page) throw new HttpError(404, "Page not found.");
  return pageSnapshot(page);
}

// Caller holds the account row lock for the entire mutation and receipt.
export async function lockPageAccount(user: string) {
  const { rows: [account] } = await postgresConnection().query<{ role: string | null }>(
    'SELECT role FROM identity."user" WHERE id=$1 AND "emailVerified" AND (NOT coalesce(banned,false) OR "banExpires"<=CURRENT_TIMESTAMP) FOR UPDATE', [user]);
  if (!account) throw new HttpError(403, "Account access is no longer enabled.");
  return account.role === "admin";
}

export async function createPageDraft(user: string, input: PageInput) {
  const admin = await lockPageAccount(user);
  const result = await save(user, admin, { ...input, indexable: input.indexable ?? false }, undefined, true);
  return ownedPage(user, result.id);
}

export async function checkedPage(user: string, id: string, revision: string) {
  const page = await ownedPage(user, id);
  if (page.revision !== revision) throw new HttpError(409, "Page changed. Read the current page before retrying.");
  return page;
}

export async function editOwnedPage(user: string, id: string, revision: string, changes: Partial<PageInput>, allowLive: boolean) {
  const admin = await lockPageAccount(user);
  const page = await checkedPage(user, id, revision);
  if (page.published && !allowLive) throw new HttpError(403, "Editing a live page requires publication permission and explicit confirmation.");
  const { name, bio, instagram, github, website, seoTitle, seoDescription, introduction, featuredTitle, indexable, links, featured } = page;
  await save(user, admin, { name, bio, instagram, github, website, seoTitle, seoDescription, introduction,
    featuredTitle, indexable, links, featured, ...changes, slug: page.slug ?? undefined }, id, !page.published);
  return ownedPage(user, id);
}

export async function setPagePublication(user: string, id: string, revision: string, address: string | null) {
  await lockPageAccount(user);
  const page = await checkedPage(user, id, revision);
  if (page.slug === "") throw new HttpError(409, "The homepage address cannot be changed or unpublished.");
  if (address !== null && page.published) throw new HttpError(409, "This page is already published.");
  if (address === null && !page.published) throw new HttpError(409, "This page is already a draft.");
  const slug = address === null ? null : normalizeProfileSlug(address);
  if (address !== null && slug === null) throw new HttpError(400, "Choose an available address using letters, numbers, and hyphens.");
  try {
    await postgresConnection().query("UPDATE identity.public_pages SET slug=$1 WHERE id=$2 AND user_id=$3", [slug, id, user]);
  } catch (error) {
    if ((error as { code?: string }).code === "23505") throw new HttpError(409, "That address is already taken.");
    throw error;
  }
  return ownedPage(user, id);
}

async function removePage(user: string, id: string) {
  const deleted = await postgresConnection().query(
    "DELETE FROM identity.public_pages WHERE id=$1 AND user_id=$2 AND slug IS DISTINCT FROM ''",
    [id, user],
  );
  if (deleted.rowCount) return;
  if (
    (
      await postgresConnection().query(
        "SELECT 1 FROM identity.public_pages WHERE id=$1 AND user_id=$2 AND slug=''",
        [id, user],
      )
    ).rowCount
  )
    throw new HttpError(409, "The homepage cannot be deleted.");
  throw new HttpError(404, "Page not found.");
}

export async function registerPublicPageEditor(app: FastifyInstance) {
  app.addHook("onRequest", requireBrowser);
  app.get("/account/public-pages", async (request) => {
    const user = request.principal!.id;
    return {
      pages: await ownedPublicPages(user),
      collections: await publicCollections(user),
      canCreateMultiple: request.current!.user.role === "admin",
    };
  });
  app.post<{ Body: PageInput }>(
    "/account/public-pages",
    {
      schema: { body: formSchema },
      bodyLimit: 3 * 1024 * 1024,
    },
    async (request, reply) => {
      const result = await save(
        request.principal!.id,
        request.current!.user.role === "admin",
        request.body,
      );
      return reply.code(201).send(result);
    },
  );
  app.put<{ Body: PageInput; Params: { id: string } }>(
    "/account/public-pages/:id",
    {
      schema: { body: formSchema },
      bodyLimit: 3 * 1024 * 1024,
    },
    async (request) =>
      save(
        request.principal!.id,
        request.current!.user.role === "admin",
        request.body,
        request.params.id,
      ),
  );
  app.delete<{ Params: { id: string } }>(
    "/account/public-pages/:id",
    async (request, reply) => {
      await removePage(request.principal!.id, request.params.id);
      return reply.code(204).send();
    },
  );
}
