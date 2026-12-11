import type { FileRecord } from "../../shared/types";
export interface LibraryChoice {
  id: string;
  name: string;
  mime: string;
  shared: number;
  thumbnailUrl: string | null;
}

export const inlineImageTypes = new Set([
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  "image/avif",
]);
export const inlineVideoTypes = new Set([
  "video/mp4",
  "video/webm",
  "video/quicktime",
]);
export const convertibleVideoTypes = new Set([
  "video/webm",
  "video/quicktime",
  "video/x-matroska",
  "video/x-msvideo",
]);
export const heicTypes = new Set([
  "image/heic",
  "image/heif",
  "image/heic-sequence",
  "image/heif-sequence",
]);
export const isHeicFile = (file: File) =>
  heicTypes.has(file.type) || /\.(?:heic|heif)$/i.test(file.name || "");
export const isVideoFile = (file: File) =>
  file.type.startsWith("video/") ||
  /\.(mp4|mov|webm|mkv|avi)$/i.test(file.name);
export const canConvertVideo = (file: File) =>
  convertibleVideoTypes.has(file.type) ||
  /\.(mov|webm|mkv|avi)$/i.test(file.name);
export const fileKind = (file: {
  name: string;
  mime?: string;
  type?: string;
}) => {
  const dot = file.name.lastIndexOf(".");
  const extension = dot > 0 ? file.name.slice(dot + 1) : "";
  return (
    extension ||
    (file.mime || file.type || "").split("/").pop() ||
    "file"
  ).slice(0, 12);
};
export const formatBytes = (bytes: number) =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1048576
      ? `${(bytes / 1024).toFixed(1)} KB`
      : bytes < 1073741824
        ? `${(bytes / 1048576).toFixed(1)} MB`
        : `${(bytes / 1073741824).toFixed(1)} GB`;
export const escapeHtml = (value: unknown) =>
  String(value).replace(
    /[&<>"']/g,
    (character) =>
      (
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        }) as Record<string, string>
      )[character],
  );
export const markupFor = (
  files: FileRecord[],
  format: "markdown" | "html" | "bbcode",
) =>
  files
    .map((file) => {
      const image = file.mime.startsWith("image/") && file.previewable;
      if (format === "markdown")
        return image
          ? `![${file.name}](${file.url})`
          : `[${file.name}](${file.url})`;
      if (format === "html")
        return image
          ? `<img src="${escapeHtml(file.url)}" alt="${escapeHtml(file.name)}">`
          : `<a href="${escapeHtml(file.url)}">${escapeHtml(file.name)}</a>`;
      return image
        ? `[img]${file.url}[/img]`
        : `[url=${file.url}]${file.name}[/url]`;
    })
    .join("\n");
