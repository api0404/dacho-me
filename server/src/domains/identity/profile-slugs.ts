// One-segment public profiles must never shadow application, API, or asset routes.
export const reserved = new Set([
  "home",
  "goals",
  "more",
  "places",
  "changelog",
  "collection",
  "raw",
  "account",
  "admin",
  "api",
  "assets",
  "auth",
  "boostcamp",
  "bundle",
  "download",
  "favicon",
  "files",
  "forgot-password",
  "health",
  "landmarking",
  "links",
  "media",
  "mcp",
  "oauth",
  "nutrition",
  "weight",
  "pages",
  "page-session",
  "profile",
  "public-profile-shell",
  "public-page-shell",
  "qr",
  "privacy",
  "reset-password",
  "sign-in",
  "sign-up",
  "support",
  "thumb",
  "training",
  "upload",
  "uploads",
  "verify-email",
  "view",
  "www",
]);

export function normalizeProfileSlug(value: string): string | null {
  const slug = value.trim().toLowerCase();
  if (!slug) return null;
  if (
    !/^[a-z0-9](?:[a-z0-9-]{0,28}[a-z0-9])?$/.test(slug) ||
    reserved.has(slug)
  )
    return null;
  return slug;
}
