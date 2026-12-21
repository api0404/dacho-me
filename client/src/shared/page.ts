import type { ModuleGrants } from "./types";

export type FrontendPage =
  | "home"
  | "places"
  | "goals"
  | "more"
  | "changelog"
  | "profile"
  | "nutrition"
  | "weight"
  | "boostcamp"
  | "account"
  | "pages"
  | "admin"
  | "library"
  | "information"
  | "not-found";
interface RouteDefinition {
  paths: readonly string[];
  page: FrontendPage;
  workspace?: boolean;
  section?: FrontendPage;
  module?: keyof ModuleGrants;
  admin?: boolean;
}
export const routes: readonly RouteDefinition[] = [
  { paths: ["/home"], page: "home", workspace: true },
  { paths: ["/goals"], page: "goals", workspace: true },
  { paths: ["/more"], page: "more", workspace: true },
  {
    paths: ["/changelog"],
    page: "changelog",
    workspace: true,
    section: "more",
  },
  {
    paths: ["/nutrition"],
    page: "nutrition",
    workspace: true,
    module: "nutrition",
  },
  { paths: ["/weight"], page: "weight", workspace: true, module: "weight" },
  {
    paths: ["/training", "/training/settings"],
    page: "boostcamp",
    workspace: true,
    module: "boostcamp",
  },
  {
    paths: ["/places"],
    page: "places",
    workspace: true,
    section: "more",
    module: "places",
  },
  {
    paths: ["/files"],
    page: "library",
    workspace: true,
    section: "more",
    module: "files",
  },
  { paths: ["/pages"], page: "pages", workspace: true, section: "more" },
  {
    paths: ["/admin"],
    page: "admin",
    workspace: true,
    section: "more",
    admin: true,
  },
  { paths: ["/account"], page: "account", workspace: true, section: "more" },
  {
    paths: [
      "/sign-in",
      "/sign-up",
      "/forgot-password",
      "/reset-password",
      "/verify-email",
    ],
    page: "account",
  },
  { paths: ["/privacy", "/support"], page: "information" },
];
export const normalizePath = (path: string) => path.replace(/\/$/, "") || "/";
export const routeForPath = (path: string) =>
  routes.find((route) => route.paths.includes(normalizePath(path)));
export const isWorkspace = (path: string) =>
  routeForPath(path)?.workspace === true;
export const sectionFor = (path: string) => {
  const route = routeForPath(path);
  return route?.section ?? pageForPath(path);
};
export function pageForPath(pathname: string): FrontendPage {
  const route = routeForPath(pathname);
  if (route) return route.page;
  if (pathname === "/") return "profile";
  if (pathname === "/landmarking" || pathname.startsWith("/landmarking/"))
    return "not-found";
  if (/^\/[A-Za-z0-9](?:[A-Za-z0-9-]{0,28}[A-Za-z0-9])?\/?$/.test(pathname))
    return "profile";
  return "not-found";
}
