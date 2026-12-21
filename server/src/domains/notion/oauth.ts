import { appOrigin } from "../../shared/origins.js";
import { createHash, randomBytes } from "node:crypto";
import { postgresConnection } from "../../shared/postgres.js";
import { seal, unseal } from "../../shared/credential-seal.js";
import { HttpError } from "../../shared/errors.js";
import { notionId, record } from "./remote.js";

export const notionOAuthCallback =
  appOrigin + "/api/notion-adapter/oauth/callback";
const tokenEndpoint = "https://api.notion.com/v1/oauth/";
const oauthVersion = "2026-03-11";
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");

export function notionOAuthConfig() {
  const clientId = process.env.DACHO_NOTION_OAUTH_CLIENT_ID;
  const clientSecret = process.env.DACHO_NOTION_OAUTH_CLIENT_SECRET;
  const redirectUri =
    process.env.DACHO_NOTION_OAUTH_REDIRECT_URI ?? notionOAuthCallback;
  // The host and path are deliberately fixed; never redirect to caller-controlled URLs.
  if (!clientId || !clientSecret || redirectUri !== notionOAuthCallback) return;
  return { clientId, clientSecret, redirectUri };
}

function requireConfig() {
  const config = notionOAuthConfig();
  if (!config) throw new HttpError(503, "Notion OAuth is not configured.");
  return config;
}

export type OAuthCredentials = {
  accessToken: string;
  refreshToken: string;
  workspaceId: string;
  botId: string;
  templateId: string | null;
};

function credential(value: unknown) {
  if (
    typeof value !== "string" ||
    value.length < 20 ||
    value.length > 4096 ||
    /\s/.test(value)
  )
    throw new HttpError(502, "Invalid Notion OAuth response.");
  return value;
}

export function parseOAuthCredentials(value: unknown): OAuthCredentials {
  const data = record(value);
  return {
    accessToken: credential(data.access_token),
    refreshToken: credential(data.refresh_token),
    workspaceId: notionId(data.workspace_id),
    botId: notionId(data.bot_id),
    templateId:
      data.duplicated_template_id == null
        ? null
        : notionId(data.duplicated_template_id),
  };
}

export function authorizationUrl(state: string) {
  const config = requireConfig();
  const url = new URL(tokenEndpoint + "authorize");
  url.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    owner: "user",
    response_type: "code",
    state,
  }).toString();
  return url.toString();
}

async function oauthRequest(
  path: "token" | "revoke",
  body: object,
  fetcher: typeof fetch = fetch,
) {
  const config = requireConfig();
  let response: Response;
  try {
    response = await fetcher(tokenEndpoint + path, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
      headers: {
        Authorization:
          "Basic " +
          Buffer.from(config.clientId + ":" + config.clientSecret).toString(
            "base64",
          ),
        "Content-Type": "application/json",
        "Notion-Version": oauthVersion,
      },
      body: JSON.stringify(body),
    });
  } catch {
    throw new HttpError(
      502,
      "Notion OAuth request failed. Reconnect if necessary.",
    );
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new HttpError(
      response.status === 400 || response.status === 401 ? 409 : 502,
      "Notion OAuth request was rejected. Reconnect if necessary.",
    );
  }
  return response;
}

export async function exchangeNotionCode(
  code: string,
  fetcher: typeof fetch = fetch,
) {
  const config = requireConfig();
  const response = await oauthRequest(
    "token",
    {
      grant_type: "authorization_code",
      code,
      redirect_uri: config.redirectUri,
    },
    fetcher,
  );
  return parseOAuthCredentials(await response.json());
}

export async function refreshNotionCredentials(
  refreshToken: string,
  fetcher: typeof fetch = fetch,
) {
  const response = await oauthRequest(
    "token",
    { grant_type: "refresh_token", refresh_token: refreshToken },
    fetcher,
  );
  return parseOAuthCredentials(await response.json());
}

export async function revokeNotionToken(token: string) {
  await oauthRequest("revoke", { token });
}

export type OAuthConnection = {
  token_sealed: string;
  parent_id: string;
  oauth_refresh_sealed: string | null;
  oauth_workspace_id: string | null;
  oauth_bot_id: string | null;
  command_database_id: string | null;
  command_source_id: string | null;
};
export async function oauthConnection(user: string) {
  return (
    await postgresConnection().query<OAuthConnection>(
      "SELECT token_sealed,parent_id,oauth_refresh_sealed,oauth_workspace_id,oauth_bot_id,command_database_id,command_source_id FROM core.notion_connections WHERE user_id=$1",
      [user],
    )
  ).rows[0];
}
function fingerprint(connection: OAuthConnection | undefined) {
  return connection
    ? hash(
        JSON.stringify([
          connection.parent_id,
          connection.token_sealed,
          connection.command_source_id,
        ]),
      )
    : null;
}

export async function beginNotionOAuth(
  user: string,
  session: string,
  enableCommands: boolean,
) {
  requireConfig();
  const nonce = randomBytes(32).toString("base64url");
  const existing = await oauthConnection(user);
  await postgresConnection().query(
    `INSERT INTO core.notion_oauth_attempts(user_id,state_hash,session_hash,connection_fingerprint,enable_commands,expires_at)
      VALUES($1,$2,$3,$4,$5,now()+interval '10 minutes')
      ON CONFLICT(user_id) DO UPDATE SET state_hash=excluded.state_hash,session_hash=excluded.session_hash,
        connection_fingerprint=excluded.connection_fingerprint,enable_commands=excluded.enable_commands,expires_at=excluded.expires_at`,
    [
      user,
      hash(nonce),
      hash(session),
      fingerprint(existing),
      enableCommands && !existing,
    ],
  );
  return authorizationUrl(nonce);
}

export async function consumeNotionOAuth(
  user: string,
  session: string,
  state: unknown,
) {
  if (typeof state !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(state))
    throw new HttpError(400, "Invalid Notion OAuth state.");
  const attempt = (
    await postgresConnection().query<{
      connection_fingerprint: string | null;
      enable_commands: boolean;
    }>(
      `DELETE FROM core.notion_oauth_attempts
       WHERE user_id=$1 AND state_hash=$2 AND session_hash=$3 AND expires_at>now()
       RETURNING connection_fingerprint,enable_commands`,
      [user, hash(state), hash(session)],
    )
  ).rows[0];
  if (!attempt)
    throw new HttpError(
      400,
      "Notion authorization expired or was already used.",
    );
  const existing = await oauthConnection(user);
  if (attempt.connection_fingerprint !== fingerprint(existing))
    throw new HttpError(
      409,
      "Notion connection changed. Restart authorization.",
    );
  return { existing, enableCommands: attempt.enable_commands };
}

export function sealedOAuthCredentials(
  user: string,
  credentials: OAuthCredentials,
) {
  return [
    seal(user, "notion-adapter", credentials.accessToken),
    seal(user, "notion-oauth-refresh", credentials.refreshToken),
    credentials.workspaceId,
    credentials.botId,
  ] as const;
}

// Called inside the existing per-account Notion lock. Never retry a write on
// timeout or a 5xx; only an explicit 401 can trigger credential refresh.
export async function refreshConnectedNotion(
  user: string,
  rejectedToken: string,
) {
  const db = postgresConnection();
  const current = await oauthConnection(user);
  if (!current?.oauth_refresh_sealed) return;
  const accessToken = unseal(user, "notion-adapter", current.token_sealed);
  if (accessToken !== rejectedToken) return accessToken;
  const credentials = await refreshNotionCredentials(
    unseal(user, "notion-oauth-refresh", current.oauth_refresh_sealed),
  );
  if (
    credentials.workspaceId !== current.oauth_workspace_id ||
    credentials.botId !== current.oauth_bot_id
  )
    throw new HttpError(
      409,
      "Notion authorization identity changed. Reconnect.",
    );
  const [access, refresh] = sealedOAuthCredentials(user, credentials);
  const updated = await db.query(
    "UPDATE core.notion_connections SET token_sealed=$2,oauth_refresh_sealed=$3 WHERE user_id=$1 AND token_sealed=$4 AND oauth_refresh_sealed=$5",
    [user, access, refresh, current.token_sealed, current.oauth_refresh_sealed],
  );
  if (!updated.rowCount)
    throw new HttpError(409, "Notion authorization changed. Retry.");
  return credentials.accessToken;
}
