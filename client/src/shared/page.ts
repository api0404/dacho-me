export type FrontendPage =
  "home" | "goals" | "more" | "profile" | "nutrition" | "weight" | "boostcamp" | "account" | "pages" | "admin" | "library" | "information" | "not-found";
const authPaths = new Set([
  "/sign-in",
  "/sign-up",
  "/forgot-password",
  "/reset-password",
  "/verify-email",
  "/account",
]);
export function pageForPath(pathname: string): FrontendPage {
  if (["/home", "/home/"].includes(pathname)) return "home";
  if (["/more", "/more/"].includes(pathname)) return "more";
  if (["/goals", "/goals/"].includes(pathname)) return "goals";
  if (pathname === "/") return "profile";
  if (["/privacy", "/privacy/", "/support", "/support/"].includes(pathname)) return "information";
  if (pathname === "/nutrition" || pathname === "/nutrition/")
    return "nutrition";
  if (pathname === "/pages" || pathname === "/pages/") return "pages";
  if (authPaths.has(pathname)) return "account";
  if (pathname === "/weight" || pathname === "/weight/") return "weight";
  if (pathname === "/training" || pathname === "/training/" || pathname === "/training/settings" || pathname === "/training/settings/") return "boostcamp";
  if (pathname === "/admin") return "admin";
  if (pathname === "/files" || pathname === "/files/") return "library";
  if (pathname === "/landmarking" || pathname.startsWith("/landmarking/")) return "not-found";
  if (/^\/[A-Za-z0-9](?:[A-Za-z0-9-]{0,28}[A-Za-z0-9])?\/?$/.test(pathname)) return "profile";
  return "not-found";
}
