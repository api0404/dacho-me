import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { adminEmail, dataDir } from "../../shared/config.js";
import { db } from "../../shared/database.js";
import { imageType } from "../../shared/image-type.js";
import { HttpError } from "../../shared/errors.js";
import { now } from "../../shared/security.js";
import { streamParser } from "../../shared/streams.js";
import { requireBrowser } from "./authorization.js";
import { avatarFileName, isProtectedAccount } from "./account-deletion.js";
import { modulesFor } from "./modules.js";
import { avatarMime, saveLegacyPublicPage } from "./public-pages.js";
import { normalizeProfileSlug } from "./profile-slugs.js";

const avatarDir = path.join(dataDir, "avatars");
const avatarPath = (userId: string) => path.join(avatarDir, avatarFileName(userId));
const handlePattern = /^[A-Za-z0-9._-]{0,30}$/;
const profileSchema = {
  body: {
    type: "object",
    required: ["name"],
    additionalProperties: false,
    properties: {
      name: { type: "string", minLength: 1, maxLength: 80 },
      instagram: { type: "string", maxLength: 30 },
      github: { type: "string", maxLength: 30 },
      website: { type: "string", maxLength: 200 },
      bio: { type: "string", maxLength: 500 },
      slug: { type: "string", maxLength: 30 },
    },
  },
} as const;

interface ProfileInput {
  name: string;
  instagram?: string;
  github?: string;
  website?: string;
  bio?: string;
  slug?: string;
}

function profileFor(userId: string) {
  const user = db.prepare<unknown[], {
    id: string; name: string; email: string; image: string | null; role: string | null;
    instagram: string | null; github: string | null; website: string | null; bio: string | null;
    slug: string | null;
  }>(`SELECT u.id,u.name,u.email,u.image,u.role,p.instagram,p.github,p.website,p.bio,p.slug
      FROM user u LEFT JOIN user_profiles p ON p.user_id=u.id WHERE u.id=?`).get(userId);
  if (!user) throw new HttpError(404, "Account not found.");
  return {
    id: user.id, name: user.name, email: user.email,
    image: user.image, instagram: user.instagram || "", github: user.github || "",
    website: user.website || "", bio: user.bio || "", slug: user.slug || "",
    modules: modulesFor(userId), canDelete: !isProtectedAccount(user), canChangeEmail: user.email.toLowerCase() !== adminEmail,
  };
}

export async function registerAccountRoutes(app: FastifyInstance) {
  app.addHook("onRequest", requireBrowser);
  app.get("/account/access", async request => ({
    modules: modulesFor(request.principal!.id),
  }));
  app.addContentTypeParser(/^image\/(jpeg|png|webp)$/, streamParser);

  app.get("/account/profile", async (request) => profileFor(request.principal!.id));

  app.patch<{ Body: ProfileInput }>("/account/profile", { schema: profileSchema }, async (request) => {
    const userId = request.principal!.id;
    const input = request.body;
    const name = input.name.trim();
    if (!name) throw new HttpError(400, "Enter an account name.");
    if ([input.instagram, input.github, input.website, input.bio, input.slug].every(value => value === undefined)) {
      db.prepare("UPDATE user SET name=?,updatedAt=? WHERE id=?").run(name, now(), userId);
      return profileFor(userId);
    }
    const previous = profileFor(userId);
    const instagram = (input.instagram ?? previous.instagram).trim().replace(/^@/, "");
    const github = (input.github ?? previous.github).trim().replace(/^@/, "");
    const website = (input.website ?? previous.website).trim();
    const bio = (input.bio ?? previous.bio).trim();
    const currentSlug = db.prepare<unknown[], { slug: string | null }>("SELECT slug FROM user_profiles WHERE user_id=?")
      .get(userId)?.slug || "";
    const requestedSlug = input.slug === undefined ? currentSlug : input.slug.trim();
    const slug = requestedSlug ? normalizeProfileSlug(requestedSlug) : null;
    if (requestedSlug && !slug) throw new HttpError(400, "Choose a one-word address using letters, numbers, or hyphens (up to 30 characters).");
    if (!name || !handlePattern.test(instagram) || !handlePattern.test(github))
      throw new HttpError(400, "Name or social handle is invalid.");
    if (website) {
      try {
        const url = new URL(website);
        if (url.protocol !== "https:" || url.username || url.password) throw new Error();
      } catch { throw new HttpError(400, "Website must be an HTTPS URL."); }
    }
    try {
      db.transaction(() => {
        db.prepare("UPDATE user SET name=?,updatedAt=? WHERE id=?").run(name, now(), userId);
        db.prepare(`INSERT INTO user_profiles (user_id,instagram,github,website,bio,slug) VALUES (?,?,?,?,?,?)
          ON CONFLICT(user_id) DO UPDATE SET instagram=excluded.instagram,github=excluded.github,
            website=excluded.website,bio=excluded.bio,slug=excluded.slug`)
          .run(userId, instagram, github, website, bio, slug);
        saveLegacyPublicPage(userId, slug, { name, bio, instagram, github, website });
      })();
    } catch (error) {
      if ((error as { code?: string }).code === "SQLITE_CONSTRAINT_UNIQUE")
        throw new HttpError(409, "That public address is already taken.");
      throw error;
    }
    return profileFor(userId);
  });

  app.get("/account/avatar", async (request, reply) => {
    const image = db.prepare<unknown[], { image: string | null }>("SELECT image FROM user WHERE id=?")
      .get(request.principal!.id)?.image;
    const mime = avatarMime(image ?? null);
    if (!mime)
      throw new HttpError(404, "Profile image not found.");
    let bytes: Buffer;
    try { bytes = await readFile(avatarPath(request.principal!.id)); }
    catch { throw new HttpError(404, "Profile image not found."); }
    return reply.header("Content-Type", mime).header("Cache-Control", "private, no-store")
      .header("X-Content-Type-Options", "nosniff").send(bytes);
  });

  app.put("/account/avatar", async (request) => {
    const stream = request.body as AsyncIterable<Buffer>;
    if (!stream || typeof stream[Symbol.asyncIterator] !== "function")
      throw new HttpError(400, "Upload a JPEG, PNG, or WebP image.");
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of stream) {
      size += chunk.length;
      if (size > 2 * 1024 * 1024) throw new HttpError(413, "Profile image must be at most 2 MB.");
      chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks);
    const mime = imageType(bytes);
    if (!mime || mime !== request.headers["content-type"])
      throw new HttpError(400, "Upload a valid JPEG, PNG, or WebP image.");
    await mkdir(avatarDir, { recursive: true });
    const temporary = path.join(avatarDir, `${randomUUID()}.part`);
    try {
      await writeFile(temporary, bytes, { mode: 0o600 });
      await rename(temporary, avatarPath(request.principal!.id));
    } finally {
      await unlink(temporary).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      });
    }
    db.prepare("UPDATE user SET image=?,updatedAt=? WHERE id=?")
      .run(`/api/account/avatar?type=${mime}`, now(), request.principal!.id);
    return { image: `/api/account/avatar?type=${mime}` };
  });

  app.delete("/account/avatar", async (request) => {
    db.prepare("UPDATE user SET image=NULL,updatedAt=? WHERE id=?").run(now(), request.principal!.id);
    await unlink(avatarPath(request.principal!.id)).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
    return { image: null };
  });
}
