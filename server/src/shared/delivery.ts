import type { FastifyReply, FastifyRequest } from "fastify";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { inlineTypes } from "./config.js";
import type { FileRecord } from "./types.js";

export async function serveFile(
  request: FastifyRequest,
  reply: FastifyReply,
  record: FileRecord,
  filename: string,
  mime: string,
  forceDownload = false,
) {
  const info = await stat(filename);
  const attachment = forceDownload || !inlineTypes.has(record.mime);
  const safeName = encodeURIComponent(record.original_name).replace(
    /['()*]/g,
    (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase(),
  );
  reply.headers({
    "Content-Type": attachment ? "application/octet-stream" : mime,
    "Content-Disposition": `${attachment ? "attachment" : "inline"}; filename*=UTF-8''${safeName}`,
    "Accept-Ranges": "bytes",
    "Cache-Control":
      record.visibility === "public" && !record.expires_at
        ? "public, max-age=31536000, immutable"
        : "private, no-store",
    "X-Content-Type-Options": "nosniff",
  });
  const range = request.headers.range?.match(/^bytes=(\d*)-(\d*)$/);
  let start = 0,
    end = info.size - 1;
  if (range) {
    start = range[1]
      ? Number(range[1])
      : Math.max(0, info.size - Number(range[2]));
    end =
      range[1] && range[2]
        ? Math.min(Number(range[2]), info.size - 1)
        : info.size - 1;
    if (
      start > end ||
      start >= info.size ||
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end)
    )
      return reply
        .code(416)
        .header("Content-Range", `bytes */${info.size}`)
        .send();
    reply
      .code(206)
      .header("Content-Range", `bytes ${start}-${end}/${info.size}`);
  }
  reply.header("Content-Length", Math.max(0, end - start + 1));
  if (request.method === "HEAD") return reply.send();
  return reply.send(
    createReadStream(filename, range ? { start, end } : undefined),
  );
}
