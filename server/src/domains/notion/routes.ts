import { appHostname } from "../../shared/origins.js";
import { activeWidgetAdmin } from "../widgets/studio.js";
import { activeReleaseAccess } from "../integrations/release-access.js";
import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { requireBrowser } from "../identity/authorization.js";
import { assertNotionAccount, notionGrants } from "./authorization.js";
import {
  defaultNotionScopes,
  notionScopes,
  permissionConnection,
  permissionState,
} from "./permissions.js";
import { scopeEnabled, type Scope } from "../integrations/oauth.js";
import { postgresConnection } from "../../shared/postgres.js";
import { seal, unseal } from "../../shared/credential-seal.js";
import { notionClientFor, notionLock } from "./locks.js";
import { commandConnection, commandPoll, commandSchema } from "./commands.js";
import { ensureNotionGuide } from "./guide.js";
import { webhookSource } from "./webhooks.js";
import {
  diagnosticSchema,
  diagnostics,
  saveRetention,
  type Trigger,
} from "./diagnostics.js";
import { HttpError } from "../../shared/errors.js";
import { object } from "../../shared/calendar.js";
import { NotionClient, NotionThrottle, notionId, textValue } from "./remote.js";
import { notionCommandFailure } from "./timing.js";
import {
  beginNotionOAuth,
  consumeNotionOAuth,
  exchangeNotionCode,
  notionOAuthConfig,
  oauthConnection,
  revokeNotionToken,
  sealedOAuthCredentials,
} from "./oauth.js";

type Connection = { token_sealed: string; parent_id: string };
const enabled = () => process.env.DACHO_NOTION_ADAPTER_ENABLED === "true";
function requireEnabled() {
  if (!enabled())
    throw new HttpError(503, "Notion adapter is not enabled on this server.");
}
async function connection(user: string) {
  const c = (
    await postgresConnection().query<Connection>(
      "SELECT token_sealed,parent_id FROM core.notion_connections WHERE user_id=$1",
      [user],
    )
  ).rows[0];
  if (!c) throw new HttpError(409, "Connect Notion first.");
  return c;
}
async function state(user: string) {
  const db = postgresConnection();
  const connection = (
    await db.query<{ parent_id: string; oauth_bot_id: string | null }>(
      "SELECT parent_id,oauth_bot_id FROM core.notion_connections WHERE user_id=$1",
      [user],
    )
  ).rows[0];
  const connected = !!connection;
  const commands = await commandConnection(user);
  return {
    enabled: enabled(),
    connected,
    oauthAvailable: enabled() && !!notionOAuthConfig(),
    connectionMode: connection
      ? connection.oauth_bot_id
        ? "oauth"
        : "manual"
      : null,
    parentId: connection?.parent_id ?? null,
    commandsAvailable:
      enabled() && process.env.DACHO_NOTION_COMMANDS_ENABLED === "true",
    permissions: permissionState(
      await permissionConnection(user),
      await notionGrants(user),
      await activeReleaseAccess(user),
      await activeWidgetAdmin(user),
    ),
    commands: {
      enabled: commands?.command_enabled ?? false,
      ready: !!commands?.command_source_id,
      pending: !!commands?.command_namespace && !commands?.command_source_id,
      error: commands?.command_error ?? null,
    },
  };
}

// Caller must hold the account's exclusive Notion management lock and consent.
async function enableCommands(user: string) {
  const db = postgresConnection();
  const c = await connection(user);
  const prior = await commandConnection(user);
  if (!prior?.command_source_id) {
    const namespace = randomUUID();
    const remote = await notionClientFor(
      user,
      unseal(user, "notion-adapter", c.token_sealed),
    );
    const claimed = await db.query(
      "UPDATE core.notion_connections SET command_pending=true,command_namespace=$2 WHERE user_id=$1 AND NOT command_pending AND command_source_id IS NULL",
      [user, namespace],
    );
    if (!claimed.rowCount)
      throw new HttpError(
        409,
        "Command inbox provisioning requires manual review.",
      );
    let result;
    try {
      result = await remote.provisionProperties(
        c.parent_id,
        "dacho.me — Command Inbox (" + namespace.slice(0, 8) + ")",
        { ...commandSchema, ...diagnosticSchema },
      );
    } catch (error) {
      if (error instanceof NotionThrottle)
        await db.query(
          "UPDATE core.notion_connections SET command_pending=false,command_namespace=NULL WHERE user_id=$1",
          [user],
        );
      throw error;
    }
    await db.query(
      "UPDATE core.notion_connections SET command_database_id=$2,command_source_id=$3,command_pending=false,command_scopes=$4,command_permission_source_id=$3,command_permission_revision=$5 WHERE user_id=$1",
      [user, result.database, result.source, defaultNotionScopes, randomUUID()],
    );
  }
  await db.query(
    "UPDATE core.notion_connections SET command_enabled=true,command_next_at=now() WHERE user_id=$1",
    [user],
  );
}

export async function registerNotionRoutes(app: FastifyInstance) {
  app.addHook("onRequest", async (request) => {
    if (request.hostname !== appHostname)
      throw new HttpError(404, "Not found.");
    await requireBrowser(request);
    await assertNotionAccount(request.principal!.id);
  });
  app.get("/notion-adapter", (request) => state(request.principal!.id));
  app.post("/notion-adapter/oauth/start", async (request) => {
    requireEnabled();
    const user = request.principal!.id;
    const body = object(request.body);
    if (!request.current?.session.id || body.consent !== true)
      throw new HttpError(
        400,
        "Explicit Notion connection consent is required.",
      );
    const session = request.current.session.id;
    return notionLock(user, async () => ({
      url: await beginNotionOAuth(
        user,
        session,
        body.enableCommands === true &&
          process.env.DACHO_NOTION_COMMANDS_ENABLED === "true",
      ),
    }));
  });
  app.get("/notion-adapter/oauth/callback", async (request, reply) => {
    reply.header("Referrer-Policy", "no-referrer");
    const back = (status: string) =>
      reply.redirect("/more?settings=notion&notionOAuth=" + status, 303);
    if (!enabled() || !notionOAuthConfig() || !request.current?.session.id)
      return back("error");
    const user = request.principal!.id;
    const session = request.current.session.id;
    const query = object(request.query);
    try {
      const status = await notionLock(user, async () => {
        const { existing, enableCommands: consent } = await consumeNotionOAuth(
          user,
          session,
          query.state,
        );
        if (query.error) return "denied";
        if (
          typeof query.code !== "string" ||
          !query.code ||
          query.code.length > 2048
        )
          return "error";
        const credentials = await exchangeNotionCode(query.code);
        // Existing connections are upgraded in place only after the new bot can
        // access the same parent and canonical inbox. Never adopt another inbox.
        const parent = existing?.parent_id ?? credentials.templateId;
        if (!parent) return "template";
        if (
          existing?.oauth_workspace_id &&
          existing.oauth_workspace_id !== credentials.workspaceId
        )
          return "workspace";
        const remote = new NotionClient(credentials.accessToken);
        const page = await remote.request("GET", "/pages/" + parent);
        if (
          notionId(page.id) !== parent ||
          page.object !== "page" ||
          page.in_trash === true ||
          page.archived === true
        )
          return "parent";
        if (existing?.command_database_id && existing.command_source_id) {
          await remote.assertDatabaseParent(
            existing.command_database_id,
            parent,
          );
          await remote.assertProperties(
            existing.command_source_id,
            existing.command_database_id,
            commandSchema,
          );
        }
        const db = postgresConnection();
        const sealed = sealedOAuthCredentials(user, credentials);
        if (existing) {
          await db.query(
            `UPDATE core.notion_connections SET token_sealed=$2,oauth_refresh_sealed=$3,
              oauth_workspace_id=$4,oauth_bot_id=$5,command_error=NULL,
              retry_not_before=NULL,command_next_at=now() WHERE user_id=$1`,
            [user, ...sealed],
          );
        } else {
          await db.query(
            `INSERT INTO core.notion_connections(user_id,token_sealed,oauth_refresh_sealed,
              oauth_workspace_id,oauth_bot_id,parent_id,command_scopes,command_permission_revision)
              VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
            [user, ...sealed, parent, defaultNotionScopes, randomUUID()],
          );
        }
        let setupFailed = false;
        try {
          await ensureNotionGuide(
            await notionClientFor(user, credentials.accessToken),
            parent,
          );
        } catch {
          setupFailed = true;
        }
        if (consent && process.env.DACHO_NOTION_COMMANDS_ENABLED === "true") {
          try {
            await enableCommands(user);
          } catch {
            setupFailed = true;
          }
        }
        return setupFailed ? "setup" : "success";
      });
      return back(status);
    } catch {
      // Do not return or log upstream OAuth bodies, codes, states, or credentials.
      return back("error");
    }
  });
  app.post("/notion-adapter/permissions", async (request) => {
    requireEnabled();
    const user = request.principal!.id;
    const body = object(request.body);
    const requested = body.scopes;
    if (
      body.consent !== true ||
      !Array.isArray(requested) ||
      requested.length > notionScopes.length ||
      requested.some(
        (scope) =>
          typeof scope !== "string" || !notionScopes.includes(scope as Scope),
      ) ||
      new Set(requested).size !== requested.length
    )
      throw new HttpError(400, "Confirm a valid set of Notion permissions.");
    return notionLock(user, async () => {
      const current = await permissionConnection(user);
      if (!current?.command_source_id)
        throw new HttpError(409, "Provision the command inbox first.");
      if (
        body.sourceId !== current.command_source_id ||
        body.expectedRevision !== current.command_permission_revision
      )
        throw new HttpError(409, "Inbox permissions changed. Reload settings.");
      const grants = await notionGrants(user);
      const selected = notionScopes.filter((scope) =>
        requested.includes(scope),
      );
      const releaseAllowed = await activeReleaseAccess(user);
      const widgetAdmin = await activeWidgetAdmin(user);
      if (
        selected.some(
          (scope) => !scopeEnabled(grants, scope, releaseAllowed, widgetAdmin),
        )
      )
        throw new HttpError(403, "A requested module is not enabled.");
      if (
        current.command_permission_source_id === current.command_source_id &&
        JSON.stringify(current.command_scopes) === JSON.stringify(selected)
      )
        return state(user);
      await postgresConnection().query(
        "UPDATE core.notion_connections SET command_scopes=$2,command_permission_source_id=command_source_id,command_permission_revision=$3 WHERE user_id=$1",
        [user, selected, randomUUID()],
      );
      return state(user);
    });
  });
  app.get("/notion-adapter/diagnostics", (request) =>
    diagnostics(request.principal!.id),
  );
  app.post("/notion-adapter/diagnostics/schema", async (request) => {
    requireEnabled();
    const user = request.principal!.id;
    return notionLock(user, async () => {
      const c = await commandConnection(user);
      if (!c?.command_source_id || !c.command_database_id)
        throw new HttpError(409, "Provision the command inbox first.");
      const remote = await notionClientFor(
        user,
        unseal(user, "notion-adapter", c.token_sealed),
      );
      await remote.assertDatabaseParent(c.command_database_id, c.parent_id);
      await remote.assertProperties(
        c.command_source_id,
        c.command_database_id,
        commandSchema,
      );
      await remote.ensureProperties(
        c.command_source_id,
        c.command_database_id,
        diagnosticSchema,
      );
      return { ok: true };
    });
  });
  app.post("/notion-adapter/diagnostics/retention", async (request) => {
    requireEnabled();
    const user = request.principal!.id;
    return notionLock(user, () => saveRetention(user, object(request.body)));
  });
  app.post("/notion-adapter/connect", async (request) => {
    requireEnabled();
    const user = request.principal!.id,
      body = object(request.body);
    const token = body.token;
    if (
      typeof token !== "string" ||
      token.length < 20 ||
      token.length > 512 ||
      /\s/.test(token)
    )
      throw new HttpError(400, "Enter a valid Notion integration token.");
    const parent = notionId(body.parentId);
    if (body.consent !== true)
      throw new HttpError(400, "Explicit connection consent is required.");
    return notionLock(user, async () => {
      if ((await state(user)).connected)
        throw new HttpError(409, "Disconnect the existing integration first.");
      const remote = new NotionClient(token);
      const page = await remote.request("GET", "/pages/" + parent);
      if (
        notionId(page.id) !== parent ||
        page.object !== "page" ||
        page.in_trash === true ||
        page.archived === true
      )
        throw new HttpError(400, "Notion parent page is unavailable.");
      await assertNotionAccount(user);
      await postgresConnection().query(
        "INSERT INTO core.notion_connections(user_id,token_sealed,parent_id,command_scopes,command_permission_revision) VALUES($1,$2,$3,$4,$5)",
        [
          user,
          seal(user, "notion-adapter", token),
          parent,
          defaultNotionScopes,
          randomUUID(),
        ],
      );
      // Documentation is useful but must not prevent connecting.
      // An uncertain outcome is reconciled only on an explicit guide retry.
      let guide: { pageId: string; created: boolean } | null = null;
      let guideError: string | null = null;
      try {
        guide = await ensureNotionGuide(
          await notionClientFor(user, token),
          parent,
        );
      } catch {
        guideError =
          "LLM guide could not be confirmed. Review Notion and use Ensure LLM guide to retry.";
      }
      return { ...(await state(user)), guide, guideError };
    });
  });
  app.post("/notion-adapter/guide", async (request) => {
    requireEnabled();
    const user = request.principal!.id;
    return notionLock(user, async () => {
      await assertNotionAccount(user);
      const c = await connection(user);
      const guide = await ensureNotionGuide(
        await notionClientFor(
          user,
          unseal(user, "notion-adapter", c.token_sealed),
        ),
        c.parent_id,
      );
      return { ...(await state(user)), guide, guideError: null };
    });
  });
  app.delete("/notion-adapter/connect", (request) => {
    const user = request.principal!.id;
    return notionLock(user, async () => {
      const current = await oauthConnection(user);
      let revocationWarning = false;
      if (current?.oauth_bot_id) {
        try {
          await revokeNotionToken(
            unseal(user, "notion-adapter", current.token_sealed),
          );
        } catch {
          revocationWarning = true;
        }
      }
      // Remote pages remain. Even an unavailable provider must not prevent local disconnect.
      await postgresConnection().query(
        "DELETE FROM core.notion_oauth_attempts WHERE user_id=$1",
        [user],
      );
      await postgresConnection().query(
        "DELETE FROM core.notion_connections WHERE user_id=$1",
        [user],
      );
      return { ...(await state(user)), revocationWarning };
    });
  });
  app.post("/notion-adapter/rotate", async (request) => {
    requireEnabled();
    const user = request.principal!.id,
      token = object(request.body).token;
    if (
      typeof token !== "string" ||
      token.length < 20 ||
      token.length > 512 ||
      /\s/.test(token)
    )
      throw new HttpError(400, "Invalid integration token.");
    return notionLock(user, async () => {
      const c = await connection(user);
      if ((await oauthConnection(user))?.oauth_bot_id)
        throw new HttpError(
          409,
          "Reconnect the OAuth integration instead of replacing its token.",
        );
      const client = new NotionClient(token);
      const page = await client.request("GET", "/pages/" + c.parent_id);
      if (
        notionId(page.id) !== c.parent_id ||
        page.object !== "page" ||
        page.in_trash === true ||
        page.archived === true
      )
        throw new HttpError(400, "Parent unavailable.");
      await postgresConnection().query(
        "UPDATE core.notion_connections SET token_sealed=$2 WHERE user_id=$1",
        [user, seal(user, "notion-adapter", token)],
      );
      return state(user);
    });
  });
  app.post("/notion-adapter/commands/repair", async (request) => {
    requireEnabled();
    const user = request.principal!.id,
      body = object(request.body);
    if (body.confirm !== true)
      throw new HttpError(400, "Confirm command inbox repair.");
    return notionLock(user, async () => {
      const c = await commandConnection(user);
      if (!c || !c.command_namespace || c.command_source_id)
        throw new HttpError(409, "No pending command inbox.");
      const database = notionId(body.databaseId),
        source = notionId(body.sourceId);
      const client = await notionClientFor(
        user,
        unseal(user, "notion-adapter", c.token_sealed),
      );
      await client.assertDatabaseParent(database, c.parent_id);
      const remote = await client.request("GET", "/databases/" + database);
      if (
        textValue(remote.title) !==
        "dacho.me — Command Inbox (" + c.command_namespace.slice(0, 8) + ")"
      )
        throw new HttpError(409, "Inbox title does not match.");
      await client.assertProperties(source, database, commandSchema);
      await postgresConnection().query(
        "UPDATE core.notion_connections SET command_database_id=$2,command_source_id=$3,command_pending=false,command_enabled=false,command_scopes=$4,command_permission_source_id=$3,command_permission_revision=$5 WHERE user_id=$1",
        [user, database, source, defaultNotionScopes, randomUUID()],
      );
      return state(user);
    });
  });
  app.post("/notion-adapter/commands", async (request) => {
    const user = request.principal!.id,
      body = object(request.body);
    if (typeof body.enabled !== "boolean")
      throw new HttpError(400, "Specify enabled.");
    return notionLock(user, async () => {
      const db = postgresConnection();
      if (!body.enabled) {
        await db.query(
          "UPDATE core.notion_connections SET command_enabled=false WHERE user_id=$1",
          [user],
        );
        return state(user);
      }
      requireEnabled();
      if (
        process.env.DACHO_NOTION_COMMANDS_ENABLED !== "true" ||
        body.consent !== true
      )
        throw new HttpError(
          403,
          "Command processing requires separate server and account consent.",
        );
      await enableCommands(user);
      return state(user);
    });
  });
  app.post("/notion-adapter/commands/poll", async (request) => {
    requireEnabled();
    if (process.env.DACHO_NOTION_COMMANDS_ENABLED !== "true")
      throw new HttpError(403, "Command processing is disabled.");
    const user = request.principal!.id;
    return notionLock(
      user,
      async () => {
        if (!(await commandConnection(user))?.command_enabled)
          throw new HttpError(409, "Enable the command inbox first.");
        await runCommandPoll(user, undefined, "Manual");
        return { ok: true };
      },
      "command",
    );
  });
}

type CommandHint = { pages: Set<string>; scan: boolean; received: number };

async function runCommandPoll(
  user: string,
  takeHint?: () => CommandHint | undefined,
  origin: Trigger = "Polling",
) {
  const db = postgresConnection();
  try {
    // Clear before remote I/O, not after: an event arriving during a poll
    // remains pending and causes another pass.
    await db.query(
      "UPDATE core.notion_connections SET command_webhook_pending=false WHERE user_id=$1",
      [user],
    );
    const hint = takeHint?.();
    if (hint)
      await db.query(
        "UPDATE core.notion_connections SET command_last_webhook_at=now() WHERE user_id=$1",
        [user],
      );
    const target =
      hint && !hint.scan && hint.pages.size
        ? { pages: [...hint.pages], received: hint.received }
        : undefined;
    const result = await commandPoll(user, target, hint ? "Webhook" : origin);
    await db.query(
      `UPDATE core.notion_connections SET command_next_at=least(
        CASE WHEN $4 THEN command_next_at END,$5::timestamptz,
        now()+make_interval(secs=>CASE WHEN $3 THEN 20 WHEN command_source_id=$2 AND oauth_bot_id IS NULL THEN 600 ELSE 60 END)),
      command_error=NULL,command_last_poll_at=now() WHERE user_id=$1 AND command_enabled`,
      [
        user,
        webhookSource() ?? null,
        result?.backlog === true,
        target !== undefined,
        result?.retryAt ?? null,
      ],
    );
  } catch (error) {
    notionCommandFailure("poll", error);
    const paused =
      error instanceof HttpError && [403, 409].includes(error.status);
    const wait =
      error instanceof NotionThrottle ? error.retryAfterSeconds : 300;
    if (error instanceof NotionThrottle)
      await db.query(
        "UPDATE core.notion_connections SET command_rate_limits=command_rate_limits+1 WHERE user_id=$1",
        [user],
      );
    await db.query(
      `UPDATE core.notion_connections SET command_enabled=command_enabled AND NOT $2,
      command_next_at=now()+make_interval(secs=>$3),command_error='Command poll failed; review inbox' WHERE user_id=$1`,
      [user, paused, wait],
    );
    throw error;
  }
}

async function dueCommands(hints: Map<string, CommandHint>) {
  if (process.env.DACHO_NOTION_COMMANDS_ENABLED !== "true") return;
  const db = postgresConnection();
  const due = `command_enabled AND command_source_id IS NOT NULL AND
    (command_next_at<=now() OR ((command_webhook_pending OR user_id=ANY($1::text[])) AND command_error IS NULL))
    AND coalesce(retry_not_before,'-infinity')<=now()`;
  const queue = [...hints.keys()];
  const { rows } = await db.query<{ user_id: string }>(
    `SELECT user_id FROM core.notion_connections WHERE ${due}
      ORDER BY (user_id=ANY($1::text[])) DESC,command_next_at,user_id LIMIT 4`,
    [queue],
  );
  for (const { user_id: user } of rows) {
    if (!enabled() || process.env.DACHO_NOTION_COMMANDS_ENABLED !== "true")
      break;
    let polling = false;
    try {
      await notionLock(
        user,
        async () => {
          const {
            rows: [job],
          } = await db.query<{ scheduled: boolean }>(
            `SELECT command_next_at<=now() AS scheduled FROM core.notion_connections WHERE ${due} AND user_id=$2`,
            [[...hints.keys()], user],
          );
          if (job) {
            polling = true;
            await runCommandPoll(user, () => {
              const hint = hints.get(user);
              hints.delete(user);
              // When fallback is due, scan the entire inbox even with page hints.
              return job.scheduled ? undefined : hint;
            });
          }
        },
        "command",
      );
    } catch (error) {
      // The poll logs its own failures. A busy account retries at the next tick.
      if (!polling && !(error instanceof HttpError && error.status === 409))
        notionCommandFailure("scheduler", error);
    }
  }
}

let schedulerWake: ((users: string[], page?: string) => void) | undefined;
export function wakeNotionScheduler(users: string[], page?: string) {
  schedulerWake?.(users, page);
}

export function startNotionScheduler() {
  let commands: Promise<void> | undefined;
  let startup = true,
    rerun = false,
    stopped = false;
  const hints = new Map<string, CommandHint>();
  function commandTick() {
    if (!enabled() || commands || stopped) return;
    rerun = false;
    commands = (async () => {
      const source = webhookSource();
      if (
        startup &&
        source &&
        process.env.DACHO_NOTION_COMMANDS_ENABLED === "true"
      ) {
        await postgresConnection().query(
          `UPDATE core.notion_connections SET command_webhook_pending=true
          WHERE command_enabled AND command_source_id=$1 AND oauth_bot_id IS NULL`,
          [source],
        );
      }
      startup = false;
      await dueCommands(hints);
    })()
      .catch((error) => {
        notionCommandFailure("scheduler", error);
      })
      .finally(() => {
        commands = undefined;
        if (rerun) commandTick();
      });
  }
  function wake(users: string[], page?: string) {
    if (stopped) return;
    for (const user of users) {
      let hint = hints.get(user);
      if (!hint) {
        if (hints.size >= 32) continue; // Its persisted flag still prompts a full scan.
        hints.set(
          user,
          (hint = {
            pages: new Set<string>(),
            scan: false,
            received: performance.now(),
          }),
        );
      }
      if (!page || hint.pages.size >= 10) {
        hint.scan = true;
        hint.pages.clear();
      } else if (!hint.scan) hint.pages.add(page);
    }
    rerun = true;
    commandTick();
  }
  schedulerWake = wake;
  const timer = setInterval(commandTick, 20000);
  timer.unref();
  commandTick();
  return async () => {
    stopped = true;
    clearInterval(timer);
    if (schedulerWake === wake) schedulerWake = undefined;
    await commands;
  };
}
