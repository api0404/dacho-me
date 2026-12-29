import type { ModuleGrants } from "../identity/modules.js";

export const libraryScopes = [
  "files:read",
  "collections:read",
  "links:write",
] as const;
export const nutritionScopes = ["nutrition:read", "nutrition:write"] as const;
const additionalScopes = [
  "body:read",
  "body:write",
  "body:media-write",
  "training:media-write",
  "training:read",
  "training:sync",
  "activity:read",
  "sleep:write",
  "physical-activity:read",
  "physical-activity:write",
  "physical-activity:settings",
  "places:settings",
  "occupancy:settings",
  "training:settings",
  "account:settings",
  "workspace:settings",
  "integrations:read",
  "integrations:sync",
  "goals:read",
  "goals:write",
  "files:content",
  "files:write",
  "collections:write",
  "links:read",
  "sharing:write",
  "places:summary",
  "places:detail",
  "occupancy:read",
  "digital:summary",
  "digital:detail",
  "digital:settings",
  "journal:read",
  "journal:write",
  "journal:settings",
  "pages:read",
  "pages:write",
  "pages:publish",
  "widgets:studio",
  "widgets:publish",
  "deployment:read",
  "deployment:write",
] as const;
export const optionalScopes = [...nutritionScopes, ...additionalScopes];
export const scopes = [...libraryScopes, ...optionalScopes] as const;
export type Scope = (typeof scopes)[number];
export const scopeLabels: Record<Scope, string> = {
  "widgets:studio":
    "Read, validate and save widget drafts and test permitted data bindings (administrator only)",
  "widgets:publish":
    "Publish widget code and shared styles, configure data bindings or delete widgets (administrator only)",
  "physical-activity:settings":
    "Manage Places-based activity suggestions and rules",
  "places:settings":
    "Manage Places zones, categories and reconstruction preferences (includes zone coordinates)",
  "occupancy:settings": "Manage personal gym display and preferred bedtime",
  "training:settings": "Manage training synchronization schedule",
  "account:settings": "Manage account calendar time zone",
  "workspace:settings":
    "Manage account-specific workspace device profiles and dashboards",
  "integrations:read": "Read non-secret integration status",
  "integrations:sync": "Trigger supported integration synchronizations",
  "deployment:read": "Read production release and deployment status",
  "deployment:write":
    "Deploy verified main commits to production (administrator only)",
  "pages:read": "Read your public pages and private page drafts",
  "pages:write": "Create and edit private page drafts",
  "pages:publish": "Publish, unpublish and approve live edits to your pages",
  "occupancy:read":
    "Read accessible gym occupancy observations, forecasts and model accuracy",
  "journal:read": "Read private journal entries and subjective observations",
  "journal:write":
    "Write and delete private journal entries and resolve prompts",
  "journal:settings": "Manage private journal metrics and reminder rules",
  "digital:settings":
    "Manage digital activity categorization rules and category labels",
  "digital:detail":
    "Read your chronological app and hostname activity intervals, including exact timestamps",
  "places:detail":
    "Read your named place visits, journeys and their timestamps; no raw GPS coordinates",
  "digital:summary":
    "Read private aggregate digital activity, including app and domain usage durations",
  "places:summary":
    "Read private Places time and mobility summaries and zone names. Allows your AI client to receive these aggregates.",
  "files:read":
    "Search your files and read their names, metadata, and existing links",
  "collections:read": "Browse your collections and their file metadata",
  "links:write": "Create public short links to URLs you provide",
  "nutrition:read": "Read food profiles, nutrition logs, and intake targets",
  "nutrition:write":
    "Create or edit foods, update nutrition targets, and log, correct, or remove nutrition entries",
  "body:read": "Read weight, body measurements and weight targets",
  "body:media-write": "Attach Library photos and edit progress photo metadata",
  "training:media-write":
    "Attach Library recordings and analyses and edit training media metadata",
  "body:write": "Log, correct or remove body measurements",
  "training:read": "Read workouts, exercise performance and training plans",
  "training:sync": "Start Boostcamp imports and read their results",
  "activity:read":
    "Read step counts, sleep times and quality, and activity sync status",
  "sleep:write": "Confirm, correct or add your sleep times and quality",
  "physical-activity:read": "Read sport sessions and ski profiles",
  "physical-activity:write": "Record manual sport sessions",
  "goals:read":
    "Read goals, milestones and their supporting weight and training records",
  "goals:write":
    "Create, change or remove goals and milestones using supporting performance data",
  "files:content":
    "Read the contents of supported files you own, including private files",
  "files:write": "Upload private files to your account",
  "collections:write": "Create and organize your collections",
  "links:read": "List your short links and their destinations",
  "sharing:write": "Change file and collection sharing and disable short links",
};
const connectionScopeGroups: { name: string; scopes: Scope[] }[] = [
  { name: "Widget Studio", scopes: ["widgets:studio", "widgets:publish"] },
  {
    name: "Production deployment",
    scopes: ["deployment:read", "deployment:write"],
  },
  {
    name: "Public pages",
    scopes: ["pages:read", "pages:write", "pages:publish"],
  },
  { name: "Nutrition", scopes: ["nutrition:read", "nutrition:write"] },
  {
    name: "Body & measurements",
    scopes: ["body:read", "body:write", "body:media-write"],
  },
  {
    name: "Training & activity",
    scopes: [
      "training:read",
      "training:sync",
      "training:media-write",
      "activity:read",
      "sleep:write",
      "training:settings",
      "physical-activity:read",
      "physical-activity:write",
      "physical-activity:settings",
    ],
  },
  {
    name: "Account & workspace",
    scopes: ["account:settings", "workspace:settings"],
  },
  { name: "Integrations", scopes: ["integrations:read", "integrations:sync"] },
  { name: "Goals & milestones", scopes: ["goals:read", "goals:write"] },
  {
    name: "Places & mobility",
    scopes: ["places:summary", "places:detail", "places:settings"],
  },
  { name: "Gym occupancy", scopes: ["occupancy:read", "occupancy:settings"] },
  {
    name: "Journal",
    scopes: ["journal:read", "journal:write", "journal:settings"],
  },
  {
    name: "Digital activity",
    scopes: ["digital:summary", "digital:detail", "digital:settings"],
  },
  {
    name: "Files & collections",
    scopes: [
      "files:read",
      "files:content",
      "files:write",
      "collections:read",
      "collections:write",
    ],
  },
  {
    name: "Links & sharing",
    scopes: ["links:read", "links:write", "sharing:write"],
  },
];
export const connectionPermissions = (scope: string) => {
  const granted = new Set(scope.split(" ").filter(Boolean));
  return connectionScopeGroups
    .map((group) => ({
      name: group.name,
      scopes: group.scopes.filter((value) => granted.has(value)),
    }))
    .filter((group) => group.scopes.length);
};

interface ScopeContext {
  grants: ModuleGrants;
  releaseAllowed: boolean;
  widgetAdmin: boolean;
}
type ScopeRule = (context: ScopeContext) => boolean;
const always: ScopeRule = () => true;
const module =
  (...names: (keyof ModuleGrants)[]): ScopeRule =>
  ({ grants }) =>
    names.every((name) => grants[name]);
const releases: ScopeRule = ({ releaseAllowed }) => releaseAllowed;
const widgetAdministration: ScopeRule = ({ widgetAdmin }) => widgetAdmin;

// Every scope needs a rule here; a missing one is a type error.
const scopeRules: Record<Scope, ScopeRule> = {
  "files:read": module("files"),
  "files:content": module("files"),
  "files:write": module("files"),
  "collections:read": module("files"),
  "collections:write": module("files"),
  "links:read": module("files"),
  "links:write": module("files"),
  "sharing:write": module("files"),
  "nutrition:read": module("nutrition"),
  "nutrition:write": module("nutrition"),
  "body:read": module("weight"),
  "body:write": module("weight"),
  "training:read": module("boostcamp"),
  "training:sync": module("boostcamp"),
  "training:settings": module("boostcamp"),
  "activity:read": module("boostcamp"),
  "sleep:write": module("boostcamp"),
  "physical-activity:read": module("boostcamp"),
  "physical-activity:write": module("boostcamp"),
  "occupancy:read": module("boostcamp"),
  "occupancy:settings": module("boostcamp"),
  "integrations:sync": module("boostcamp"),
  "places:summary": module("places"),
  "places:detail": module("places"),
  "places:settings": module("places"),
  "digital:summary": module("digital_activity"),
  "digital:detail": module("digital_activity"),
  "digital:settings": module("digital_activity"),
  "journal:read": module("journal"),
  "journal:write": module("journal"),
  "journal:settings": module("journal"),
  "body:media-write": module("files", "weight"),
  "training:media-write": module("files", "boostcamp"),
  "physical-activity:settings": module("places", "boostcamp"),
  "goals:read": ({ grants }) => grants.weight || grants.boostcamp,
  "goals:write": ({ grants }) => grants.weight || grants.boostcamp,
  "pages:read": always,
  "pages:write": always,
  "pages:publish": always,
  "account:settings": always,
  "workspace:settings": always,
  "integrations:read": always,
  "widgets:studio": widgetAdministration,
  "widgets:publish": widgetAdministration,
  "deployment:read": releases,
  "deployment:write": releases,
};

export function scopeEnabled(
  grants: ModuleGrants,
  scope: Scope,
  releaseAllowed = false,
  widgetAdmin = false,
): boolean {
  // Stored grants can still name a scope that no longer exists.
  if (!Object.hasOwn(scopeRules, scope)) return false;
  return scopeRules[scope]({ grants, releaseAllowed, widgetAdmin });
}
