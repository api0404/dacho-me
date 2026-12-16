import type { IconName } from "./icons";
import type { ModuleGrants } from "./types";

export type SettingsId = "all" | "account" | "appearance" | "workspace" | "nutrition" | "body" | "activity" | "integrations" | "boostcamp" | "apple-health" | "skiline" | "notion" | "api-access" | "data" | "places" | "digital-activity" | "journal" | "owntracks" | "activitywatch" | "mcp";
export const settingsUrl = (area: SettingsId) => "/more?settings=" + area;
export type SettingsEntry = { key: SettingsId; title: string; description: string; icon: IconName; grant?: keyof ModuleGrants; href?: string };
type SettingsGroup = { label: string; rows: SettingsEntry[] };
export const settingsGroups: SettingsGroup[] = [
  { label: "Account", rows: [
    { key: "account", title: "Account", description: "Profile, time zone and security", icon: "account" },
    { key: "appearance", title: "Appearance", description: "Theme, colors, density and surfaces", icon: "appearance" },
    { key: "workspace", title: "Workspace devices", description: "Separate dashboards by device", icon: "digitalActivity" },
  ] },
  { label: "Tracking", rows: [
    { key: "nutrition", title: "Nutrition", description: "Daily calorie and macro targets", icon: "nutrition", grant: "nutrition" },
    { key: "body", title: "Body", description: "Weight and measurement preferences", icon: "weight", grant: "weight" },
    { key: "activity", title: "Activity", description: "Training and gym preferences", icon: "activity", grant: "boostcamp" },
    { key: "places", title: "Places", description: "Monitoring, visit reconstruction and privacy", icon: "places", grant: "places", href: "/places#settings" },
    { key: "digital-activity", title: "Digital Activity", description: "Category rules, tracking and privacy", icon: "digitalActivity", grant: "digital_activity", href: "/more?view=digital-activity#settings" },
    { key: "journal", title: "Journal", description: "Metrics and reminders", icon: "journal", grant: "journal", href: "/more?view=journal#settings" },
  ] },
  { label: "Connections", rows: [
    { key: "integrations", title: "Integrations", description: "External services, devices and AI access", icon: "integrations" },
  ] },
  { label: "Data", rows: [
    { key: "data", title: "Data & privacy", description: "Exports and account management", icon: "data" },
  ] },
];
export const integrationGroups: SettingsGroup[] = [
  { label: "Health & Activity", rows: [
    { key: "boostcamp", title: "Boostcamp", description: "Workouts and training plans", icon: "training", grant: "boostcamp" },
    { key: "apple-health", title: "Apple Health", description: "Movement data via iPhone Shortcuts", icon: "health", grant: "boostcamp" },
    { key: "skiline", title: "Skiline", description: "Ski activity and lift history", icon: "activity", grant: "boostcamp" },
  ] },
  { label: "Location & Digital Activity", rows: [
    { key: "owntracks", title: "OwnTracks & location devices", description: "Location sources and device credentials", icon: "places", grant: "places", href: "/places#settings" },
    { key: "activitywatch", title: "ActivityWatch & Windows client", description: "Computer activity and device pairing", icon: "digitalActivity", grant: "digital_activity", href: "/more?view=digital-activity#settings" },
  ] },
  { label: "AI & Automation", rows: [
    { key: "notion", title: "Notion", description: "Command inbox and assistant guide", icon: "notion" },
    { key: "mcp", title: "AI assistants (MCP)", description: "Authorized apps and permissions", icon: "integrations", href: "/oauth/connections" },
  ] },
  { label: "Files", rows: [
    { key: "api-access", title: "ShareX & Upload API", description: "Upload clients, Shortcuts and access keys", icon: "files", grant: "files" },
  ] },
];
export const settingsEntries = [...settingsGroups, ...integrationGroups].flatMap(group => group.rows);
export const settingsEntry = (key: string) => settingsEntries.find(entry => entry.key === key);
export const settingsParent = (key: string) => integrationGroups.some(group => group.rows.some(entry => entry.key === key)) ? "integrations" : "all";
export const settingsHref = (entry: SettingsEntry) => entry.href || settingsUrl(entry.key);
export function visibleSettingsGroups(groups: SettingsGroup[], allowed: (grant: keyof ModuleGrants) => boolean) {
  return groups.map(group => ({ ...group, rows: group.rows.filter(entry => !entry.grant || allowed(entry.grant)) })).filter(group => group.rows.length);
}
// Keep old bookmarks and saved routes, including deep links into sync settings.
export function canonicalSettings(url: URL) {
  if (
    url.pathname.replace(/\/$/, "") === "/goals" &&
    url.searchParams.has("configure")
  )
    return new URL("/goals", url.origin);
  if (url.pathname.replace(/\/$/, "") === "/files" && url.hash === "#api-keys")
    return new URL(settingsUrl("api-access"), url.origin);
  if (url.pathname.replace(/\/$/, "") === "/account") {
    const panel =
      (
        {
          "#profile": "account",
          "#general": "account",
          "#security": "account",
          "#account-security": "account",
          "#data": "data",
          "#delete-account": "data",
          "#boostcamp": "boostcamp",
          "#training-sync": "boostcamp",
          "#integrations": "integrations",
          "#connections": "integrations",
        } as Record<string, string>
      )[url.hash] || "account";
    return new URL("/more?settings=" + panel, url.origin);
  }
  if (url.pathname.replace(/\/$/, "") === "/more") {
    const area = url.searchParams.get("settings") || "";
    if (["profile", "general", "security"].includes(area)) {
      const next = new URL(url.href);
      next.searchParams.set("settings", "account");
      return next;
    }
    const entry = settingsEntry(area);
    if (entry?.href) return new URL(entry.href, url.origin);
  }
  const area =
    url.pathname.startsWith("/training") &&
    (url.pathname.replace(/\/$/, "") === "/training/settings" ||
      url.hash === "#settings" ||
      url.searchParams.get("view") === "settings" ||
      [
        "#sync-heading",
        "#training-notion",
        "#boostcamp",
        "#training-sync",
        "#activity-settings",
      ].includes(url.hash))
      ? "activity"
      : url.pathname.replace(/\/$/, "") === "/nutrition" &&
          (url.hash === "#settings" ||
            url.searchParams.get("view") === "settings")
        ? "nutrition"
        : url.pathname.replace(/\/$/, "") === "/weight" &&
            (url.hash === "#settings" ||
              url.searchParams.get("view") === "settings")
          ? "body"
          : undefined;
  if (!area) return url;
  const next = new URL(settingsUrl(area), url.origin);
  if (url.hash === "#activity-settings")
    next.searchParams.set("settings", "apple-health");
  else if (["#boostcamp", "#training-sync", "#sync-heading"].includes(url.hash))
    next.searchParams.set("settings", "boostcamp");
  else if (url.hash && !["#settings", "#training-notion"].includes(url.hash))
    next.hash = url.hash;
  return next;
}
