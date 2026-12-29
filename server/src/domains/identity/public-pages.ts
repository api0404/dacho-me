import { fileOrigin, publicOrigin } from "../../shared/origins.js";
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
import {
  maxPageImageBytes,
  pageImageChoices,
  readPageImageFile,
} from "../library/page-images.js";
import { requireBrowser } from "./authorization.js";
import { normalizeProfileSlug } from "./profile-slugs.js";
import {
  pageTypeSchema,
  pageWidthSchema,
  parsePageBlocks,
  blockAssetIds,
  renderTypedPage,
  type PageType,
  type PageWidth,
  type PageBlock,
} from "./public-page-blocks.js";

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
    pageType?: PageType;
    layoutWidth?: PageWidth;
    blocks?: PageBlock[];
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
  page_type: PageType;
  layout_width: PageWidth;
  blocks: PageBlock[];
  published_content: PublishedContent | null;
};
type PublishedContent = Pick<
  PageRow,
  | "name"
  | "bio"
  | "instagram"
  | "github"
  | "website"
  | "links"
  | "featured"
  | "seo_title"
  | "seo_description"
  | "introduction"
  | "featured_title"
  | "indexable"
  | "page_type"
  | "layout_width"
  | "blocks"
>;

export async function indexablePublicPaths() {
  const { rows } = await postgresConnection().query<{ slug: string }>(
    "SELECT slug FROM identity.public_pages WHERE slug IS NOT NULL AND coalesce((published_content->>'indexable')::boolean,indexable) ORDER BY slug",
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

export async function readVisiblePageAsset(
  pageId: string,
  slug: string,
  assetId: string,
) {
  return (
    await postgresConnection().query<{ mime: string; bytes: Buffer }>(
      `SELECT a.mime,a.bytes FROM identity.public_page_assets a JOIN identity.public_pages p ON p.id=a.page_id
      WHERE p.id=$1 AND p.slug=$2 AND a.id::text=$3 AND EXISTS (
        SELECT 1 FROM jsonb_array_elements(coalesce(p.published_content->'blocks',p.blocks)) AS b(block)
        WHERE NOT coalesce((block->>'hidden')::boolean,false)
          AND ((block->>'kind'='image' AND block->>'assetId'=$3)
            OR (block->>'kind'='gallery' AND EXISTS (
              SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(block->'images')='array' THEN block->'images' ELSE '[]'::jsonb END) AS i(image)
              WHERE image->>'assetId'=$3)))
      )`,
      [pageId, slug, assetId],
    )
  ).rows[0];
}

export async function readPublicPageAsset(pageId: string, assetId: string) {
  return (
    await postgresConnection().query<{ mime: string; bytes: Buffer }>(
      "SELECT mime,bytes FROM identity.public_page_assets WHERE page_id=$1 AND id::text=$2",
      [pageId, assetId],
    )
  ).rows[0];
}

export async function readPublishedPageImage(pageId: string, version: string) {
  return (
    await postgresConnection().query<{ mime: string; bytes: Buffer }>(
      `SELECT i.mime,i.bytes FROM identity.public_page_images i JOIN identity.public_pages p ON p.id=i.page_id
     WHERE p.id=$1 AND p.slug IS NOT NULL AND p.published_content IS NULL AND i.version=$2
     UNION ALL SELECT i.mime,i.bytes FROM identity.public_page_published_images i JOIN identity.public_pages p ON p.id=i.page_id
     WHERE p.id=$1 AND p.slug IS NOT NULL AND p.published_content IS NOT NULL AND i.version=$2`,
      [pageId, version],
    )
  ).rows[0];
}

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
      pageType: row.page_type,
      layoutWidth: row.layout_width,
      blocks: row.blocks,
      hasUnpublishedChanges: row.published_content !== null,
      pageImage: row.imageVersion
        ? "/api/account/public-pages/" +
          encodeURIComponent(id) +
          "/image?v=" +
          row.imageVersion
        : null,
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
    SELECT p.*,u.image,u."updatedAt",CASE WHEN p.published_content IS NULL THEN i.version ELSE pi.version END AS "imageVersion" FROM identity.public_pages p
    JOIN identity."user" u ON u.id=p.user_id
    LEFT JOIN identity.public_page_images i ON i.page_id=p.id
    LEFT JOIN identity.public_page_published_images pi ON pi.page_id=p.id WHERE lower(p.slug)=$1
  `,
    [slug],
  );
  if (!row) throw new HttpError(404, "Profile not found.");
  return { ...row, ...(row.published_content ?? {}) };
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
              fileOrigin +
              "/collection/" +
              encodeURIComponent(item.collectionId),
          },
        ]
      : [];
  });
  const links = readLinks(row).sort(
    (a, b) => Number(b.pinned) - Number(a.pinned),
  );
  const { name, bio, instagram, github, website } = row;
  const profile = {
    pageType: row.page_type,
    layoutWidth: row.layout_width,
    blocks: row.blocks.filter((block) => !block.hidden),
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
      (row.page_type === "profile" && avatarMime(row.image)
        ? "/api/profile/avatar?" +
          (root ? "" : "slug=" + encodeURIComponent(slug) + "&") +
          "v=" +
          row.updatedAt.getTime()
        : null),
  };
  if (row.page_type !== "profile" || profile.blocks.length) {
    const allLinks = [...profile.links];
    const add = (label: string, url: string) => {
      if (!allLinks.some((link) => link.url === url))
        allLinks.push({ label, url, pinned: false });
    };
    if (profile.website) add("Website", profile.website);
    if (profile.github)
      add("GitHub", "https://github.com/" + encodeURIComponent(profile.github));
    if (profile.instagram)
      add(
        "Instagram",
        "https://www.instagram.com/" +
          encodeURIComponent(profile.instagram) +
          "/",
      );
    return {
      ...profile,
      renderedHtml: renderTypedPage(
        { ...profile, links: allLinks },
        (id) =>
          "/api/profile/asset?slug=" +
          encodeURIComponent(slug) +
          "&id=" +
          encodeURIComponent(id),
      ),
    };
  }
  return { ...profile, renderedHtml: undefined };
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
    pageType: {
      type: "string",
      enum: ["profile", "project", "article", "blank"],
    },
    layoutWidth: { type: "string", enum: ["compact", "standard", "wide"] },
    blocks: {
      type: "array",
      maxItems: 40,
      items: { type: "object", additionalProperties: true },
    },
    draftOnly: { type: "boolean" },
    previewPageId: limited(128),
    expectedRevision: {
      type: "string",
      minLength: 43,
      maxLength: 43,
      pattern: "^[A-Za-z0-9_-]{43}$",
    },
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
  if (bytes.length > maxPageImageBytes)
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

const pageLimit = (admin: boolean) => (admin ? 50 : 10);

async function save(
  user: string,
  admin: boolean,
  input: PageInput,
  id?: string,
  keepUnpublished = false,
  expectedRevision?: string,
) {
  try {
    return await inTransaction(postgresPool(), async (db) => {
      admin = await lockPageAccount(user);
      const existing = id
        ? (
            await db.query<PageRow>(
              "SELECT * FROM identity.public_pages WHERE id=$1 AND user_id=$2",
              [id, user],
            )
          ).rows[0]
        : undefined;
      if (id && !existing) throw new HttpError(404, "Page not found.");
      if (id && expectedRevision) await checkedPage(user, id, expectedRevision);

      if (!existing) {
        const { rows } = await db.query<{ count: number }>(
          "SELECT count(*)::int AS count FROM identity.public_pages WHERE user_id=$1",
          [user],
        );
        if (rows[0].count >= pageLimit(admin))
          throw new HttpError(409, "Your public page limit has been reached.");
      }
      const slug = keepUnpublished
        ? (existing?.slug ?? null)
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
      const pageType = pageTypeSchema.parse(
        input.pageType ?? existing?.page_type ?? "profile",
      );
      const layoutWidth = pageWidthSchema.parse(
        input.layoutWidth ?? existing?.layout_width ?? "standard",
      );
      const blocks = parsePageBlocks(input.blocks ?? existing?.blocks ?? []);
      const assets = blockAssetIds(blocks);
      if (assets.length) {
        const { rows } = await db.query(
          "SELECT id FROM identity.public_page_assets WHERE page_id=$1 AND id=ANY($2::uuid[])",
          [pageId, assets],
        );
        if (rows.length !== assets.length)
          throw new HttpError(400, "Choose images uploaded to this page.");
      }
      // Freeze the current public version only on the first private edit.
      if (
        keepUnpublished &&
        existing &&
        existing.slug !== null &&
        existing.published_content === null
      ) {
        const {
          name,
          bio,
          instagram,
          github,
          website,
          links,
          featured,
          seo_title,
          seo_description,
          introduction,
          featured_title,
          indexable,
          page_type,
          layout_width,
          blocks,
        } = existing;
        const snapshot: PublishedContent = {
          name,
          bio,
          instagram,
          github,
          website,
          links,
          featured,
          seo_title,
          seo_description,
          introduction,
          featured_title,
          indexable,
          page_type,
          layout_width,
          blocks,
        };
        await db.query(
          "UPDATE identity.public_pages SET published_content=$2::jsonb WHERE id=$1",
          [pageId, JSON.stringify(snapshot)],
        );
        await db.query(
          "INSERT INTO identity.public_page_published_images(page_id,version,mime,bytes) SELECT page_id,version,mime,bytes FROM identity.public_page_images WHERE page_id=$1 ON CONFLICT(page_id) DO NOTHING",
          [pageId],
        );
      }
      await db.query(
        `
        INSERT INTO identity.public_pages (id,user_id,slug,name,bio,instagram,github,website,links,featured,
          seo_title,seo_description,introduction,featured_title,indexable,page_type,layout_width,blocks)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18::jsonb)
        ON CONFLICT(id) DO UPDATE SET slug=excluded.slug,name=excluded.name,bio=excluded.bio,
          instagram=excluded.instagram,github=excluded.github,website=excluded.website,links=excluded.links,
          featured=excluded.featured,seo_title=excluded.seo_title,seo_description=excluded.seo_description,
          introduction=excluded.introduction,featured_title=excluded.featured_title,indexable=excluded.indexable,
          page_type=excluded.page_type,layout_width=excluded.layout_width,blocks=excluded.blocks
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
          pageType,
          layoutWidth,
          JSON.stringify(blocks),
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
      if (!keepUnpublished && existing?.published_content) {
        await db.query(
          "UPDATE identity.public_pages SET published_content=NULL WHERE id=$1",
          [pageId],
        );
        await db.query(
          "DELETE FROM identity.public_page_published_images WHERE page_id=$1",
          [pageId],
        );
      }
      const {
        rows: [storedImage],
      } = await db.query<{ version: string }>(
        "SELECT version FROM identity.public_page_images WHERE page_id=$1",
        [pageId],
      );
      return {
        id: pageId,
        pageImage: storedImage?.version
          ? "/api/account/public-pages/" +
            encodeURIComponent(pageId) +
            "/image?v=" +
            storedImage.version
          : null,
      };
    });
  } catch (error) {
    if ((error as { code?: string }).code === "23505")
      throw new HttpError(409, "That address is already taken.");
    throw error;
  }
}

export type OwnedPublicPage = Awaited<
  ReturnType<typeof ownedPublicPages>
>[number];

export function pageSnapshot(page: OwnedPublicPage) {
  return {
    ...page,
    revision: fingerprint(page),
    published: page.slug !== null,
    url: page.slug === null ? null : publicOrigin + "/" + page.slug,
  };
}

export async function ownedPage(user: string, id: string) {
  const page = (await ownedPublicPages(user)).find((item) => item.id === id);
  if (!page) throw new HttpError(404, "Page not found.");
  return pageSnapshot(page);
}

// Caller holds the account row lock for the entire mutation and receipt.
export async function lockPageAccount(user: string) {
  const {
    rows: [account],
  } = await postgresConnection().query<{ role: string | null }>(
    'SELECT role FROM identity."user" WHERE id=$1 AND "emailVerified" AND (NOT coalesce(banned,false) OR "banExpires"<=CURRENT_TIMESTAMP) FOR UPDATE',
    [user],
  );
  if (!account)
    throw new HttpError(403, "Account access is no longer enabled.");
  return account.role === "admin";
}

export async function createPageDraft(user: string, input: PageInput) {
  const admin = await lockPageAccount(user);
  const result = await save(
    user,
    admin,
    { ...input, indexable: input.indexable ?? false },
    undefined,
    true,
  );
  return ownedPage(user, result.id);
}

export async function checkedPage(user: string, id: string, revision: string) {
  const page = await ownedPage(user, id);
  if (page.revision !== revision)
    throw new HttpError(
      409,
      "Page changed. Read the current page before retrying.",
    );
  return page;
}

export async function editOwnedPage(
  user: string,
  id: string,
  revision: string,
  changes: Partial<PageInput>,
  allowLive: boolean,
  saveAsDraft = false,
) {
  const admin = await lockPageAccount(user);
  const page = await checkedPage(user, id, revision);
  if (page.published && !saveAsDraft && !allowLive)
    throw new HttpError(
      403,
      "Editing a live page requires publication permission and explicit confirmation.",
    );
  const {
    name,
    bio,
    instagram,
    github,
    website,
    seoTitle,
    seoDescription,
    introduction,
    featuredTitle,
    indexable,
    links,
    featured,
    pageType,
    layoutWidth,
    blocks,
  } = page;
  await save(
    user,
    admin,
    {
      name,
      bio,
      instagram,
      github,
      website,
      seoTitle,
      seoDescription,
      introduction,
      featuredTitle,
      indexable,
      links,
      featured,
      pageType,
      layoutWidth,
      blocks,
      ...changes,
      slug: page.slug ?? undefined,
    },
    id,
    !page.published || saveAsDraft,
  );
  return ownedPage(user, id);
}

/** Store a private copy of an image on a page. Call it inside a page write. */
export async function addPageAsset(
  user: string,
  pageId: string,
  { mime, bytes }: { mime: string; bytes: Buffer },
) {
  await ownedPage(user, pageId);
  const db = postgresConnection();
  const count = await db.query<{ count: number }>(
    "SELECT count(*)::int AS count FROM identity.public_page_assets WHERE page_id=$1",
    [pageId],
  );
  if (count.rows[0].count >= 24)
    throw new HttpError(409, "This page already has 24 images.");
  const id = randomUUID();
  await db.query(
    "INSERT INTO identity.public_page_assets(id,page_id,mime,bytes) VALUES($1,$2,$3,$4)",
    [id, pageId, mime, bytes],
  );
  return id;
}

export async function setPagePublication(
  user: string,
  id: string,
  revision: string,
  address: string | null,
) {
  await lockPageAccount(user);
  const page = await checkedPage(user, id, revision);
  if (page.slug === "" && address !== "")
    throw new HttpError(
      409,
      "The homepage address cannot be changed or unpublished.",
    );
  if (address !== null && page.published && !page.hasUnpublishedChanges)
    throw new HttpError(409, "This page is already published.");
  if (address !== null && page.published && address !== page.slug)
    throw new HttpError(
      409,
      "Publish the working draft at its current address.",
    );
  if (address === null && !page.published)
    throw new HttpError(409, "This page is already a draft.");
  const slug =
    address === null
      ? null
      : page.slug === "" && address === ""
        ? ""
        : normalizeProfileSlug(address);
  if (address !== null && slug === null)
    throw new HttpError(
      400,
      "Choose an available address using letters, numbers, and hyphens.",
    );
  try {
    await postgresConnection().query(
      "UPDATE identity.public_pages SET slug=$1,published_content=NULL WHERE id=$2 AND user_id=$3",
      [slug, id, user],
    );
    await postgresConnection().query(
      "DELETE FROM identity.public_page_published_images WHERE page_id=$1",
      [id],
    );
  } catch (error) {
    if ((error as { code?: string }).code === "23505")
      throw new HttpError(409, "That address is already taken.");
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
  app.get("/account/public-pages", async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const user = request.principal!.id;
    return {
      pages: (await ownedPublicPages(user)).map(pageSnapshot),
      collections: await publicCollections(user),
      canCreateMultiple: true,
      pageLimit: pageLimit(request.current!.user.role === "admin"),
    };
  });
  app.post<{ Body: PageInput & { draftOnly?: boolean } }>(
    "/account/public-pages",
    {
      schema: { body: formSchema },
      bodyLimit: 3 * 1024 * 1024,
    },
    async (request, reply) => {
      const result = await save(
        request.principal!.id,
        request.current!.user.role === "admin",
        {
          ...request.body,
          indexable: request.body.indexable ?? !request.body.draftOnly,
        },
        undefined,
        request.body.draftOnly === true,
      );
      return reply.code(201).send({
        ...result,
        page: await ownedPage(request.principal!.id, result.id),
      });
    },
  );
  app.put<{
    Body: PageInput & { draftOnly?: boolean; expectedRevision?: string };
    Params: { id: string };
  }>(
    "/account/public-pages/:id",
    {
      schema: { body: formSchema },
      bodyLimit: 3 * 1024 * 1024,
    },
    async (request) => {
      if (!request.body.expectedRevision)
        throw new HttpError(409, "Reload the page before saving.");
      const result = await save(
        request.principal!.id,
        request.current!.user.role === "admin",
        request.body,
        request.params.id,
        request.body.draftOnly === true,
        request.body.expectedRevision,
      );
      return {
        ...result,
        page: await ownedPage(request.principal!.id, result.id),
      };
    },
  );
  app.post<{ Body: PageInput & { previewPageId?: string } }>(
    "/account/public-pages/preview",
    {
      schema: { body: formSchema },
      bodyLimit: 3 * 1024 * 1024,
    },
    async (request, reply) => {
      const user = request.principal!.id;
      const input = request.body;
      const existing = input.previewPageId
        ? (await readOwned(user)).find((row) => row.id === input.previewPageId)
        : undefined;
      if (input.previewPageId && !existing)
        throw new HttpError(404, "Page not found.");
      const collections = new Map(
        (await publicCollections(user)).map((item) => [item.id, item.name]),
      );
      const allowed = new Set(collections.keys());
      for (const item of existing ? readFeatured(existing) : [])
        if (item.kind === "collection") allowed.add(item.collectionId);
      const clean = cleanForm(input, allowed, existing);
      const blocks = parsePageBlocks(input.blocks ?? existing?.blocks ?? []);
      const featured = clean.featured.flatMap((item) =>
        item.kind === "link"
          ? [
              {
                label: item.label,
                description: item.description,
                url: item.url,
              },
            ]
          : collections.has(item.collectionId)
            ? [
                {
                  label: item.label || collections.get(item.collectionId)!,
                  description: item.description,
                  url:
                    fileOrigin +
                    "/collection/" +
                    encodeURIComponent(item.collectionId),
                },
              ]
            : [],
      );
      const image =
        typeof input.image === "string"
          ? (decodePageImage(input.image), input.image)
          : input.image === null
            ? null
            : existing?.imageVersion
              ? "/api/account/public-pages/" +
                encodeURIComponent(existing.id) +
                "/image?v=" +
                existing.imageVersion
              : null;
      const html = renderTypedPage(
        {
          ...clean,
          featured,
          image,
          introduction: input.introduction,
          featuredTitle: input.featuredTitle,
          pageType: pageTypeSchema.parse(
            input.pageType ?? existing?.page_type ?? "profile",
          ),
          layoutWidth: pageWidthSchema.parse(
            input.layoutWidth ?? existing?.layout_width ?? "standard",
          ),
          blocks,
        },
        (id) =>
          "/api/account/public-pages/" +
          encodeURIComponent(existing?.id ?? "") +
          "/assets/" +
          encodeURIComponent(id),
      );
      return reply.header("Cache-Control", "private, no-store").send({ html });
    },
  );
  app.get<{ Params: { id: string } }>(
    "/account/public-pages/:id/image",
    async (request, reply) => {
      await ownedPage(request.principal!.id, request.params.id);
      const image = await readPageImage(request.params.id);
      if (!image) throw new HttpError(404, "Image not found.");
      return reply
        .type(image.mime)
        .header("Cache-Control", "private, no-store")
        .header("X-Content-Type-Options", "nosniff")
        .send(image.bytes);
    },
  );
  app.post<{ Params: { id: string }; Body: { image: string } }>(
    "/account/public-pages/:id/assets",
    {
      bodyLimit: 3 * 1024 * 1024,
      schema: {
        body: {
          type: "object",
          required: ["image"],
          additionalProperties: false,
          properties: {
            image: {
              type: "string",
              maxLength: Math.ceil((2 * 1024 * 1024) / 3) * 4 + 32,
            },
          },
        },
      },
    },
    async (request, reply) => {
      const user = request.principal!.id;
      const asset = decodePageImage(request.body.image);
      if (!asset.bytes.length) throw new HttpError(400, "Image is empty.");
      const id = await inTransaction(postgresPool(), async () => {
        await lockPageAccount(user);
        return addPageAsset(user, request.params.id, asset);
      });
      return reply.code(201).send({ id });
    },
  );
  app.get<{ Querystring: { offset?: string } }>(
    "/account/public-pages/library",
    async (request, reply) => {
      const name = request.headers["x-library-filename"];
      let search = "";
      try {
        if (typeof name === "string") search = decodeURIComponent(name);
      } catch {
        throw new HttpError(400, "Invalid filename search.");
      }
      const offset = Number(request.query.offset || 0);
      if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1_000_000)
        throw new HttpError(400, "Invalid offset.");
      reply.header("Cache-Control", "private, no-store");
      return pageImageChoices(
        request.principal!.id,
        search.trim().slice(0, 100),
        offset,
      );
    },
  );
  app.get<{ Params: { fileId: string } }>(
    "/account/public-pages/library/:fileId",
    async (request, reply) => {
      const image = await readPageImageFile(
        request.principal!.id,
        request.params.fileId,
      );
      return reply
        .type(image.mime)
        .header("Cache-Control", "private, no-store")
        .header("X-Content-Type-Options", "nosniff")
        .send(image.bytes);
    },
  );
  app.get<{ Params: { id: string; assetId: string } }>(
    "/account/public-pages/:id/assets/:assetId",
    async (request, reply) => {
      await ownedPage(request.principal!.id, request.params.id);
      const asset = await readPublicPageAsset(
        request.params.id,
        request.params.assetId,
      );
      if (!asset) throw new HttpError(404, "Image not found.");
      return reply
        .type(asset.mime)
        .header("Cache-Control", "private, no-store")
        .header("X-Content-Type-Options", "nosniff")
        .send(asset.bytes);
    },
  );
  app.get<{ Params: { id: string } }>(
    "/account/public-pages/:id/assets",
    async (request) => {
      await ownedPage(request.principal!.id, request.params.id);
      const { rows } = await postgresConnection().query<{ id: string }>(
        "SELECT id FROM identity.public_page_assets WHERE page_id=$1 ORDER BY created_at",
        [request.params.id],
      );
      return { items: rows };
    },
  );
  app.delete<{ Params: { id: string; assetId: string } }>(
    "/account/public-pages/:id/assets/:assetId",
    async (request, reply) => {
      return inTransaction(postgresPool(), async (db) => {
        await lockPageAccount(request.principal!.id);
        const page = await ownedPage(request.principal!.id, request.params.id);
        const row = (await readOwned(request.principal!.id)).find(
          (item) => item.id === page.id,
        );
        if (
          blockAssetIds([
            ...page.blocks,
            ...(row?.published_content?.blocks ?? []),
          ]).includes(request.params.assetId)
        )
          throw new HttpError(
            409,
            "Remove the image from both draft and published content before deleting it.",
          );
        await db.query(
          "DELETE FROM identity.public_page_assets WHERE page_id=$1 AND id::text=$2",
          [page.id, request.params.assetId],
        );
        return reply.code(204).send();
      });
    },
  );
  app.post<{ Params: { id: string }; Body: { expectedRevision: string } }>(
    "/account/public-pages/:id/unpublish",
    {
      schema: {
        body: {
          type: "object",
          required: ["expectedRevision"],
          additionalProperties: false,
          properties: {
            expectedRevision: { type: "string", minLength: 43, maxLength: 43 },
          },
        },
      },
    },
    async (request) =>
      inTransaction(postgresPool(), () =>
        setPagePublication(
          request.principal!.id,
          request.params.id,
          request.body.expectedRevision,
          null,
        ),
      ),
  );
  app.delete<{
    Params: { id: string };
    Querystring: { expectedRevision?: string };
  }>("/account/public-pages/:id", async (request, reply) => {
    const expected = request.query.expectedRevision;
    if (typeof expected !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(expected))
      throw new HttpError(409, "Reload the page before deleting.");
    await inTransaction(postgresPool(), async () => {
      await lockPageAccount(request.principal!.id);
      await checkedPage(request.principal!.id, request.params.id, expected);
      await removePage(request.principal!.id, request.params.id);
    });
    return reply.code(204).send();
  });
}
