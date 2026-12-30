import type { IconName } from "./icons";
import type { ModuleGrants } from "./types";

export type SettingsId =
  | "all"
  | "account"
  | "appearance"
  | "workspace"
  | "preferences"
  | "activity-rules"
  | "nutrition"
  | "body"
  | "activity"
  | "integrations"
  | "boostcamp"
  | "apple-health"
  | "sleep"
  | "skiline"
  | "renpho"
  | "notion"
  | "api-access"
  | "data"
  | "places"
  | "digital-activity"
  | "journal"
  | "owntracks"
  | "activitywatch"
  | "mcp"
  | "assistant-guide"
  | "widgets"
  | "school";
// "admin" entries are only visible to administrators.
export type SettingsGrant = keyof ModuleGrants | "admin";
export const settingsUrl = (area: SettingsId) => "/more?settings=" + area;
export type SettingsEntry = {
  key: SettingsId;
  title: string;
  description: string;
  icon: IconName;
  grant?: SettingsGrant;
  href?: string;
};
type SettingsGroup = { label: string; rows: SettingsEntry[] };
export const settingsGroups: SettingsGroup[] = [
  {
    label: "Personal",
    rows: [
      {
        key: "account",
        title: "Account",
        description: "Profile, personal details, time zone and security",
        icon: "account",
      },
      {
        key: "appearance",
        title: "Appearance",
        description: "Theme, colors, density and surfaces",
        icon: "appearance",
      },
      {
        key: "workspace",
        title: "Workspace devices",
        description: "Separate dashboards by device",
        icon: "digitalActivity",
      },
    ],
  },
  {
    label: "Configuration",
    rows: [
      {
        key: "preferences",
        title: "Tracking preferences",
        description: "Nutrition targets, bedtime and gym display",
        icon: "nutrition",
      },
      {
        key: "places",
        title: "Places",
        description: "Zones and visit reconstruction",
        icon: "places",
        grant: "places",
      },
      {
        key: "activity-rules",
        title: "Activity rules",
        description: "Sport suggestions and digital categorization",
        icon: "activity",
      },
      {
        key: "journal",
        title: "Journal",
        description: "Metrics, defaults and reminders",
        icon: "journal",
        grant: "journal",
      },
    ],
  },
  {
    label: "System",
    rows: [
      {
        key: "integrations",
        title: "Integrations",
        description: "External services, devices and AI access",
        icon: "integrations",
      },
      {
        key: "data",
        title: "Data & privacy",
        description: "Retention, exports and account management",
        icon: "data",
      },
    ],
  },
];
export const integrationGroups: SettingsGroup[] = [
  {
    label: "Health & Activity",
    rows: [
      {
        key: "boostcamp",
        title: "Boostcamp",
        description: "Workouts and training plans",
        icon: "training",
        grant: "boostcamp",
      },
      {
        key: "apple-health",
        title: "Apple Health",
        description: "Movement data via iPhone Shortcuts",
        icon: "health",
        grant: "boostcamp",
      },
      {
        key: "sleep",
        title: "Sleep",
        description: "Sleep times from iPhone use, without a wearable",
        icon: "sleep",
        grant: "boostcamp",
      },
      {
        key: "renpho",
        title: "RENPHO",
        description: "Wi-Fi scale and body composition",
        icon: "health",
        grant: "weight",
      },
      {
        key: "skiline",
        title: "Skiline",
        description: "Ski activity and lift history",
        icon: "activity",
        grant: "boostcamp",
      },
    ],
  },
  {
    label: "iPhone",
    rows: [
      {
        key: "widgets",
        title: "iOS Widgets",
        description: "Data-bound widgets on your Home Screen",
        icon: "nutrition",
      },
    ],
  },
  {
    label: "Location & Digital Activity",
    rows: [
      {
        key: "owntracks",
        title: "OwnTracks & location devices",
        description: "Location sources and device credentials",
        icon: "places",
        grant: "places",
      },
      {
        key: "activitywatch",
        title: "ActivityWatch & Windows client",
        description: "Computer activity and device pairing",
        icon: "digitalActivity",
        grant: "digital_activity",
      },
    ],
  },
  {
    label: "AI & Automation",
    rows: [
      {
        key: "assistant-guide",
        title: "Assistant guide",
        description: "How assistants should answer and log for you",
        icon: "journal",
      },
      {
        key: "notion",
        title: "Notion",
        description: "Command inbox",
        icon: "notion",
      },
      {
        key: "mcp",
        title: "AI assistants (MCP)",
        description: "Authorized apps and permissions",
        icon: "integrations",
        href: "/oauth/connections",
      },
    ],
  },
  {
    label: "School",
    rows: [
      {
        key: "school",
        title: "School calendar",
        description: "WebUntis and Moodle as a calendar feed",
        icon: "education",
        grant: "admin",
      },
    ],
  },
  {
    label: "Files",
    rows: [
      {
        key: "api-access",
        title: "ShareX & Upload API",
        description: "Upload clients, Shortcuts and access keys",
        icon: "files",
        grant: "files",
      },
    ],
  },
];
export const settingsEntries = [
  ...settingsGroups,
  ...integrationGroups,
].flatMap((group) => group.rows);
export const settingsEntry = (key: string) =>
  settingsEntries.find((entry) => entry.key === key);
export const settingsParent = (key: string) =>
  integrationGroups.some((group) =>
    group.rows.some((entry) => entry.key === key),
  )
    ? "integrations"
    : "all";
export const settingsHref = (entry: SettingsEntry) =>
  entry.href || settingsUrl(entry.key);
export function settingsAllowed(
  entry: SettingsEntry,
  allowed: (grant: SettingsGrant) => boolean,
) {
  if (entry.key === "widgets")
    return (
      allowed("nutrition") ||
      allowed("boostcamp") ||
      allowed("weight") ||
      allowed("places") ||
      allowed("digital_activity")
    );
  if (entry.key === "preferences")
    return allowed("nutrition") || allowed("boostcamp");
  if (entry.key === "activity-rules")
    return (
      allowed("digital_activity") || (allowed("places") && allowed("boostcamp"))
    );
  return !entry.grant || allowed(entry.grant);
}
export function visibleSettingsGroups(
  groups: SettingsGroup[],
  allowed: (grant: SettingsGrant) => boolean,
) {
  return groups
    .map((group) => ({
      ...group,
      rows: group.rows.filter((entry) => settingsAllowed(entry, allowed)),
    }))
    .filter((group) => group.rows.length);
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
    if (area === "body" || area === "goals")
      return new URL("/goals", url.origin);
    if (["nutrition", "activity", "digital-activity"].includes(area)) {
      const next = new URL(url.href);
      next.searchParams.set(
        "settings",
        area === "digital-activity" ? "activity-rules" : "preferences",
      );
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
      ? "preferences"
      : url.pathname.replace(/\/$/, "") === "/nutrition" &&
          (url.hash === "#settings" ||
            url.searchParams.get("view") === "settings")
        ? "preferences"
        : url.pathname.replace(/\/$/, "") === "/weight" &&
            (url.hash === "#settings" ||
              url.searchParams.get("view") === "settings")
          ? "body"
          : undefined;
  if (!area) return url;
  if (area === "body") return new URL("/goals", url.origin);
  const next = new URL(settingsUrl(area), url.origin);
  if (url.hash === "#activity-settings")
    next.searchParams.set("settings", "apple-health");
  else if (["#boostcamp", "#training-sync", "#sync-heading"].includes(url.hash))
    next.searchParams.set("settings", "boostcamp");
  else if (url.hash && !["#settings", "#training-notion"].includes(url.hash))
    next.hash = url.hash;
  return next;
}
