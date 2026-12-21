import {
  appHostname,
  appOrigin,
  localOrigin,
  publicHostname,
  publicOrigin,
} from "../../shared/origins.js";
import { blockAssetIds } from "./public-page-blocks.js";
import { avatarFileName } from "./account-deletion.js";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance, FastifyReply } from "fastify";
import { dataDir } from "../../shared/config.js";
import { escapeHtml } from "../../shared/html.js";
import { HttpError } from "../../shared/errors.js";
import {
  avatarMime,
  displayPublicPage,
  getPublicPage,
  readPublishedPageImage,
  readVisiblePageAsset,
  indexablePublicPaths,
} from "./public-pages.js";

import {
  documentShell,
  informationPages,
  profileHtml,
  profileStructuredData,
  publicMetadata,
} from "./public-html.js";

const indexPath = process.env.DACHO_SPA_INDEX || "/var/www/dacho.me/index.html";

async function profileShell(
  slug: string | undefined,
  reply: FastifyReply,
  publicHost: boolean,
) {
  const shell = await readFile(indexPath, "utf8");
  reply.type("text/html; charset=utf-8").header("Cache-Control", "no-store");
  let profile;
  try {
    profile = await displayPublicPage(await getPublicPage(slug));
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) {
      return reply
        .code(404)
        .header("X-Robots-Tag", "noindex")
        .send(
          documentShell(
            shell,
            "Page not found · dacho.me",
            '<meta name="robots" content="noindex">',
            '<main class="page-grid site-frame"><h1>nothing here.</h1><p>This address has not been claimed.</p><a href="/">back home</a></main>',
          ),
        );
    }
    throw error;
  }
  const title = profile.seoTitle || profile.name + " · dacho.me";
  const description =
    profile.seoDescription ||
    profile.introduction ||
    profile.bio ||
    "Profile of " + profile.name + " on dacho.me.";
  const indexable = profile.indexable && publicHost;
  reply.header("X-Robots-Tag", indexable ? "index, follow" : "noindex, follow");
  return reply.send(
    documentShell(
      shell,
      title,
      publicMetadata(
        title,
        description,
        profile.path,
        indexable,
        profile.image || "/sun.png",
        profile.pageType === "profile"
          ? "profile"
          : profile.pageType === "article"
            ? "article"
            : "website",
      ) + profileStructuredData(profile),
      profileHtml(profile),
      profile,
    ),
  );
}

export async function registerPublicProfileRoutes(app: FastifyInstance) {
  app.get("/sitemap.xml", async (_request, reply) =>
    reply
      .type("application/xml; charset=utf-8")
      .header("Cache-Control", "no-store")
      .send(
        '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
          [...(await indexablePublicPaths()), "/privacy", "/support"]
            .map(
              (path) =>
                "<url><loc>" + escapeHtml(publicOrigin + path) + "</loc></url>",
            )
            .join("") +
          "</urlset>",
      ),
  );
  app.get<{ Params: { page: string } }>(
    "/public-page-shell/:page",
    async (request, reply) => {
      const page = Object.hasOwn(informationPages, request.params.page)
        ? informationPages[request.params.page]
        : undefined;
      const shell = await readFile(indexPath, "utf8");
      if (!page)
        return reply
          .code(404)
          .header("X-Robots-Tag", "noindex")
          .type("text/html")
          .send(
            documentShell(
              shell,
              "Page not found · dacho.me",
              '<meta name="robots" content="noindex">',
              '<main class="page-grid site-frame"><h1>Page not found</h1></main>',
            ),
          );
      const indexable =
        ["privacy", "support"].includes(request.params.page) &&
        !localOrigin &&
        request.hostname === publicHostname;
      const title = page.title + " · dacho.me";
      return reply
        .type("text/html; charset=utf-8")
        .header("Cache-Control", "no-store")
        .header("X-Robots-Tag", indexable ? "index, follow" : "noindex, follow")
        .send(
          documentShell(
            shell,
            title,
            publicMetadata(
              title,
              page.description,
              "/" + request.params.page,
              indexable,
              "/sun.png",
              "website",
              request.hostname === appHostname ? appOrigin : publicOrigin,
            ),
            `<main class="account-page page-grid site-frame"><h1>${escapeHtml(page.title)}</h1><div class="page-body dashboard-stack site-information">${page.html}</div></main>`,
            undefined,
            request.hostname === appHostname,
          ),
        );
    },
  );

  app.get<{ Querystring: { slug?: string } }>(
    "/profile",
    async (request, reply) => {
      reply.header("Cache-Control", "no-store");
      return displayPublicPage(await getPublicPage(request.query.slug));
    },
  );

  app.get<{ Querystring: { slug?: string; id?: string } }>(
    "/profile/asset",
    async (request, reply) => {
      const slug = request.query.slug || undefined;
      const page = await getPublicPage(slug);
      const id = request.query.id;
      if (
        typeof id !== "string" ||
        !blockAssetIds(page.blocks, true).includes(id)
      )
        throw new HttpError(404, "Image not found.");
      const asset = await readVisiblePageAsset(page.id, page.slug!, id);
      if (!asset) throw new HttpError(404, "Image not found.");
      return reply
        .type(asset.mime)
        .header("Cache-Control", "no-store")
        .header("X-Content-Type-Options", "nosniff")
        .send(asset.bytes);
    },
  );
  app.get<{ Querystring: { slug?: string } }>(
    "/profile/avatar",
    async (request, reply) => {
      const profile = await getPublicPage(request.query.slug);
      if (profile.imageVersion) {
        const image = await readPublishedPageImage(
          profile.id,
          profile.imageVersion,
        );
        if (image)
          return reply
            .type(image.mime)
            .header("Cache-Control", "no-store")
            .header("X-Content-Type-Options", "nosniff")
            .send(image.bytes);
      }
      const mime = avatarMime(profile.image);
      if (!mime) throw new HttpError(404, "Profile image not found.");
      const file = path.join(
        dataDir,
        "avatars",
        avatarFileName(profile.user_id),
      );
      let image: Buffer;
      try {
        image = await readFile(file);
      } catch {
        throw new HttpError(404, "Profile image not found.");
      }
      return reply
        .header("Content-Type", mime)
        .header("Cache-Control", "public, max-age=60")
        .header("X-Content-Type-Options", "nosniff")
        .send(image);
    },
  );

  app.get("/public-profile-shell", async (request, reply) =>
    profileShell(
      undefined,
      reply,
      !localOrigin && request.hostname === publicHostname,
    ),
  );
  app.get<{ Params: { slug: string } }>(
    "/public-profile-shell/:slug",
    async (request, reply) =>
      profileShell(
        request.params.slug,
        reply,
        !localOrigin && request.hostname === publicHostname,
      ),
  );
}
