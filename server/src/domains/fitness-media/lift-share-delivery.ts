import { fileOrigin } from "../../shared/origins.js";
import type { FastifyInstance } from "fastify";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { mediaTypes, projectDir, uploadDir } from "../../shared/config.js";
import { serveFile } from "../../shared/delivery.js";
import { HttpError } from "../../shared/errors.js";
import { escapeHtml } from "../../shared/html.js";
import { standaloneStyle } from "../../shared/standalone-style.js";
import {
  liftCardTitle,
  liftPerformance,
  liftStatEntries,
} from "./lift-card.js";
import { readPublicLiftShare } from "./lift-shares.js";

const cardStyle = await readFile(
  path.join(projectDir, "templates/lift-card.css"),
  "utf8",
);
const metadataDate = new Intl.DateTimeFormat("en", {
  dateStyle: "long",
  timeZone: "UTC",
});
const privateHeaders = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy":
    "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
};

function liftPage({
  token,
  file,
  details,
}: Awaited<ReturnType<typeof readPublicLiftShare>>) {
  const title = escapeHtml(liftCardTitle(details.title));
  const label = escapeHtml(details.pr ?? "Training lift");
  const description = escapeHtml(
    [details.lift, details.pr].filter(Boolean).join(" · ") ||
      "Shared training video",
  );
  const day = details.day ? metadataDate.format(new Date(details.day)) : null;
  const poster = file.poster_name ? `/thumb/pr/${token}` : null;
  const stats = liftStatEntries(details.stats);
  const performance = details.lift
    ? liftPerformance(details.lift)
        .map(
          (group) =>
            `<span class="lift-card-group" aria-hidden="true">${group
              .map(
                ({ role, text }) =>
                  `<span class="lift-card-${role}">${escapeHtml(text)}</span>`,
              )
              .join("")}</span>`,
        )
        .join('<span class="lift-card-operator" aria-hidden="true">×</span>')
    : "";
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow, noarchive">
  <title>${title} | dacho.me</title>
  <meta property="og:title" content="${title}">
  <meta property="og:description" content="${description}">
  ${poster ? `<meta property="og:image" content="${fileOrigin}${poster}">` : ""}
  <style>${standaloneStyle}${cardStyle}
    body { padding: clamp(24px, 6vw, 56px) 16px; }
    main { max-width: 720px; margin-inline: auto; }
  </style>
</head>
<body>
  <main class="lift-card">
    <header class="lift-card-header">
      <p class="lift-card-label">${label}</p>
      ${performance ? `<p class="lift-card-performance"><span class="lift-card-sr">${escapeHtml(details.lift)}</span>${performance}</p>` : ""}
      <h1 class="lift-card-title">${title}</h1>
      ${day ? `<time class="lift-card-date" datetime="${escapeHtml(details.day)}">${escapeHtml(day)}</time>` : ""}
    </header>
    <video class="lift-card-player" controls playsinline preload="metadata" aria-label="${title}" src="/raw/pr/${token}"${poster ? ` poster="${poster}"` : ""}></video>
    ${
      stats.length
        ? `<dl class="lift-card-stats">${stats
            .map(
              ({ label, value }) =>
                `<div class="lift-card-stat"><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`,
            )
            .join("")}</dl>`
        : ""
    }
    ${details.caption ? `<p class="lift-card-caption">${escapeHtml(details.caption)}</p>` : ""}
    <footer class="lift-card-brand">dacho.me</footer>
  </main>
</body>
</html>`;
}

export async function registerLiftShareDelivery(app: FastifyInstance) {
  app.get<{ Params: { token: string } }>(
    "/view/pr/:token",
    async (request, reply) => {
      reply.headers(privateHeaders);
      const share = await readPublicLiftShare(request.params.token);
      return reply.type("text/html; charset=utf-8").send(liftPage(share));
    },
  );
  for (const variant of ["media", "thumb"] as const) {
    app.get<{ Params: { token: string } }>(
      `/${variant}/pr/:token`,
      async (request, reply) => {
        reply.headers(privateHeaders);
        const { file } = await readPublicLiftShare(request.params.token);
        const poster = variant === "thumb";
        const stored = poster ? file.poster_name : file.stored_name;
        if (!stored) throw new HttpError(404, "Preview not available.");
        const mime = poster ? "image/jpeg" : file.mime;
        const record = {
          ...file,
          mime,
          visibility: "private" as const,
          original_name: `training-lift.${mediaTypes.get(mime)}`,
        };
        try {
          return await serveFile(
            request,
            reply,
            record,
            path.join(uploadDir, stored),
            mime,
          );
        } catch (error) {
          if (
            error instanceof Error &&
            "code" in error &&
            error.code === "ENOENT"
          )
            throw new HttpError(404, "This share link is unavailable.");
          throw error;
        }
      },
    );
  }
}
