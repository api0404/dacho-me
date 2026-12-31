import { normalizePath, pageForPath } from "./page.ts";
import { settingsEntry } from "./settings.ts";

export const workspaceLabels = {
  home: "Home",
  goals: "Goals",
  more: "More",
  changelog: "Changelog",
  places: "Places",
  pages: "Pages",
  admin: "Admin",
  library: "Files",
  nutrition: "Nutrition",
  weight: "Body",
  boostcamp: "Activity",
  account: "Account",
} as const;
const authLabels: Record<string, string> = {
  "/sign-in": "Sign in",
  "/sign-up": "Create account",
  "/forgot-password": "Reset password",
  "/reset-password": "Reset password",
  "/verify-email": "Verify email",
};
const moreLabels: Record<string, string> = {
  timeline: "Timeline",
  analytics: "Analytics",
  journal: "Journal",
  "digital-activity": "Digital Activity",
};
export const brandedTitle = (label: string) => label + " · dacho.me";

/** Browser titles describe the active route, not the lifecycle of retained components. */
export function pageTitle(url: URL): string | undefined {
  const path = normalizePath(url.pathname);
  const page = pageForPath(path);
  const view = url.searchParams.get("view") || url.hash.slice(1);
  let label: string;
  if (page === "profile") return undefined; // Public page metadata owns its SEO title.
  if (page === "not-found") label = "Page not found";
  else if (page === "information")
    label = path === "/privacy" ? "Privacy" : "Support";
  else if (page === "account" && path !== "/account")
    label = authLabels[path] ?? "Sign in";
  else if (page === "more") {
    const area = url.searchParams.get("settings");
    label = area
      ? (settingsEntry(area)?.title ?? "Settings")
      : (moreLabels[view] ?? "More");
  } else if (page === "weight") {
    label =
      view === "body" ? "Measurements" : view === "photos" ? "Photos" : "Body";
  } else if (page === "boostcamp") {
    const activityLabels: Record<string, string> = {
      movement: "Movement",
      sleep: "Sleep",
      activity: "Movement",
      exercises: "Exercises",
      workouts: "Workouts",
      program: "Workouts",
      occupancy: "Gym occupancy",
      media: "Media",
      "all-sessions": "Sessions",
      sessions: "Sessions",
      sports: "Sessions",
    };
    label = url.searchParams.has("session")
      ? "Workout details"
      : url.searchParams.has("sportSession")
        ? "Activity details"
        : url.searchParams.has("exercise")
          ? "Exercise"
          : (activityLabels[view] ?? "Activity");
  } else label = workspaceLabels[page];
  return brandedTitle(label);
}
