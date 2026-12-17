import { ZipArchive } from "archiver";
import type { FastifyReply, FastifyRequest } from "fastify";
import path from "node:path";
import { uploadDir } from "../../shared/config.js";
import type * as Models from "../../shared/types.js";

const downloadName = (value: string) =>
  encodeURIComponent(value).replace(
    /['()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );

const uniqueNames = (files: Models.FileRecord[]) => {
  const used = new Set<string>();
  return files.map((file) => {
    const original =
      path
        .basename(file.original_name || "file")
        .replace(/[\u0000-\u001f\u007f]/g, "_")
        .slice(0, 240) || "file";
    const extension = path.extname(original);
    const base =
      original.slice(0, original.length - extension.length) || "file";
    let name = original;
    for (let copy = 2; used.has(name.toLocaleLowerCase()); copy += 1)
      name = `${base} (${copy})${extension}`;
    used.add(name.toLocaleLowerCase());
    return name;
  });
};

export const serveBundleZip = (
  request: FastifyRequest,
  response: FastifyReply,
  bundle: Models.BundleRecord,
  files: Models.FileRecord[],
) => {
  const filename =
    (bundle.name
      .replace(/[^a-z0-9._ -]+/gi, "_")
      .trim()
      .slice(0, 100) || "collection") + ".zip";
  response.headers({
    "Content-Type": "application/zip",
    "Content-Disposition":
      "attachment; filename*=UTF-8''" + downloadName(filename),
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  });
  if (request.method === "HEAD") return response.send();
  const archive = new ZipArchive({ forceZip64: true, zlib: { level: 1 } });
  response.raw.once("close", () => archive.abort());
  const names = uniqueNames(files);
  files.forEach((file, index) =>
    archive.file(path.join(uploadDir, file.stored_name), {
      name: names[index],
      date: new Date(file.created_at),
    }),
  );
  response.send(archive);
  void archive.finalize().catch((error) => archive.destroy(error));
  return response;
};
