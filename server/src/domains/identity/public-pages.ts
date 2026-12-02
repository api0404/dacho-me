import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { adminEmail } from "../../shared/config.js";
import { db } from "../../shared/database.js";
import { imageType } from "../../shared/image-type.js";
import { HttpError } from "../../shared/errors.js";
import { requireBrowser } from "./authorization.js";
import { normalizeProfileSlug } from "./profile-slugs.js";

type Link = { label: string; url: string; pinned: boolean };
type Feature = { kind: "link"; label: string; description: string; url: string } |
  { kind: "collection"; label: string; description: string; collectionId: string };
type Details = { name: string; bio: string; instagram: string; github: string; website: string };
type PageInput = Pick<Details, "name" | "bio"> & Partial<Pick<Details, "instagram" | "github" | "website">> & {
  seoTitle?: string;
  seoDescription?: string;
  introduction?: string;
  featuredTitle?: string;
  indexable?: boolean;
  image?: string | null;
  slug?: string;
  links: Link[];
  featured: { kind: "link" | "collection"; label: string; description: string; url?: string; collectionId?: string }[];
};
type PageRow = Details & { seo_title: string; seo_description: string; introduction: string; featured_title: string; indexable: number; id: string; user_id: string; slug: string | null; links: string; featured: string; imageVersion?: string | null };

db.exec(`CREATE TABLE IF NOT EXISTS public_pages (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  slug TEXT UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL, bio TEXT NOT NULL DEFAULT '', instagram TEXT NOT NULL DEFAULT '',
  github TEXT NOT NULL DEFAULT '', website TEXT NOT NULL DEFAULT '',
  links TEXT NOT NULL DEFAULT '[]', featured TEXT NOT NULL DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS public_pages_owner ON public_pages(user_id);
CREATE TABLE IF NOT EXISTS public_page_migrations (name TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS public_page_images (
  page_id TEXT PRIMARY KEY REFERENCES public_pages(id) ON DELETE CASCADE,
  version TEXT NOT NULL,
  mime TEXT NOT NULL,
  bytes BLOB NOT NULL
);`);

// Additive fields keep existing published addresses and legacy clients compatible.
const pageColumns = new Set(db.prepare("PRAGMA table_info(public_pages)").all().map(row => (row as { name: string }).name));
for (const [name, definition] of Object.entries({ seo_title: "TEXT NOT NULL DEFAULT ''", seo_description: "TEXT NOT NULL DEFAULT ''", introduction: "TEXT NOT NULL DEFAULT ''", featured_title: "TEXT NOT NULL DEFAULT 'Selected projects'", indexable: "INTEGER NOT NULL DEFAULT 1" })) {
  if (!pageColumns.has(name)) db.exec(`ALTER TABLE public_pages ADD COLUMN ${name} ${definition}`);
}

export function indexablePublicPaths() {
  return db.prepare<[], { slug: string }>("SELECT slug FROM public_pages WHERE slug IS NOT NULL AND indexable=1 ORDER BY slug").all()
    .map(row => row.slug ? "/" + row.slug : "/");
}

const legacyId = (user: string) => "profile-" + user;
const readOwned = db.prepare<[string], PageRow>(`SELECT p.*,i.version AS imageVersion FROM public_pages p
       LEFT JOIN public_page_images i ON i.page_id=p.id
       WHERE p.user_id=? ORDER BY (p.slug='') DESC,p.rowid`);
const readOne = db.prepare<[string, string], PageRow>("SELECT * FROM public_pages WHERE id=? AND user_id=?");
function publicCollections(user: string) {
  return db.prepare<[string, number], { id: string; name: string }>(
    "SELECT id,name FROM bundles WHERE user_id=? AND visibility='public' AND (expires_at IS NULL OR expires_at>?) ORDER BY created_at DESC",
  ).all(user, Date.now());
}

export function migratePublicPages() {
  db.transaction(() => {
    if (db.prepare("SELECT 1 FROM public_page_migrations WHERE name='legacy-profiles'").get()) return;
    db.exec(`
      INSERT OR IGNORE INTO public_pages (id,user_id,slug,name,bio,instagram,github,website)
      SELECT 'profile-' || u.id,u.id,p.slug,u.name,p.bio,p.instagram,p.github,p.website
      FROM user_profiles p JOIN user u ON u.id=p.user_id
      WHERE p.slug IS NOT NULL AND length(p.slug)>0 AND u.role!='admin'
    `);
    db.prepare(`
      INSERT OR IGNORE INTO public_pages (id,user_id,slug,name,bio,instagram,github,website)
      SELECT 'profile-' || u.id,u.id,'',u.name,COALESCE(p.bio,''),COALESCE(p.instagram,''),COALESCE(p.github,''),COALESCE(p.website,'')
      FROM user u LEFT JOIN user_profiles p ON p.user_id=u.id
      WHERE u.role='admin' AND (?='' OR lower(u.email)=?) ORDER BY u.createdAt,u.id LIMIT 1
    `).run(adminEmail, adminEmail);
    // Leave bootstrap open on a brand new installation until an owner exists.
    if (db.prepare("SELECT 1 FROM public_pages WHERE slug=''").get())
      db.prepare("INSERT INTO public_page_migrations (name) VALUES ('legacy-profiles')").run();
  }).immediate();
}

// Initial public copy requested by the site owner. Once initialized, Pages is
// the source of truth; clearing or editing content never triggers a reset.
export function initializeHomepageContent() {
  db.transaction(() => {
    const migration = "homepage-editorial-content-v1";
    if (db.prepare("SELECT 1 FROM public_page_migrations WHERE name=?").get(migration)) return;
    const root = db.prepare<[], PageRow>("SELECT * FROM public_pages WHERE slug=''").get();
    if (!root) return;
    const content = JSON.parse(readFileSync(new URL("../../../templates/public-homepage.json", import.meta.url), "utf8")) as {
      seoTitle: string; seoDescription: string; introduction: string; featuredTitle: string; featured: Feature[];
    };
    db.prepare(`UPDATE public_pages SET seo_title=?,seo_description=?,introduction=?,featured_title=?,featured=? WHERE id=?`).run(
      root.seo_title || content.seoTitle.replace("{name}", root.name), root.seo_description || content.seoDescription,
      root.introduction || content.introduction, root.featured_title || content.featuredTitle,
      readFeatured(root).length ? root.featured : JSON.stringify(content.featured), root.id,
    );
    db.prepare("INSERT INTO public_page_migrations (name) VALUES (?)").run(migration);
  }).immediate();
}

export function ownsHomepage(user: string) {
  return !!db.prepare("SELECT 1 FROM public_pages WHERE user_id=? AND slug=''").get(user);
}

// Older Account clients still save a user's original profile through this path.
export function saveLegacyPublicPage(user: string, slug: string | null, details: Details) {
  const pageId = legacyId(user);
  const existing = readOne.get(pageId, user);
  if (!existing && !slug) return;
  const address = existing?.slug === "" ? "" : slug;
  db.prepare(`INSERT INTO public_pages (id,user_id,slug,name,bio,instagram,github,website)
    VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
    slug=excluded.slug,name=excluded.name,bio=excluded.bio,instagram=excluded.instagram,
    github=excluded.github,website=excluded.website`).run(
    pageId, user, address, details.name, details.bio, details.instagram, details.github, details.website,
  );
}

const readLinks = (row: PageRow) => JSON.parse(row.links) as Link[];
const readFeatured = (row: PageRow) => JSON.parse(row.featured) as Feature[];
const pageImageUrl = (slug: string | null, version: string | null | undefined) =>
  slug != null && version
    ? "/api/profile/avatar?" + (slug ? "slug=" + encodeURIComponent(slug) + "&" : "") + "image=" + version
    : null;

export function readPageImage(pageId: string) {
  return db.prepare<[string], { mime: string; bytes: Buffer }>("SELECT mime,bytes FROM public_page_images WHERE page_id=?").get(pageId);
}

export function ownedPublicPages(user: string) {
  return readOwned.all(user).map(row => {
    const { id, slug, name, bio, instagram, github, website } = row;
    return { id, slug, name, bio, instagram, github, website, seoTitle: row.seo_title, seoDescription: row.seo_description, introduction: row.introduction, featuredTitle: row.featured_title, indexable: !!row.indexable, links: readLinks(row), featured: readFeatured(row), pageImage: pageImageUrl(slug, row.imageVersion) };
  });
}

export function getPublicPage(raw: unknown) {
  let slug = "";
  if (raw !== undefined) {
    if (typeof raw !== "string") throw new HttpError(404, "Profile not found.");
    const normalized = normalizeProfileSlug(raw);
    if (!normalized) throw new HttpError(404, "Profile not found.");
    slug = normalized;
  }
  const row = db.prepare<[string], PageRow & { image: string | null; updatedAt: number }>(
    `SELECT p.*,u.image,u.updatedAt,i.version AS imageVersion FROM public_pages p
       JOIN user u ON u.id=p.user_id LEFT JOIN public_page_images i ON i.page_id=p.id WHERE p.slug=?`,
  ).get(slug);
  if (!row) throw new HttpError(404, "Profile not found.");
  return row;
}

export const avatarMime = (image: string | null) =>
  image?.match(/^\/api\/account\/avatar\?type=(image\/(?:jpeg|png|webp))$/)?.[1];

export function displayPublicPage(row: ReturnType<typeof getPublicPage>) {
  const slug = row.slug ?? "";
  const root = slug === "";
  const items = readFeatured(row);
  const collections = new Map(items.some(item => item.kind === "collection")
    ? publicCollections(row.user_id).map(collection => [collection.id, collection.name])
    : []);
  const featured = items.flatMap(item => {
    if (item.kind === "link") return [{ label: item.label, description: item.description, url: item.url }];
    const name = collections.get(item.collectionId);
    return name ? [{
      label: item.label || name, description: item.description,
      url: "https://f.dacho.me/collection/" + encodeURIComponent(item.collectionId),
    }] : [];
  });
  const links = readLinks(row).sort((a, b) => Number(b.pinned) - Number(a.pinned));
  const { name, bio, instagram, github, website } = row;
  return {
    seoTitle: row.seo_title, seoDescription: row.seo_description, introduction: row.introduction, featuredTitle: row.featured_title, indexable: !!row.indexable,
    name, slug, path: root ? "/" : "/" + slug, bio, instagram, github, website, root, links, featured,
    image: pageImageUrl(row.slug, row.imageVersion) ?? (avatarMime(row.image) ? "/api/profile/avatar?" + (root ? "" : "slug=" + encodeURIComponent(slug) + "&") + "v=" + row.updatedAt : null),
  };
}

const limited = (maxLength: number) => ({ type: "string", maxLength });
const linkSchema = {
  type: "object", additionalProperties: false, required: ["label", "url", "pinned"],
  properties: { label: limited(80), url: limited(2048), pinned: { type: "boolean" } },
};
const featureSchema = {
  type: "object", additionalProperties: false, required: ["kind", "label", "description"],
  properties: {
    kind: { type: "string", enum: ["link", "collection"] }, label: limited(80), description: limited(180),
    url: limited(2048), collectionId: limited(128),
  },
};
const formSchema = {
  type: "object", additionalProperties: false,
  required: ["name", "bio", "links", "featured"],
  properties: {
    seoTitle: limited(120), seoDescription: limited(300), introduction: limited(1500), featuredTitle: limited(80), indexable: { type: "boolean" },
    name: limited(80), bio: limited(500), instagram: limited(30), github: limited(30), website: limited(2048), slug: limited(30),
    image: { type: ["string", "null"], maxLength: Math.ceil(2 * 1024 * 1024 / 3) * 4 + 32 },
    links: { type: "array", maxItems: 15, items: linkSchema },
    featured: { type: "array", maxItems: 6, items: featureSchema },
  },
};

function httpsUrl(value: string | undefined) {
  try {
    const url = new URL(value?.trim() ?? "");
    if (url.protocol === "https:" && !url.username && !url.password && url.href.length <= 2048) return url.href;
  } catch {}
  throw new HttpError(400, "Use a valid HTTPS address for each link.");
}

function decodePageImage(value: string) {
  const match = /^data:(image\/(?:jpeg|png|webp));base64,/.exec(value);
  if (!match) throw new HttpError(400, "Upload a JPEG, PNG, or WebP image.");
  const encoded = value.slice(match[0].length);
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.length > 2 * 1024 * 1024) throw new HttpError(413, "Page images must be at most 2 MB.");
  const mime = imageType(bytes);
  if (mime !== match[1] || encoded !== bytes.toString("base64"))
    throw new HttpError(400, "Upload a valid JPEG, PNG, or WebP image.");
  return { bytes, mime };
}

function cleanForm(input: PageInput, knownCollections: Set<string>, existing: PageRow | undefined) {
  const name = input.name.trim();
  if (!name) throw new HttpError(400, "Enter a page name.");
  const handle = (raw: string) => {
    const text = raw.trim().replace(/^@/, "");
    if (!/^[A-Za-z0-9._-]{0,30}$/.test(text)) throw new HttpError(400, "Enter a valid social handle.");
    return text;
  };
  const links = input.links.map(({ label, url, pinned }) => {
    if (!label.trim()) throw new HttpError(400, "Enter a label for each link.");
    return { label: label.trim(), url: httpsUrl(url), pinned };
  });
  const featured: Feature[] = input.featured.map(({ kind, label, description, url, collectionId }) => {
    const display = { label: label.trim(), description: description.trim() };
    if (kind === "link") {
      if (!display.label) throw new HttpError(400, "Enter a title for each featured link.");
      return { kind, ...display, url: httpsUrl(url) };
    }
    if (!collectionId || !knownCollections.has(collectionId))
      throw new HttpError(400, "Choose one of your public collections to feature.");
    return { kind, ...display, collectionId };
  });
  const website = (input.website ?? existing?.website ?? "").trim();
  return {
    name, bio: input.bio.trim(), instagram: handle(input.instagram ?? existing?.instagram ?? ""),
    github: handle(input.github ?? existing?.github ?? ""), website: website ? httpsUrl(website) : "", links, featured,
  };
}

const upsert = db.prepare(`INSERT INTO public_pages (id,user_id,slug,name,bio,instagram,github,website,links,featured)
  VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
  slug=excluded.slug,name=excluded.name,bio=excluded.bio,instagram=excluded.instagram,
  github=excluded.github,website=excluded.website,links=excluded.links,featured=excluded.featured`);
const save = db.transaction((user: string, admin: boolean, input: PageInput, id?: string) => {
  const existing = id ? readOne.get(id, user) : undefined;
  if (id && !existing) throw new HttpError(404, "Page not found.");
  if (!existing && !admin && readOwned.all(user).length)
    throw new HttpError(409, "Edit your existing public page.");
  const slug = existing?.slug === "" ? "" : normalizeProfileSlug(input.slug ?? "");
  if (slug === null) throw new HttpError(400, "Choose an available address using letters, numbers, and hyphens.");
  const allowed = new Set(publicCollections(user).map(item => item.id));
  if (existing) for (const item of readFeatured(existing)) {
    if (item.kind === "collection") allowed.add(item.collectionId);
  }
  const { name, bio, instagram, github, website, links, featured } = cleanForm(input, allowed, existing);
  const image = typeof input.image === "string" ? decodePageImage(input.image) : input.image;
  const pageId = existing?.id ?? (admin ? randomUUID() : legacyId(user));
  try {
    upsert.run(pageId, user, slug, name, bio, instagram, github, website, JSON.stringify(links), JSON.stringify(featured));
    db.prepare("UPDATE public_pages SET seo_title=?,seo_description=?,introduction=?,featured_title=?,indexable=? WHERE id=?").run(
      input.seoTitle?.trim() ?? existing?.seo_title ?? "", input.seoDescription?.trim() ?? existing?.seo_description ?? "",
      input.introduction?.trim() ?? existing?.introduction ?? "",
      input.featuredTitle?.trim() || existing?.featured_title || "Selected projects",
      Number(input.indexable ?? !!(existing?.indexable ?? 1)), pageId,
    );
    if (pageId === legacyId(user)) {
      db.prepare(`INSERT INTO user_profiles (user_id,slug,bio,instagram,github,website) VALUES (?,?,?,?,?,?)
        ON CONFLICT(user_id) DO UPDATE SET slug=excluded.slug,bio=excluded.bio,instagram=excluded.instagram,
        github=excluded.github,website=excluded.website`).run(user, slug || null, bio, instagram, github, website);
    }
  } catch (error) {
    if ((error as { code?: string }).code === "SQLITE_CONSTRAINT_UNIQUE")
      throw new HttpError(409, "That address is already taken.");
    throw error;
  }
  if (image === null) db.prepare("DELETE FROM public_page_images WHERE page_id=?").run(pageId);
  if (image) {
    db.prepare(`INSERT INTO public_page_images (page_id,version,mime,bytes) VALUES (?,?,?,?)
      ON CONFLICT(page_id) DO UPDATE SET version=excluded.version,mime=excluded.mime,bytes=excluded.bytes`)
      .run(pageId, randomUUID(), image.mime, image.bytes);
  }
  const imageVersion = db.prepare<[string], { version: string }>("SELECT version FROM public_page_images WHERE page_id=?").get(pageId)?.version;
  return { id: pageId, pageImage: pageImageUrl(slug, imageVersion) };
});

const removePage = db.transaction((user: string, id: string) => {
  const page = readOne.get(id, user);
  if (!page) throw new HttpError(404, "Page not found.");
  if (page.slug === "") throw new HttpError(409, "The homepage cannot be deleted.");
  db.prepare("DELETE FROM public_pages WHERE id=?").run(id);
  if (id === legacyId(user)) db.prepare("UPDATE user_profiles SET slug=NULL WHERE user_id=?").run(user);
});

export async function registerPublicPageEditor(app: FastifyInstance) {
  app.addHook("onRequest", requireBrowser);
  app.get("/account/public-pages", async request => {
    const user = request.principal!.id;
    return { pages: ownedPublicPages(user), collections: publicCollections(user), canCreateMultiple: request.current!.user.role === "admin" };
  });
  app.post<{ Body: PageInput }>("/account/public-pages", {
    schema: { body: formSchema }, bodyLimit: 3 * 1024 * 1024,
  }, async (request, reply) => {
    const result = save.immediate(request.principal!.id, request.current!.user.role === "admin", request.body);
    return reply.code(201).send(result);
  });
  app.put<{ Body: PageInput; Params: { id: string } }>("/account/public-pages/:id", {
    schema: { body: formSchema }, bodyLimit: 3 * 1024 * 1024,
  }, async request =>
    save.immediate(request.principal!.id, request.current!.user.role === "admin", request.body, request.params.id));
  app.delete<{ Params: { id: string } }>("/account/public-pages/:id", async (request, reply) => {
    removePage.immediate(request.principal!.id, request.params.id);
    return reply.code(204).send();
  });
}

