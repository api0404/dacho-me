import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { Scope } from "./oauth.js";
import {
  readHints,
  security,
  type RunTool,
  withInboxPolicy,
} from "./tool-contract.js";
import { postgresWriteReceipt } from "./postgres-receipt.js";
import { HttpError } from "../../shared/errors.js";
import {
  inTransaction,
  postgresConnection,
  postgresPool,
} from "../../shared/postgres.js";
import {
  accountTimezone,
  setAccountTimezone,
} from "../../shared/account-calendar.js";
import { withAccountWrite } from "../identity/account-deletion.js";
import { modulesFor } from "../identity/modules.js";
import {
  placeRuleConfig,
  savePlaceRule,
  deletePlaceRule,
  placeSuggestions,
  decidePlaceSuggestion,
  ruleInput,
  decisionInput,
} from "../physical-activity/place-suggestions.js";
import {
  zonesFor,
  categoriesFor,
  addCategory,
  saveZone,
  deleteZone,
  settingsFor,
  saveSettings,
} from "../places/store.js";
import {
  categoryInput,
  zoneInput,
  reconstructionInput,
  parse,
} from "../places/model.js";
import {
  occupancyDisplay,
  saveOccupancyDisplay,
  saveBedtime,
} from "../occupancy/storage.js";
import {
  status,
  minimumIntervalMinutes,
  configureBoostcampSchedule,
} from "../../integrations/jobs/boostcamp.js";
import { renphoStatus } from "../../integrations/jobs/renpho.js";
import {
  skilineStatus,
  refreshSkilineHistory,
} from "../../integrations/jobs/skiline.js";

const writeHints = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};
const nonIdempotent = { ...writeHints, idempotentHint: false };
const destructive = { ...writeHints, destructiveHint: true };
const zoneId = z.uuid();
const bedtime = z
  .string()
  .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
  .nullable();
const display = z.strictObject({
  unit: z.enum(["people", "percent"]),
  capacity: z.number().int().min(1).max(10000),
});
async function occupancyPreferences(user: string) {
  const { rows } = await postgresConnection().query<{ bedtime: string }>(
    "SELECT bedtime FROM occupancy.bedtimes WHERE user_id=$1",
    [user],
  );
  return {
    display: await occupancyDisplay(user),
    bedtime: rows[0]?.bedtime ?? null,
  };
}
async function boostcampPreferences(user: string) {
  const {
    boostcampConnected,
    running,
    intervalMinutes,
    nextRun,
    lastSuccess,
    error,
  } = await status(user);
  return {
    connected: boostcampConnected,
    running,
    intervalMinutes,
    nextRun,
    lastSuccess,
    hasError: !!error,
  };
}
async function integrationStatus(user: string) {
  const grants = await modulesFor(user);
  const items: Record<string, unknown>[] = [];
  if (grants.boostcamp) {
    items.push({
      provider: "boostcamp",
      ...(await boostcampPreferences(user)),
    });
    const ski = await skilineStatus(user);
    items.push({
      provider: "skiline",
      state: ski.state,
      nextRun: ski.nextRun,
      discovery: ski.discovery,
      hasError: !!ski.lastError,
    });
  }
  if (grants.weight) {
    items.push(await renphoStatus(user));
  }
  const db = postgresConnection();
  if (grants.boostcamp) {
    const { rows } = await db.query<{
      active: number;
      lastUsedAt: Date | null;
    }>(
      'SELECT count(*) FILTER (WHERE revoked_at IS NULL)::int AS active,max(last_used_at) FILTER (WHERE revoked_at IS NULL) AS "lastUsedAt" FROM activity.keys WHERE user_id=$1',
      [user],
    );
    items.push({ provider: "apple-health", ...rows[0] });
  }
  if (grants.places) {
    const { rows } = await db.query<{
      active: number;
      lastReceivedAt: Date | null;
    }>(
      'SELECT count(*) FILTER (WHERE revoked_at IS NULL)::int AS active,max(last_received) FILTER (WHERE revoked_at IS NULL) AS "lastReceivedAt" FROM places.devices WHERE user_id=$1',
      [user],
    );
    items.push({ provider: "places-devices", ...rows[0] });
  }
  if (grants.digital_activity) {
    const { rows } = await db.query<{
      active: number;
      lastSuccessAt: Date | null;
    }>(
      'SELECT count(*) FILTER (WHERE revoked_at IS NULL)::int AS active,max(last_success_at) FILTER (WHERE revoked_at IS NULL) AS "lastSuccessAt" FROM digital_activity.devices WHERE user_id=$1',
      [user],
    );
    items.push({ provider: "activitywatch", ...rows[0] });
  }
  const { rows: notion } = await db.query<{
    commandEnabled: boolean;
    lastPollAt: Date | null;
    hasError: boolean;
  }>(
    'SELECT command_enabled AS "commandEnabled",command_last_poll_at AS "lastPollAt",command_error IS NOT NULL AS "hasError" FROM core.notion_connections WHERE user_id=$1',
    [user],
  );
  items.push({
    provider: "notion",
    connected: notion.length > 0,
    ...notion[0],
  });
  return { items };
}
export function registerConfigurationTools(
  server: McpServer,
  user: string,
  run: RunTool,
  has: (scope: Scope) => boolean,
) {
  const write = <T>(action: () => T | Promise<T>) =>
    withAccountWrite(user, action);
  if (has("physical-activity:settings")) {
    const scope = "physical-activity:settings";
    server.registerTool(
      "list_place_activity_rules",
      {
        description:
          "List sport suggestion rules and eligible Places zone IDs.",
        inputSchema: {},
        annotations: readHints,
        _meta: security(scope),
      },
      () => run(scope, () => placeRuleConfig(user)),
    );
    server.registerTool(
      "upsert_place_activity_rule",
      {
        description:
          "Create or replace a zone rule. Closed visits within the specified duration produce suggestions, never automatic sport records. Read the zone IDs first.",
        inputSchema: { rule: ruleInput },
        annotations: writeHints,
        _meta: security(scope),
      },
      (p) => run(scope, () => write(() => savePlaceRule(user, p.rule))),
    );
    server.registerTool(
      "delete_place_activity_rule",
      {
        description:
          "Remove a zone rule without deleting recorded sport sessions.",
        inputSchema: { zoneId },
        annotations: writeHints,
        _meta: security(scope),
      },
      (p) => run(scope, () => write(() => deletePlaceRule(user, p.zoneId))),
    );
    server.registerTool(
      "list_activity_suggestions",
      {
        description:
          "List unresolved sport suggestions from closed Places visits; duration is elapsed presence, not measured exercise time.",
        inputSchema: {},
        annotations: readHints,
        _meta: security(scope),
      },
      () => run(scope, () => placeSuggestions(user)),
    );
    server.registerTool(
      "decide_activity_suggestion",
      {
        description:
          "Confirm or dismiss one current suggestion using its exact key. Confirm creates a sport record with elapsed duration. Ask for approval before confirming or dismissing.",
        inputSchema: decisionInput.shape,
        annotations: nonIdempotent,
        _meta: security(scope),
      },
      (p) => run(scope, () => write(() => decidePlaceSuggestion(user, p))),
    );
  }
  if (has("places:settings")) {
    const scope = "places:settings";
    server.registerTool(
      "list_place_zones",
      {
        description:
          "List owned zone configurations, including coordinates and IDs. Requires explicit settings consent; does not expose raw location history.",
        inputSchema: {},
        annotations: readHints,
        _meta: security(scope),
      },
      () =>
        run(scope, async () => ({
          zones: (await zonesFor(user)).map(
            ({ waypoint_stamp, waypoint_name, ...zone }) => zone,
          ),
        })),
    );
    server.registerTool(
      "list_place_categories",
      {
        description: "List built-in and custom Places categories.",
        inputSchema: {},
        annotations: readHints,
        _meta: security(scope),
      },
      () => run(scope, async () => ({ categories: await categoriesFor(user) })),
    );
    server.registerTool(
      "save_place_category",
      {
        description:
          "Add a category if it does not already exist. Existing category names are preserved.",
        inputSchema: categoryInput.shape,
        annotations: writeHints,
        _meta: security(scope),
      },
      (p) =>
        run(scope, () =>
          write(async () => {
            const current = await categoriesFor(user);
            return {
              categories: current.some(
                (name) => name.toLowerCase() === p.name.toLowerCase(),
              )
                ? current
                : await addCategory(user, p.name),
            };
          }),
        ),
    );
    server.registerTool(
      "create_place_zone",
      {
        description:
          "Create an owned geofence from explicitly supplied coordinates and configuration. Use the same request ID on retry. Never infer coordinates.",
        inputSchema: { requestId: z.uuid(), zone: zoneInput },
        annotations: writeHints,
        _meta: withInboxPolicy(security(scope), { commandRequestId: true }),
      },
      (p) =>
        run(scope, () =>
          write(() =>
            inTransaction(postgresPool(), () =>
              postgresWriteReceipt(
                user,
                "mcp-place-zone-create",
                p.requestId,
                p.zone,
                async () => ({ zone: await saveZone(user, p.zone) }),
              ),
            ),
          ),
        ),
    );
    server.registerTool(
      "update_place_zone",
      {
        description:
          "Patch a single existing zone; unmentioned fields remain unchanged. Changing coordinates or sync settings can affect visit reconstruction and OwnTracks.",
        inputSchema: { zoneId, changes: zoneInput.partial() },
        annotations: writeHints,
        _meta: security(scope),
      },
      (p) =>
        run(scope, () =>
          write(() =>
            inTransaction(postgresPool(), async (db) => {
              await db.query(
                "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
                ["places:" + user],
              );
              const current = (await zonesFor(user)).find(
                (zone) => zone.id === p.zoneId,
              );
              if (!current) throw new HttpError(404, "Zone unavailable.");
              const { id, waypoint_name, waypoint_stamp, ...prior } = current;
              const zone = await saveZone(
                user,
                parse(zoneInput, { ...prior, ...p.changes }),
                id,
              );
              return { zone };
            }),
          ),
        ),
    );
    server.registerTool(
      "delete_place_zone",
      {
        description:
          "Delete an owned zone. This can change historical reconstruction and removes its activity rule. Requires explicit confirmation.",
        inputSchema: { zoneId, confirm: z.literal(true) },
        annotations: { ...destructive, idempotentHint: false },
        _meta: security(scope),
      },
      (p) =>
        run(scope, () =>
          write(async () => {
            await deleteZone(user, p.zoneId);
            return { deleted: true };
          }),
        ),
    );
    server.registerTool(
      "get_places_settings",
      {
        description:
          "Read Places reconstruction, map and retention preferences.",
        inputSchema: {},
        annotations: readHints,
        _meta: security(scope),
      },
      () => run(scope, () => settingsFor(user)),
    );
    server.registerTool(
      "update_places_settings",
      {
        description:
          "Change map display or visit reconstruction settings. Retention and historical deletion are intentionally excluded.",
        inputSchema: {
          streetMap: z.boolean().optional(),
          reconstruction: reconstructionInput.partial().optional(),
        },
        annotations: writeHints,
        _meta: security(scope),
      },
      (p) =>
        run(scope, () =>
          write(() =>
            inTransaction(postgresPool(), async (db) => {
              await db.query(
                "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
                ["places:" + user],
              );
              const prior = await settingsFor(user);
              return saveSettings(user, {
                retentionDays: prior.retentionDays,
                streetMap: p.streetMap,
                reconstruction: {
                  ...prior.reconstruction,
                  ...p.reconstruction,
                },
              });
            }),
          ),
        ),
    );
  }
  if (has("occupancy:settings")) {
    const scope = "occupancy:settings";
    server.registerTool(
      "get_occupancy_preferences",
      {
        description:
          "Read personal display unit, assumed capacity and preferred bedtime.",
        inputSchema: {},
        annotations: readHints,
        _meta: security(scope),
      },
      () => run(scope, () => occupancyPreferences(user)),
    );
    server.registerTool(
      "set_occupancy_preferences",
      {
        description:
          "Set personal display unit or capacity without changing the studio or its model.",
        inputSchema: display.partial().shape,
        annotations: writeHints,
        _meta: security(scope),
      },
      (p) =>
        run(scope, () =>
          write(() =>
            inTransaction(postgresPool(), async (db) => {
              await db.query(
                "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
                ["occupancy-display:" + user],
              );
              const prior = await occupancyDisplay(user);
              return {
                display: await saveOccupancyDisplay(user, {
                  unit: p.unit ?? prior.unit,
                  capacity: p.capacity ?? prior.capacity,
                }),
              };
            }),
          ),
        ),
    );
    server.registerTool(
      "set_preferred_bedtime",
      {
        description:
          "Set preferred local bedtime (HH:mm), or null to clear it.",
        inputSchema: { bedtime },
        annotations: writeHints,
        _meta: security(scope),
      },
      (p) =>
        run(scope, () =>
          write(async () => {
            await saveBedtime(user, p.bedtime);
            return { bedtime: p.bedtime };
          }),
        ),
    );
  }
  if (has("training:settings")) {
    const scope = "training:settings";
    server.registerTool(
      "get_boostcamp_schedule",
      {
        description: "Read current automatic import interval and next run.",
        inputSchema: {},
        annotations: readHints,
        _meta: security(scope),
      },
      () => run(scope, () => boostcampPreferences(user)),
    );
    server.registerTool(
      "set_boostcamp_schedule",
      {
        description: "Change automatic Boostcamp import interval in minutes.",
        inputSchema: {
          intervalMinutes: z
            .number()
            .int()
            .min(minimumIntervalMinutes)
            .max(525600),
        },
        annotations: writeHints,
        _meta: security(scope),
      },
      (p) =>
        run(scope, async () => {
          await configureBoostcampSchedule(user, p.intervalMinutes);
          return boostcampPreferences(user);
        }),
    );
  }
  if (has("account:settings")) {
    const scope = "account:settings";
    server.registerTool(
      "get_account_preferences",
      {
        description: "Read account-wide calendar time zone.",
        inputSchema: {},
        annotations: readHints,
        _meta: security(scope),
      },
      () => run(scope, async () => ({ timezone: await accountTimezone(user) })),
    );
    server.registerTool(
      "update_account_preferences",
      {
        description:
          "Set account calendar IANA time zone; existing historical timestamps remain unchanged. Confirm with user before changing.",
        inputSchema: {
          timezone: z.string().trim().min(1).max(80),
          confirm: z.literal(true),
        },
        annotations: writeHints,
        _meta: withInboxPolicy(security(scope), { accountLock: true }),
      },
      (p) =>
        run(scope, () => write(() => setAccountTimezone(user, p.timezone))),
    );
  }
  if (has("integrations:read")) {
    const scope = "integrations:read";
    server.registerTool(
      "list_integrations",
      {
        description:
          "Read non-secret status of Boostcamp, Skiline, RENPHO, Apple Health, Places devices, ActivityWatch and Notion, subject to module access.",
        inputSchema: {},
        annotations: readHints,
        _meta: security(scope),
      },
      () => run(scope, () => integrationStatus(user)),
    );
  }
  if (has("integrations:sync")) {
    const scope = "integrations:sync";
    server.registerTool(
      "start_skiline_sync",
      {
        description:
          "Queue Skiline history discovery for the connected account; returns queued provider state, not completion.",
        inputSchema: {},
        annotations: nonIdempotent,
        _meta: security(scope),
      },
      () =>
        run(scope, async () => {
          const ski = await refreshSkilineHistory(user);
          return {
            state: ski.state,
            nextRun: ski.nextRun,
            discovery: ski.discovery,
          };
        }),
    );
  }
}
