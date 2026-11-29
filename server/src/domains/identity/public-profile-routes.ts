import { avatarFileName } from "./account-deletion.js";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance, FastifyReply } from "fastify";
import { dataDir } from "../../shared/config.js";
import { escapeHtml } from "../../shared/html.js";
import { HttpError } from "../../shared/errors.js";
import { avatarMime, displayPublicPage, getPublicPage, migratePublicPages, readPageImage } from "./public-pages.js";

const indexPath = process.env.DACHO_SPA_INDEX || "/var/www/dacho.me/index.html";

async function profileShell(slug: string | undefined, reply: FastifyReply) {
  const shell = await readFile(indexPath, "utf8");
  reply.type("text/html; charset=utf-8").header("Cache-Control", "no-store");
  let profile;
  try {
    profile = displayPublicPage(getPublicPage(slug));
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) {
      return reply.code(404).header("X-Robots-Tag", "noindex").send(shell);
    }
    throw error;
  }
  const url = "https://dacho.me" + profile.path;
  const title = escapeHtml(profile.name + " · dacho.me");
  const description = escapeHtml(profile.bio || "Profile of " + profile.name + " on dacho.me.");
  const image = escapeHtml("https://dacho.me" + (profile.image || "/favicon-sun.png"));
  const metadata = [
    '<meta name="description" content="' + description + '">',
    '<link rel="canonical" href="' + escapeHtml(url) + '">',
    '<meta property="og:type" content="profile">',
    '<meta property="og:title" content="' + title + '">',
    '<meta property="og:description" content="' + description + '">',
    '<meta property="og:url" content="' + escapeHtml(url) + '">',
    '<meta property="og:image" content="' + image + '">',
    '<meta name="twitter:card" content="summary">',
  ].join("\n");
  return reply.send(shell.replace(/<title>[^<]*<\/title>/i, () => "<title>" + title + "</title>")
    .replace(/<\/head>/i, () => metadata + "\n</head>"));
}

export async function registerPublicProfileRoutes(app: FastifyInstance) {
  migratePublicPages();
  app.get<{ Querystring: { slug?: string } }>("/profile", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    return displayPublicPage(getPublicPage(request.query.slug));
  });

  app.get<{ Querystring: { slug?: string } }>("/profile/avatar", async (request, reply) => {
    const profile = getPublicPage(request.query.slug);
    if (profile.imageVersion) {
      const image = readPageImage(profile.id);
      if (image) return reply.type(image.mime).header("Cache-Control", "no-store")
        .header("X-Content-Type-Options", "nosniff").send(image.bytes);
    }
    const mime = avatarMime(profile.image);
    if (!mime) throw new HttpError(404, "Profile image not found.");
    const file = path.join(dataDir, "avatars", avatarFileName(profile.user_id));
    let image: Buffer;
    try { image = await readFile(file); }
    catch { throw new HttpError(404, "Profile image not found."); }
    return reply.header("Content-Type", mime).header("Cache-Control", "public, max-age=60")
      .header("X-Content-Type-Options", "nosniff").send(image);
  });

  app.get("/public-profile-shell", async (_request, reply) => profileShell(undefined, reply));
  app.get<{ Params: { slug: string } }>("/public-profile-shell/:slug", async (request, reply) =>
    profileShell(request.params.slug, reply));
}

