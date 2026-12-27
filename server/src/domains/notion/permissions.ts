import { scopeEnabled, type Scope } from "../integrations/oauth.js";
import type { ModuleGrants } from "../identity/modules.js";
import { postgresConnection } from "../../shared/postgres.js";

// The Notion transport deliberately excludes Library, sharing and media tools.
export const permissionGroups = [
  {
    name: "Account & workspace",
    permissions: [
      { scope: "account:settings", label: "Manage account calendar" },
      { scope: "workspace:settings", label: "Manage device dashboards" },
    ],
  },
  {
    name: "Integrations",
    permissions: [
      { scope: "integrations:read", label: "Read connection status" },
      { scope: "integrations:sync", label: "Start provider synchronization" },
    ],
  },
  {
    name: "Nutrition",
    permissions: [
      { scope: "nutrition:read", label: "Read" },
      { scope: "nutrition:write", label: "Write" },
    ],
  },
  {
    name: "Body",
    permissions: [
      { scope: "body:read", label: "Read" },
      { scope: "body:write", label: "Write" },
    ],
  },
  {
    name: "Training & movement",
    permissions: [
      { scope: "training:read", label: "Read workouts" },
      { scope: "training:sync", label: "Start imports" },
      { scope: "training:settings", label: "Manage synchronization schedule" },
      { scope: "activity:read", label: "Read movement and sleep" },
      { scope: "sleep:write", label: "Confirm sleep times" },
    ],
  },
  {
    name: "Physical activity",
    permissions: [
      {
        scope: "physical-activity:read",
        label: "Read sport sessions and ski profiles",
      },
      {
        scope: "physical-activity:write",
        label: "Record manual sport sessions",
      },
      {
        scope: "physical-activity:settings",
        label: "Manage Places activity rules and suggestions",
      },
    ],
  },
  {
    name: "Goals",
    permissions: [
      { scope: "goals:read", label: "Read" },
      { scope: "goals:write", label: "Write" },
    ],
  },
  {
    name: "Gym occupancy",
    permissions: [
      { scope: "occupancy:read", label: "Read forecasts" },
      {
        scope: "occupancy:settings",
        label: "Manage personal display and bedtime",
      },
    ],
  },
  {
    name: "Places",
    permissions: [
      { scope: "places:summary", label: "Read location summaries" },
      {
        scope: "places:detail",
        label: "Read named visits, journeys and timestamps",
      },
      {
        scope: "places:settings",
        label:
          "Manage zones (including coordinates), categories and preferences",
      },
    ],
  },
  {
    name: "Digital activity",
    permissions: [
      { scope: "digital:summary", label: "Read app and domain summaries" },
      {
        scope: "digital:detail",
        label: "Read chronological app and hostname activity",
      },
      { scope: "digital:settings", label: "Manage category rules" },
    ],
  },
  {
    name: "Journal",
    permissions: [
      { scope: "journal:read", label: "Read private entries" },
      { scope: "journal:write", label: "Write entries" },
      { scope: "journal:settings", label: "Manage settings" },
    ],
  },
  {
    name: "Widget Studio",
    permissions: [
      {
        scope: "widgets:studio",
        label:
          "List and create widgets, validate drafts and test permitted bindings",
      },
      {
        scope: "widgets:publish",
        label: "Publish code and shared styles, configure or delete widgets",
      },
    ],
  },
  {
    name: "Production deployment",
    permissions: [
      { scope: "deployment:read", label: "Read release status" },
      { scope: "deployment:write", label: "Deploy checked main to production" },
    ],
  },
  {
    name: "Public Pages",
    permissions: [
      { scope: "pages:read", label: "Read pages and drafts" },
      { scope: "pages:write", label: "Create and edit drafts" },
      {
        scope: "pages:publish",
        label: "Publish, unpublish and edit live pages",
      },
    ],
  },
] as const satisfies readonly {
  name: string;
  permissions: readonly { scope: Scope; label: string }[];
}[];

export const notionScopes: Scope[] = permissionGroups.flatMap<Scope>((group) =>
  group.permissions.map((permission) => permission.scope),
);
const detail = (scope: Scope) =>
  scope === "places:detail" || scope === "digital:detail";
const newConfigurationScope = (scope: Scope) =>
  (scope.endsWith(":settings") &&
    scope !== "journal:settings" &&
    scope !== "digital:settings") ||
  scope.startsWith("integrations:");
const restricted = (scope: Scope) =>
  newConfigurationScope(scope) ||
  scope === "sleep:write" ||
  scope.startsWith("physical-activity:") ||
  scope.startsWith("deployment:") ||
  scope.startsWith("widgets:") ||
  detail(scope) ||
  scope === "digital:settings" ||
  scope === "places:summary" ||
  scope === "digital:summary" ||
  scope.startsWith("journal:") ||
  scope.startsWith("pages:");
export const defaultNotionScopes = notionScopes.filter(
  (scope) => !restricted(scope),
);

export type PermissionConnection = {
  command_source_id: string | null;
  command_permission_source_id: string | null;
  command_scopes: string[] | null;
  command_permission_revision: string | null;
};
export async function permissionConnection(user: string, lock = false) {
  return (
    await postgresConnection().query<PermissionConnection>(
      "SELECT command_source_id,command_permission_source_id,command_scopes,command_permission_revision FROM core.notion_connections WHERE user_id=$1" +
        (lock ? " FOR SHARE" : ""),
      [user],
    )
  ).rows[0];
}

export function connectionPermissions(
  connection: PermissionConnection | undefined,
  grants: ModuleGrants,
  releaseAllowed = false,
  widgetAdmin = false,
) {
  const source = connection?.command_source_id ?? null;
  const matches = (value: string | undefined) =>
    !!source &&
    !!value &&
    value.replace(/-/g, "").toLowerCase() ===
      source.replace(/-/g, "").toLowerCase();
  // Only pre-migration connections can have null scopes. Preserve their existing
  // grants until the owner saves settings; new inboxes always receive a stored policy.
  const legacy = !!source && connection?.command_scopes === null;
  const sensitive =
    legacy && matches(process.env.DACHO_NOTION_SENSITIVE_READ_SOURCE_ID);
  const journal = legacy && matches(process.env.DACHO_NOTION_JOURNAL_SOURCE_ID);
  const pages =
    legacy && matches(process.env.DACHO_NOTION_PUBLIC_PAGES_SOURCE_ID);
  const pagePublish =
    pages && matches(process.env.DACHO_NOTION_PUBLIC_PAGES_PUBLISH_SOURCE_ID);
  const selected: Scope[] = !source
    ? []
    : legacy
      ? notionScopes.filter(
          (scope) =>
            !restricted(scope) ||
            (newConfigurationScope(scope) ||
            detail(scope) ||
            scope === "digital:settings" ||
            scope === "sleep:write" ||
            scope.startsWith("deployment:") ||
            scope.startsWith("widgets:") ||
            scope.startsWith("physical-activity:")
              ? false
              : scope === "places:summary" || scope === "digital:summary"
                ? sensitive
                : scope.startsWith("journal:")
                  ? journal
                  : scope === "pages:publish"
                    ? pagePublish
                    : pages),
        )
      : connection?.command_permission_source_id === source
        ? notionScopes.filter((scope) =>
            connection?.command_scopes?.includes(scope),
          )
        : [];
  const effective = selected.filter((scope) =>
    scopeEnabled(grants, scope, releaseAllowed, widgetAdmin),
  );
  return {
    sourceId: source,
    revision: connection?.command_permission_revision ?? null,
    legacy,
    sensitive,
    journal,
    pages,
    pagePublish,
    selected,
    effective,
  };
}

export function permissionState(
  connection: PermissionConnection | undefined,
  grants: ModuleGrants,
  releaseAllowed = false,
  widgetAdmin = false,
) {
  const policy = connectionPermissions(
    connection,
    grants,
    releaseAllowed,
    widgetAdmin,
  );
  return {
    sourceId: policy.sourceId,
    revision: policy.revision,
    legacy: policy.legacy,
    selected: policy.effective,
    groups: permissionGroups.map((group) => ({
      name: group.name,
      permissions: group.permissions.map((permission) => ({
        ...permission,
        available: scopeEnabled(
          grants,
          permission.scope,
          releaseAllowed,
          widgetAdmin,
        ),
      })),
    })),
  };
}
