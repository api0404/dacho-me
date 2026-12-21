import { appOrigin } from "../../shared/origins.js";
import { releaseAccess } from "./release-access.js";
import { createHash, randomBytes } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { standaloneStyle } from "../../shared/standalone-style.js";
import {
  inTransaction,
  postgresConnection,
  postgresPool,
} from "../../shared/postgres.js";
import { HttpError } from "../../shared/errors.js";
import { id, secureEqual, tokenHash } from "../../shared/security.js";
import type { Principal, Session } from "../../shared/types.js";
import { sessionFor } from "../identity/auth.js";
import {
  moduleNames,
  noModules,
  type ModuleGrants,
} from "../identity/modules.js";

export const issuer = appOrigin;
export const resource = `${issuer}/mcp`;
export const clientId = "dacho-chatgpt";
export const chatgptMetadataClientId = "https://chatgpt.com/oauth/client.json";
const chatgptCallback = "https://chatgpt.com/connector_platform_oauth_redirect";
export const claudeClientId =
  "https://claude.ai/oauth/mcp-oauth-client-metadata";
const libraryScopes = [
  "files:read",
  "collections:read",
  "links:write",
] as const;
const nutritionScopes = ["nutrition:read", "nutrition:write"] as const;
const additionalScopes = [
  "body:read",
  "body:write",
  "body:media-write",
  "training:media-write",
  "training:read",
  "training:sync",
  "activity:read",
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
const optionalScopes = [...nutritionScopes, ...additionalScopes];
export const scopes = [...libraryScopes, ...optionalScopes] as const;
export type Scope = (typeof scopes)[number];
const scopeLabels: Record<Scope, string> = {
  "widgets:studio": "Read, validate and save widget drafts and test permitted data bindings (administrator only)",
  "widgets:publish": "Publish widget code and shared styles, configure data bindings or delete widgets (administrator only)",
  "physical-activity:settings": "Manage Places-based activity suggestions and rules",
  "places:settings": "Manage Places zones, categories and reconstruction preferences (includes zone coordinates)",
  "occupancy:settings": "Manage personal gym display and preferred bedtime",
  "training:settings": "Manage training synchronization schedule",
  "account:settings": "Manage account calendar time zone",
  "workspace:settings": "Manage account-specific workspace device profiles and dashboards",
  "integrations:read": "Read non-secret integration status",
  "integrations:sync": "Trigger supported integration synchronizations",
  "deployment:read": "Read production release and deployment status",
  "deployment:write": "Deploy verified main commits to production (administrator only)",
  "pages:read": "Read your public pages and private page drafts",
  "pages:write": "Create and edit private page drafts",
  "pages:publish": "Publish, unpublish and approve live edits to your pages",
  "occupancy:read":
    "Read accessible gym occupancy observations, forecasts and model accuracy",
  "journal:read": "Read private journal entries and subjective observations",
  "journal:write":
    "Write and delete private journal entries and resolve prompts",
  "journal:settings": "Manage private journal metrics and reminder rules",
  "digital:settings": "Manage digital activity categorization rules and category labels",
  "digital:detail": "Read your chronological app and hostname activity intervals, including exact timestamps",
  "places:detail": "Read your named place visits, journeys and their timestamps; no raw GPS coordinates",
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
  "activity:read": "Read step counts and activity sync status",
  "physical-activity:read": "Read sport sessions and ski profiles",
  "physical-activity:write": "Record manual sport sessions",
  "goals:read":
    "Read goals, milestones and their supporting weight and training records",
  "goals:write":
    "Create, change or remove goals and milestones using supporting performance data",
  "files:content":
    "Read the contents of supported files you own, including private files",
  "collections:write": "Create and organize your collections",
  "links:read": "List your short links and their destinations",
  "sharing:write": "Change file and collection sharing and disable short links",
};
const connectionScopeGroups: { name: string; scopes: Scope[] }[] = [
  { name: "Widget Studio", scopes: ["widgets:studio", "widgets:publish"] },
  { name: "Production deployment", scopes: ["deployment:read", "deployment:write"] },
  { name: "Public pages", scopes: ["pages:read", "pages:write", "pages:publish"] },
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
      "training:settings",
      "physical-activity:read",
      "physical-activity:write",
      "physical-activity:settings",
    ],
  },
  { name: "Account & workspace", scopes: ["account:settings", "workspace:settings"] },
  { name: "Integrations", scopes: ["integrations:read", "integrations:sync"] },
  { name: "Goals & milestones", scopes: ["goals:read", "goals:write"] },
  { name: "Places & mobility", scopes: ["places:summary", "places:detail", "places:settings"] },
  { name: "Gym occupancy", scopes: ["occupancy:read", "occupancy:settings"] },
  {
    name: "Journal",
    scopes: ["journal:read", "journal:write", "journal:settings"],
  },
  { name: "Digital activity", scopes: ["digital:summary", "digital:detail", "digital:settings"] },
  {
    name: "Files & collections",
    scopes: [
      "files:read",
      "files:content",
      "collections:read",
      "collections:write",
    ],
  },
  {
    name: "Links & sharing",
    scopes: ["links:read", "links:write", "sharing:write"],
  },
];
const connectionPermissions = (scope: string) => {
  const granted = new Set(scope.split(" ").filter(Boolean));
  return connectionScopeGroups
    .map((group) => ({
      name: group.name,
      scopes: group.scopes.filter((value) => granted.has(value)),
    }))
    .filter((group) => group.scopes.length);
};
const connectionStyle = `
main.connections { max-width:860px; margin:clamp(16px,5vh,64px) auto; padding:24px; }
.connections h1 { font-size:clamp(1.7rem,4vw,2.2rem); margin:18px 0 4px; }
.connections .intro { color:var(--muted); margin:0 0 24px; }
.connections .back { font-size:.9rem; color:var(--muted); }
.connections .app-card { background:var(--panel); border:1px solid var(--line); border-radius:14px; padding:20px; margin:16px 0; }
.connections .app-heading { display:flex; align-items:center; gap:12px; flex-wrap:wrap; }
.connections .app-mark { display:grid; place-items:center; width:44px; height:44px; border:1px solid var(--control); border-radius:11px; font-weight:650; font-size:1rem; }
.connections .app-heading > div { flex:1; min-width:0; }
.connections h2 { margin:0; font-size:1.1rem; }
.connections .meta { display:flex; flex-wrap:wrap; gap:10px 24px; margin:18px 0; }
.connections .meta div { min-width:130px; }
.connections dt { font-size:.75rem; color:var(--muted); }
.connections dd { margin:2px 0 0; font-size:.9rem; }
.connections .state { color:var(--muted); font-size:.85rem; border:1px solid var(--line); border-radius:20px; padding:3px 10px; }
.connections details { border-top:1px solid var(--line); padding:12px 0; }
.connections summary { cursor:pointer; font-size:.94rem; font-weight:550; }
.connections summary:focus-visible { outline:2px solid var(--text); outline-offset:3px; }
.connections .permission-group { margin:12px 0 0; }
.connections h3 { margin:0 0 5px; font-size:.88rem; font-weight:600; }
.connections ul { margin:0; padding-left:19px; color:var(--muted); font-size:.87rem; }
.connections li { margin:4px 0; }
.connections .permission-list { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px 24px; }
.connections .card-footer { display:flex; align-items:center; flex-wrap:wrap; justify-content:space-between; gap:8px 16px; border-top:1px solid var(--line); padding-top:12px; }
.connections .card-footer small { flex:1; min-width:150px; }
.connections button { color:var(--danger); margin:0; }
@media(max-width:540px) { main.connections { padding:16px; } .connections .app-card { padding:16px; } .connections .permission-list { grid-template-columns:1fr; } }
@media(prefers-color-scheme:light) { :root:has(.connections) { color-scheme:light; --bg:#fafafa; --text:#19191b; --muted:#5e6065; --line:#dedfe2; --control:#b6b8bf; --panel:#fff; --danger:#a43838; } }
`;
const chatgptRedirects = (
  process.env.MCP_CHATGPT_REDIRECT_URIS || chatgptCallback
)
  .split(",")
  .map((value) => value.trim());
for (const value of chatgptRedirects) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.hash)
    throw new Error(
      "MCP_CHATGPT_REDIRECT_URIS must contain exact HTTPS callback URLs.",
    );
}
// Pin the published client identities and callbacks without fetching client-provided URLs.
const clients = new Map([
  [clientId, { name: "ChatGPT", redirects: chatgptRedirects }],
  [chatgptMetadataClientId, { name: "ChatGPT", redirects: [chatgptCallback] }],
  [
    claudeClientId,
    { name: "Claude", redirects: ["https://claude.ai/api/mcp/auth_callback"] },
  ],
]);
const acceptedClientIds = [...clients.keys()];
const validResource = (value: string | undefined, client: string) =>
  value === resource || (value === undefined && client === claudeClientId);
const secret = () => randomBytes(32).toString("base64url");
const escape = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ]!,
  );
const page = (title: string, body: string, head = "", connections = false) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex"><title>${title} · dacho.me</title>${head}<style>${standaloneStyle}main{max-width:640px;margin:8vh auto;padding:24px}h1{line-height:1.2}button{margin:12px 8px 12px 0}li{margin:12px 0}small{color:var(--muted);overflow-wrap:anywhere}section{border-top:1px solid var(--line);padding:16px 0}${connections ? connectionStyle : ""}</style></head><body><main${connections ? ' class="connections"' : ""}>${body}</main></body></html>`;
function html(
  reply: FastifyReply,
  title: string,
  body: string,
  head = "",
  connections = false,
) {
  return reply
    .header(
      "Content-Security-Policy",
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    )
    .header("Referrer-Policy", "same-origin")
    .header("X-Content-Type-Options", "nosniff")
    .type("text/html; charset=utf-8")
    .send(page(title, body, head, connections));
}
function params(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new HttpError(400, "Invalid parameters.");
  const result: Record<string, string> = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item !== "string" || item.length > 4096)
      throw new HttpError(400, "Invalid parameters.");
    result[key] = item;
  }
  return result;
}
function validScopes(value: string): boolean {
  const requested = value.split(" ");
  return (
    requested.length > 0 &&
    requested.every((scope) => scopes.includes(scope as Scope))
  );
}
interface Authorization {
  client_id: string;
  redirect_uri: string;
  scope: string;
  state: string;
  challenge: string;
  optionalNutrition?: boolean; // Retained for outstanding consent requests.
  optional?: Scope[];
}
function callbackUrl(request: Authorization, values: Record<string, string>) {
  const url = new URL(request.redirect_uri);
  for (const [key, value] of Object.entries({
    ...values,
    state: request.state,
    iss: issuer,
  }))
    url.searchParams.set(key, value);
  return url.href;
}
function completeConsent(
  reply: FastifyReply,
  request: Authorization,
  values: Record<string, string>,
) {
  const url = escape(callbackUrl(request, values));
  // Some browsers apply form-action to redirects from a POST. Return a
  // document first so the cross-origin callback is a separate navigation.
  const label = clients.get(request.client_id)!.name;
  return html(
    reply,
    `Continue to ${label}`,
    `<h1>Continue to ${label}</h1><p><a href="${url}" rel="noreferrer">Return to ${label}</a></p>`,
    `<meta http-equiv="refresh" content="0;url=${url}">`,
  );
}
function oauthError(
  reply: FastifyReply,
  error: string,
  description: string,
  status = 400,
) {
  return reply.code(status).send({ error, error_description: description });
}
async function browserSession(
  request: FastifyRequest,
): Promise<Session | null> {
  if (request.headers["x-api-key"] || request.headers.authorization)
    return null;
  return sessionFor(request);
}
export function scopeEnabled(grants: ModuleGrants, scope: Scope, releaseAllowed = false, widgetAdmin = false) {
  if (scope.startsWith("widgets:")) return widgetAdmin;
  if (scope.startsWith("deployment:")) return releaseAllowed;
  if (scope === "account:settings" || scope === "workspace:settings" || scope === "integrations:read") return true;
  if (scope === "integrations:sync") return grants.boostcamp;
  if (scope === "physical-activity:settings") return grants.places && grants.boostcamp;
  if (scope === "places:settings") return grants.places;
  if (scope === "occupancy:settings") return grants.boostcamp;
  if (scope.startsWith("pages:")) return scopes.includes(scope);
  if (scope === "places:summary" || scope === "places:detail") return grants.places;
  if (scope === "occupancy:read") return grants.boostcamp;
  if (scope.startsWith("journal:")) return grants.journal;
  if (scope === "digital:summary" || scope === "digital:detail" || scope === "digital:settings") return grants.digital_activity;
  if (scope === "body:media-write") return grants.files && grants.weight;
  if (scope === "training:media-write") return grants.files && grants.boostcamp;
  if (scope.startsWith("nutrition:")) return grants.nutrition;
  if (scope.startsWith("body:")) return grants.weight;
  if (scope.startsWith("physical-activity:")) return grants.boostcamp;
  if (scope.startsWith("training:") || scope.startsWith("activity:"))
    return grants.boostcamp;
  if (scope.startsWith("goals:")) return grants.weight || grants.boostcamp;
  return scopes.includes(scope) && grants.files;
}
export async function activeMcpUser(userId: string) {
  const {
    rows: [user],
  } = await postgresConnection().query<
    {
      id: string;
      name: string;
      role: string | null;
    } & Partial<Record<keyof ModuleGrants, boolean | null>>
  >(
    `
    SELECT u.id,u.name,u.role,m.files,m.atlas,m.boostcamp,m.nutrition,m.weight,m.places,m.digital_activity,m.journal
    FROM identity."user" u LEFT JOIN identity.user_modules m ON m.user_id=u.id
    WHERE u.id=$1 AND u."emailVerified" AND (NOT coalesce(u.banned,false) OR u."banExpires" <= CURRENT_TIMESTAMP)
  `,
    [userId],
  );
  if (!user) return null;
  const grants = { ...noModules };
  for (const name of moduleNames)
    grants[name] = user.role === "admin" || user[name] === true;
  return { principal: { id: user.id, name: user.name }, grants, releaseAllowed: releaseAccess(user.id, user.role), widgetAdmin: user.role === "admin" };
}

export interface McpAuthorization {
  principal: Principal;
  scopes: string[];
  grants: ModuleGrants;
  releaseAllowed?: boolean;
  widgetAdmin?: boolean;
}
export async function authenticateMcp(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<McpAuthorization | null> {
  const token = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(
    request.headers.authorization || "",
  )?.[1];
  const row = token
    ? (
        await postgresConnection().query<{ user_id: string; scope: string }>(
          `
    SELECT g.user_id,g.scope FROM core.mcp_oauth_tokens t JOIN core.mcp_oauth_grants g ON g.id=t.grant_id
    WHERE t.hash=$1 AND t.kind='access' AND t.expires_at>CURRENT_TIMESTAMP AND g.expires_at>CURRENT_TIMESTAMP
      AND g.revoked_at IS NULL AND g.client_id=ANY($2)
  `,
          [tokenHash(token), acceptedClientIds],
        )
      ).rows[0]
    : undefined;
  if (!row) {
    reply
      .header(
        "WWW-Authenticate",
        `Bearer resource_metadata="${issuer}/.well-known/oauth-protected-resource/mcp"`,
      )
      .code(401)
      .send({ error: "invalid_token" });
    return null;
  }
  const user = await activeMcpUser(row.user_id);
  const scopes = row.scope.split(" ");
  if (
    !user ||
    !scopes.some((scope) => scopeEnabled(user.grants, scope as Scope, user.releaseAllowed, user.widgetAdmin))
  ) {
    reply
      .code(403)
      .send({ error: "Access to the connected modules is no longer enabled." });
    return null;
  }
  return { ...user, scopes };
}

async function issueTokens(grantId: string, scope: string, expiresAt: Date) {
  const access = secret(),
    refresh = secret(),
    now = Date.now();
  const accessExpiry = Math.min(now + 3_600_000, expiresAt.getTime());
  await postgresConnection().query(
    `
    INSERT INTO core.mcp_oauth_tokens (hash,grant_id,kind,expires_at)
    VALUES ($1,$2,'access',$3),($4,$2,'refresh',$5)
  `,
    [
      tokenHash(access),
      grantId,
      new Date(accessExpiry),
      tokenHash(refresh),
      expiresAt,
    ],
  );
  return {
    access_token: access,
    token_type: "Bearer",
    expires_in: Math.floor((accessExpiry - now) / 1000),
    refresh_token: refresh,
    scope,
  };
}

async function cleanup() {
  const client = postgresConnection();
  await client.query(
    "DELETE FROM core.mcp_oauth_consents WHERE expires_at<=CURRENT_TIMESTAMP",
  );
  await client.query(
    "DELETE FROM core.mcp_oauth_codes WHERE expires_at<=CURRENT_TIMESTAMP",
  );
  await client.query(
    "DELETE FROM core.mcp_oauth_grants WHERE expires_at<=CURRENT_TIMESTAMP",
  );
  await client.query(
    "DELETE FROM core.mcp_oauth_tokens WHERE kind='access' AND expires_at<=CURRENT_TIMESTAMP",
  );
}

export async function registerOAuth(app: FastifyInstance) {
  app.addContentTypeParser(
    "application/x-www-form-urlencoded",
    { parseAs: "string" },
    (_request, body, done) => {
      const fields: Record<string, string> = {};
      for (const [key, value] of new URLSearchParams(String(body))) {
        if (Object.hasOwn(fields, key))
          return done(new HttpError(400, "Duplicate parameter."));
        Object.defineProperty(fields, key, {
          value,
          enumerable: true,
          configurable: true,
        });
      }
      done(null, fields);
    },
  );
  const metadata = {
    resource,
    authorization_servers: [issuer],
    scopes_supported: scopes,
    bearer_methods_supported: ["header"],
    resource_name: "dacho.me",
  };
  app.get("/.well-known/oauth-protected-resource", async () => metadata);
  app.get("/.well-known/oauth-protected-resource/mcp", async () => metadata);
  app.get("/.well-known/oauth-authorization-server", async () => ({
    issuer,
    authorization_endpoint: `${issuer}/oauth/authorize`,
    token_endpoint: `${issuer}/oauth/token`,
    revocation_endpoint: `${issuer}/oauth/revoke`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256"],
    authorization_response_iss_parameter_supported: true,
    client_id_metadata_document_supported: true,
    scopes_supported: scopes,
  }));
  app.get("/oauth/authorize", async (request, reply) => {
    const query = params(request.query);
    const client = clients.get(query.client_id);
    if (!client || !client.redirects.includes(query.redirect_uri))
      return oauthError(
        reply,
        "invalid_request",
        "Unknown client or redirect URI.",
      );
    const authRequest: Authorization = {
      client_id: query.client_id,
      redirect_uri: query.redirect_uri,
      state: query.state || "",
      scope: query.scope || libraryScopes.join(" "),
      challenge: query.code_challenge,
    };
    if (
      query.response_type !== "code" ||
      query.code_challenge_method !== "S256" ||
      !/^[A-Za-z0-9_-]{43}$/.test(query.code_challenge || "") ||
      !validResource(query.resource, query.client_id)
    )
      return reply.redirect(
        callbackUrl(authRequest, {
          error: "invalid_request",
          error_description:
            "Authorization code, S256 PKCE, and the MCP resource are required.",
        }),
      );
    if (!validScopes(authRequest.scope))
      return reply.redirect(
        callbackUrl(authRequest, { error: "invalid_scope" }),
      );
    const session = await browserSession(request);
    if (!session)
      return reply.redirect(`/sign-in?next=${encodeURIComponent(request.url)}`);
    const userId = session.user.id;
    const user = await activeMcpUser(userId);
    if (!user)
      return reply.redirect(
        callbackUrl(authRequest, { error: "access_denied" }),
      );
    if (!query.scope) {
      const available = optionalScopes.filter((scope) =>
        scopeEnabled(user.grants, scope, user.releaseAllowed, user.widgetAdmin),
      );
      if (!scopeEnabled(user.grants, "files:read"))
        authRequest.scope =
          available.find((scope) => scope.endsWith(":read")) ?? "";
      authRequest.optional = available.filter(
        (scope) => !authRequest.scope.split(" ").includes(scope),
      );
    }
    if (
      (!authRequest.scope && !authRequest.optional?.length) ||
      !authRequest.scope
        .split(" ")
        .filter(Boolean)
        .every((scope) => scopeEnabled(user.grants, scope as Scope, user.releaseAllowed, user.widgetAdmin))
    )
      return reply.redirect(
        callbackUrl(authRequest, { error: "access_denied" }),
      );
    await cleanup();
    const consent = secret();
    await postgresConnection().query(
      "INSERT INTO core.mcp_oauth_consents (hash,user_id,request_json,expires_at) VALUES ($1,$2,$3,$4)",
      [
        tokenHash(consent),
        session.user.id,
        JSON.stringify(authRequest),
        new Date(Date.now() + 600_000),
      ],
    );
    const originalQuery = new URLSearchParams(query).toString();
    const retry = originalQuery.length <= 4096 ? escape(originalQuery) : "";
    const options = (authRequest.optional ?? [])
      .map(
        (scope) =>
          `<p><label><input type="checkbox" name="${scope}" value="yes"> ${scopeLabels[scope]}</label></p>`,
      )
      .join("");
    return html(
      reply,
      "Connect",
      `<h1>Connect ${client.name} to dacho.me</h1><p>Signed in as <strong>${escape(session.user.name)}</strong>.</p><p>Allow ${client.name} to:</p><ul>${authRequest.scope
        .split(" ")
        .filter(Boolean)
        .map((scope) => `<li>${scopeLabels[scope as Scope]}</li>`)
        .join(
          "",
        )}</ul><p>This connection lasts up to 30 days. You can revoke it in your account.</p><form method="post" action="/oauth/authorize"><input type="hidden" name="consent" value="${consent}"><input type="hidden" name="retry" value="${retry}">${options}<button name="decision" value="allow">Allow connection</button><button name="decision" value="deny">Cancel</button></form><p><small>Return address: ${escape(authRequest.redirect_uri)}</small></p>`,
    );
  });
  app.post("/oauth/authorize", async (request, reply) => {
    if (request.headers.origin !== issuer)
      throw new HttpError(403, "Invalid request origin.");
    const session = await browserSession(request);
    if (!session) throw new HttpError(401, "Sign in to continue.");
    const body = params(request.body);
    // A replacement session may approve only for the same signed-in account.
    const {
      rows: [pending],
    } = await postgresConnection().query<{ request_json: string }>(
      "DELETE FROM core.mcp_oauth_consents WHERE hash=$1 AND user_id=$2 AND expires_at>CURRENT_TIMESTAMP RETURNING request_json",
      [tokenHash(body.consent || ""), session.user.id],
    );
    const authRequest: Authorization | undefined =
      pending && JSON.parse(pending.request_json);
    if (
      !authRequest ||
      !clients
        .get(authRequest.client_id)
        ?.redirects.includes(authRequest.redirect_uri)
    ) {
      const retry = body.retry
        ? `<p><a href="/oauth/authorize?${escape(body.retry)}">Review connection again</a></p>`
        : "";
      return html(
        reply.code(400),
        "Connection expired",
        `<h1>Connection expired</h1><p>Start the connection again to approve access.</p>${retry}`,
      );
    }
    const granted = authRequest.scope.split(" ").filter(Boolean);
    for (const scope of authRequest.optional ??
      (authRequest.optionalNutrition ? nutritionScopes : []))
      if (body[scope] === "yes" && !granted.includes(scope))
        granted.push(scope);
    const scope = granted.join(" ");
    const user = await activeMcpUser(session.user.id);
    if (
      body.decision !== "allow" ||
      !granted.length ||
      !user ||
      !granted.every((value) => scopeEnabled(user.grants, value as Scope, user.releaseAllowed, user.widgetAdmin))
    )
      return completeConsent(reply, authRequest, { error: "access_denied" });
    const code = secret(),
      grantId = id(),
      now = Date.now();
    await inTransaction(postgresPool(), async (client) => {
      await client.query(
        "INSERT INTO core.mcp_oauth_grants (id,user_id,scope,created_at,expires_at,client_id) VALUES ($1,$2,$3,$4,$5,$6)",
        [
          grantId,
          session.user.id,
          scope,
          new Date(now),
          new Date(now + 30 * 86_400_000),
          authRequest.client_id,
        ],
      );
      await client.query(
        "INSERT INTO core.mcp_oauth_codes (hash,grant_id,redirect_uri,challenge,expires_at) VALUES ($1,$2,$3,$4,$5)",
        [
          tokenHash(code),
          grantId,
          authRequest.redirect_uri,
          authRequest.challenge,
          new Date(now + 60_000),
        ],
      );
    });
    return completeConsent(reply, authRequest, { code });
  });
  app.post("/oauth/token", async (request, reply) => {
    const body = params(request.body);
    if (!clients.has(body.client_id))
      return oauthError(reply, "invalid_client", "Unknown client.");
    if (!validResource(body.resource, body.client_id))
      return oauthError(
        reply,
        "invalid_target",
        "The MCP resource is required.",
      );
    await cleanup();
    const result = await inTransaction(postgresPool(), async (client) => {
      type Grant = {
        grant_id: string;
        scope: string;
        expires_at: Date;
        user_id: string;
      };
      const allowed = async (grant: Grant) => {
        const user = await activeMcpUser(grant.user_id);
        return (
          user &&
          grant.scope
            .split(" ")
            .some((scope) => scopeEnabled(user.grants, scope as Scope, user.releaseAllowed, user.widgetAdmin))
        );
      };
      if (body.grant_type === "authorization_code") {
        const {
          rows: [code],
        } = await client.query<
          Grant & { redirect_uri: string; challenge: string }
        >(
          `
          SELECT c.grant_id,c.redirect_uri,c.challenge,g.scope,g.expires_at,g.user_id FROM core.mcp_oauth_codes c
          JOIN core.mcp_oauth_grants g ON g.id=c.grant_id WHERE c.hash=$1 AND c.expires_at>CURRENT_TIMESTAMP
            AND g.expires_at>CURRENT_TIMESTAMP AND g.revoked_at IS NULL AND g.client_id=$2
          FOR UPDATE OF c,g
        `,
          [tokenHash(body.code || ""), body.client_id],
        );
        if (
          !code ||
          code.redirect_uri !== body.redirect_uri ||
          !/^[A-Za-z0-9._~-]{43,128}$/.test(body.code_verifier || "") ||
          !secureEqual(
            createHash("sha256").update(body.code_verifier).digest("base64url"),
            code.challenge,
          ) ||
          !(await allowed(code))
        )
          return null;
        await client.query("DELETE FROM core.mcp_oauth_codes WHERE hash=$1", [
          tokenHash(body.code),
        ]);
        return issueTokens(code.grant_id, code.scope, code.expires_at);
      }
      if (body.grant_type === "refresh_token") {
        const {
          rows: [token],
        } = await client.query<Grant & { used_at: Date | null }>(
          `
          SELECT t.grant_id,t.used_at,g.scope,g.expires_at,g.user_id FROM core.mcp_oauth_tokens t
          JOIN core.mcp_oauth_grants g ON g.id=t.grant_id WHERE t.hash=$1 AND t.kind='refresh'
            AND t.expires_at>CURRENT_TIMESTAMP AND g.expires_at>CURRENT_TIMESTAMP AND g.revoked_at IS NULL AND g.client_id=$2
          FOR UPDATE OF t,g
        `,
          [tokenHash(body.refresh_token || ""), body.client_id],
        );
        if (!token) return null;
        if (token.used_at) {
          await client.query(
            "UPDATE core.mcp_oauth_grants SET revoked_at=CURRENT_TIMESTAMP WHERE id=$1",
            [token.grant_id],
          );
          return null;
        }
        if (
          !(await allowed(token)) ||
          (body.scope && body.scope !== token.scope)
        )
          return null;
        await client.query(
          "UPDATE core.mcp_oauth_tokens SET used_at=CURRENT_TIMESTAMP WHERE hash=$1",
          [tokenHash(body.refresh_token)],
        );
        return issueTokens(token.grant_id, token.scope, token.expires_at);
      }
      return null;
    });
    if (!["authorization_code", "refresh_token"].includes(body.grant_type))
      return oauthError(
        reply,
        "unsupported_grant_type",
        "Unsupported grant type.",
      );
    return (
      result ||
      oauthError(
        reply,
        "invalid_grant",
        "The grant is invalid, expired, or already used.",
      )
    );
  });
  app.post("/oauth/revoke", async (request, reply) => {
    const body = params(request.body);
    if (!clients.has(body.client_id))
      return oauthError(reply, "invalid_client", "Unknown client.");
    await postgresConnection().query(
      "UPDATE core.mcp_oauth_grants SET revoked_at=CURRENT_TIMESTAMP WHERE client_id=$1 AND id IN (SELECT grant_id FROM core.mcp_oauth_tokens WHERE hash=$2)",
      [body.client_id, tokenHash(body.token || "")],
    );
    return reply.code(200).send({});
  });
  app.get("/oauth/connections", async (request, reply) => {
    const session = await browserSession(request);
    if (!session) return reply.redirect("/sign-in?next=/oauth/connections");
    await cleanup();
    const { rows: connections } = await postgresConnection().query<{
      id: string;
      client_id: string;
      scope: string;
      created_at: Date;
      expires_at: Date;
    }>(
      "SELECT id,client_id,scope,created_at,expires_at FROM core.mcp_oauth_grants WHERE user_id=$1 AND revoked_at IS NULL AND client_id=ANY($2) ORDER BY created_at DESC",
      [session.user.id, acceptedClientIds],
    );
    const cards = connections
      .map((grant) => {
        const client = clients.get(grant.client_id)?.name || "AI assistant";
        const groups = connectionPermissions(grant.scope);
        const count = groups.reduce(
          (sum, group) => sum + group.scopes.length,
          0,
        );
        const day = (value: Date) => new Date(value).toISOString().slice(0, 10);
        return `<article class="app-card"><header class="app-heading"><span class="app-mark" aria-hidden="true">${client === "Claude" ? "C" : "AI"}</span><div><h2>${escape(client)}</h2><small>MCP authorization</small></div><span class="state">Active</span></header>
        <dl class="meta"><div><dt>Connected</dt><dd>${day(grant.created_at)}</dd></div><div><dt>Expires</dt><dd>${day(grant.expires_at)}</dd></div><div><dt>Permissions</dt><dd>${count} granted</dd></div></dl>
        <details><summary>View granted permissions (${count})</summary><div class="permission-list">${groups.map((group) => `<div class="permission-group"><h3>${escape(group.name)}</h3><ul>${group.scopes.map((scope) => `<li>${escape(scopeLabels[scope])}</li>`).join("")}</ul></div>`).join("")}</div></details>
        <footer class="card-footer"><small>Revoking access disconnects this authorization. It does not delete your tracked data.</small><form method="post" action="/oauth/connections/revoke"><input type="hidden" name="id" value="${escape(grant.id)}"><button>Revoke connection</button></form></footer></article>`;
      })
      .join("");
    return html(
      reply,
      "Connected apps",
      `<a class="back" href="/more?settings=integrations"><span aria-hidden="true">← </span>Back to integrations</a><h1>Connected apps</h1><p class="intro">Manage AI assistant access to your dacho.me account. Review each authorization and revoke it when no longer needed.</p><p><strong>${connections.length}</strong> active ${connections.length === 1 ? "connection" : "connections"}</p>${cards || '<article class="app-card"><h2>No active connections</h2><p class="intro">Connect dacho.me from a supported AI assistant to grant access.</p></article>'}`,
      "",
      true,
    );
  });
  app.post("/oauth/connections/revoke", async (request, reply) => {
    if (request.headers.origin !== issuer)
      throw new HttpError(403, "Invalid request origin.");
    const session = await browserSession(request);
    if (!session) throw new HttpError(401, "Sign in to continue.");
    const body = params(request.body);
    await postgresConnection().query(
      "UPDATE core.mcp_oauth_grants SET revoked_at=CURRENT_TIMESTAMP WHERE id=$1 AND user_id=$2",
      [body.id || "", session.user.id],
    );
    return reply.redirect("/oauth/connections", 303);
  });
}
