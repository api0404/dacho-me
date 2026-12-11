import { readFile } from "node:fs/promises";
import path from "node:path";
import { standaloneStyle } from "../../shared/standalone-style.js";
import { escapeHtml } from "../../shared/html.js";
import { inlineTypes, projectDir } from "../../shared/config.js";
import type * as Models from "../../shared/types.js";
import { bundleFiles, publicRecord } from "./records.js";

const accessTemplate = await readFile(
  path.join(projectDir, "templates/access.html"),
  "utf8",
);
const bundleTemplate = await readFile(
  path.join(projectDir, "templates/bundle.html"),
  "utf8",
);
const viewTemplate = await readFile(
  path.join(projectDir, "templates/view.html"),
  "utf8",
);

const renderTemplate = (template: string, values: Record<string, string>) =>
  template.replace(/\{\{([A-Z_]+)\}\}/g, (_match, key) =>
    key === "STANDALONE_STYLE" ? standaloneStyle : (values[key] ?? ""),
  );
const formatBytes = (bytes: number) =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1048576
      ? `${(bytes / 1024).toFixed(1)} KB`
      : bytes < 1073741824
        ? `${(bytes / 1048576).toFixed(1)} MB`
        : `${(bytes / 1073741824).toFixed(1)} GB`;

export const accessPage = (
  title: string,
  description: string,
  incorrect = false,
) =>
  renderTemplate(accessTemplate, {
    TITLE: escapeHtml(title),
    DESCRIPTION: escapeHtml(description),
    ERROR: incorrect
      ? '<p class="error" role="alert">Incorrect password.</p>'
      : "",
  });

export const bundlePage = async (bundle: Models.BundleRecord) => {
  const files = await bundleFiles(bundle.id);
  const content = files.length
    ? `<div class="grid">${files
        .map((file) =>
          file.mime.startsWith("image/") && inlineTypes.has(file.mime)
            ? `<a class="item" href="/view/${file.stored_name}"><img loading="lazy" src="/raw/${file.stored_name}" alt="${escapeHtml(file.original_name)}"><span>${escapeHtml(file.original_name)}</span></a>`
            : file.mime.startsWith("video/") && inlineTypes.has(file.mime)
              ? `<article class="item"><video controls preload="metadata"${file.poster_name ? ` poster="/thumb/${file.poster_name}"` : ""} src="/raw/${file.stored_name}"></video><a href="/view/${file.stored_name}">${escapeHtml(file.original_name)}</a></article>`
              : `<a class="item" href="/view/${file.stored_name}"><span>${escapeHtml(file.original_name)}</span></a>`,
        )
        .join("")}</div>`
    : "<p>This collection is empty.</p>";
  return renderTemplate(bundleTemplate, {
    TITLE: escapeHtml(bundle.name),
    COUNT: `${files.length} item${files.length === 1 ? "" : "s"}`,
    DOWNLOAD_URL: `/collection/${bundle.id}/download`,
    CONTENT: content,
  });
};

export const viewPage = (record: Models.FileRecord) => {
  const links = publicRecord(record);
  const preview =
    record.mime.startsWith("image/") && inlineTypes.has(record.mime)
      ? `<img class="preview" src="${links.mediaUrl}" alt="${escapeHtml(record.original_name)}">`
      : record.mime.startsWith("video/") && inlineTypes.has(record.mime)
        ? `<video class="preview" controls playsinline preload="metadata"${record.poster_name ? ` poster="${links.posterUrl}"` : ""} src="${links.mediaUrl}"></video>`
        : '<div class="file-placeholder">No inline preview</div>';
  const expiry = record.expires_at
    ? new Date(record.expires_at).toISOString()
    : "Never";
  const metadata = [
    ["Name", record.original_name],
    ["Type", record.mime],
    ["Size", formatBytes(record.size)],
    ["Uploaded", new Date(record.created_at).toISOString()],
    ["Visibility", record.visibility],
    ["Expires", expiry],
    ["SHA-256", record.final_hash || "Unavailable"],
  ]
    .map(
      ([label, value]) =>
        `<dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd>`,
    )
    .join("");
  return renderTemplate(viewTemplate, {
    TITLE: escapeHtml(record.original_name),
    SUMMARY: `${escapeHtml(record.mime)} · ${formatBytes(record.size)}`,
    PREVIEW: preview,
    METADATA: metadata,
    RAW_URL: links.mediaUrl,
    DOWNLOAD_URL: links.downloadUrl,
  });
};
