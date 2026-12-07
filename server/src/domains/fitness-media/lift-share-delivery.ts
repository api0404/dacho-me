import type { FastifyInstance } from "fastify";
import path from "node:path";
import { mediaTypes, uploadDir } from "../../shared/config.js";
import { serveFile } from "../../shared/delivery.js";
import { HttpError } from "../../shared/errors.js";
import { escapeHtml } from "../../shared/html.js";
import { standaloneStyle } from "../../shared/standalone-style.js";
import { readPublicLiftShare } from "./lift-shares.js";

const metadataDate = new Intl.DateTimeFormat("en", { dateStyle: "long", timeZone: "UTC" });
const privateHeaders = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
};

function liftPage({ token, file, details }: ReturnType<typeof readPublicLiftShare>) {
  const title = escapeHtml(details.title);
  const label = escapeHtml(details.pr ?? "Training lift");
  const description = escapeHtml([details.lift, details.pr].filter(Boolean).join(" · ") || "Shared training video");
  const day = details.day ? metadataDate.format(new Date(details.day)) : null;
  const poster = file.poster_name ? `/thumb/pr/${token}` : null;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow, noarchive">
  <title>${title} | dacho.me</title>
  <meta property="og:title" content="${title}">
  <meta property="og:description" content="${description}">
  ${poster ? `<meta property="og:image" content="https://f.dacho.me${poster}">` : ""}
  <style>${standaloneStyle}
    body { padding: clamp(20px, 5vw, 56px) 16px; }
    main { max-width: 720px; margin: 0 auto; }
    header { margin-bottom: 20px; }
    h1 { margin: 4px 0 0; font-size: clamp(1.7rem, 5vw, 2.8rem); line-height: 1.15; overflow-wrap: anywhere; }
    p { margin: 0; overflow-wrap: anywhere; }
    .label { color: var(--muted); font-size: .9rem; }
    .lift { margin-top: 8px; font-size: clamp(1.15rem, 3vw, 1.45rem); }
    .date { margin-top: 4px; color: var(--muted); }
    video { display: block; width: 100%; max-height: 68svh; border: 1px solid var(--line); border-radius: 12px; background: #000; }
    .caption { margin-top: 16px; white-space: pre-wrap; }
    footer { margin-top: 22px; color: var(--muted); font-size: .85rem; }
  </style>
</head>
<body>
  <main>
    <header>
      <p class="label">${label}</p>
      <h1>${title}</h1>
      ${details.lift ? `<p class="lift">${escapeHtml(details.lift)}</p>` : ""}
      ${day ? `<p class="date"><time datetime="${escapeHtml(details.day)}">${escapeHtml(day)}</time></p>` : ""}
    </header>
    <video controls playsinline preload="metadata" aria-label="${title}" src="/raw/pr/${token}"${poster ? ` poster="${poster}"` : ""}></video>
    ${details.caption ? `<p class="caption">${escapeHtml(details.caption)}</p>` : ""}
    <footer>dacho.me</footer>
  </main>
</body>
</html>`;
}

export async function registerLiftShareDelivery(app: FastifyInstance) {
  app.get<{ Params: { token: string } }>("/view/pr/:token", (request, reply) => {
    reply.headers(privateHeaders);
    const share = readPublicLiftShare(request.params.token);
    return reply.type("text/html; charset=utf-8").send(liftPage(share));
  });
  for (const variant of ["media", "thumb"] as const) {
    app.get<{ Params: { token: string } }>(`/${variant}/pr/:token`, async (request, reply) => {
      reply.headers(privateHeaders);
      const { file } = readPublicLiftShare(request.params.token);
      const poster = variant === "thumb";
      const stored = poster ? file.poster_name : file.stored_name;
      if (!stored) throw new HttpError(404, "Preview not available.");
      const mime = poster ? "image/jpeg" : file.mime;
      const record = {
        ...file, mime, visibility: "private" as const,
        original_name: `training-lift.${mediaTypes.get(mime)}`,
      };
      try {
        return await serveFile(request, reply, record, path.join(uploadDir, stored), mime);
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "ENOENT")
          throw new HttpError(404, "This share link is unavailable.");
        throw error;
      }
    });
  }
}
