import { createHash, randomBytes } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { standaloneStyle } from "../../shared/standalone-style.js";
import { db } from "../../shared/database.js";
import { HttpError } from "../../shared/errors.js";
import { id, secureEqual, tokenHash } from "../../shared/security.js";
import type { Principal, Session } from "../../shared/types.js";
import { sessionFor } from "../identity/auth.js";
import { modulesFor } from "../identity/modules.js";

export const issuer = "https://app.dacho.me";
export const resource = `${issuer}/mcp`;
export const clientId = "dacho-chatgpt";
export const chatgptMetadataClientId = "https://chatgpt.com/oauth/client.json";
const chatgptCallback = "https://chatgpt.com/connector_platform_oauth_redirect";
export const claudeClientId = "https://claude.ai/oauth/mcp-oauth-client-metadata";
const libraryScopes = ["files:read", "collections:read", "links:write"] as const;
const nutritionScopes = ["nutrition:read", "nutrition:write"] as const;
const additionalScopes = ["body:read", "body:write", "body:media-write", "training:media-write", "training:read", "training:sync", "activity:read",
  "goals:read", "goals:write", "files:content", "collections:write", "links:read", "sharing:write", "places:summary"] as const;
const optionalScopes = [...nutritionScopes, ...additionalScopes];
export const scopes = [...libraryScopes, ...optionalScopes] as const;
export type Scope = typeof scopes[number];
const scopeLabels: Record<Scope, string> = {
  "places:summary": "Read private Places time and mobility summaries and zone names. Allows your AI client to receive these aggregates.",
  "files:read": "Search your files and read their names, metadata, and existing links",
  "collections:read": "Browse your collections and their file metadata",
  "links:write": "Create public short links to URLs you provide",
  "nutrition:read": "Read food profiles, nutrition logs, and intake targets",
  "nutrition:write": "Create or edit foods, update nutrition targets, and log, correct, or remove nutrition entries",
  "body:read": "Read weight, body measurements and weight targets",
  "body:media-write": "Attach Library photos and edit progress photo metadata",
  "training:media-write": "Attach Library recordings and analyses and edit training media metadata",
  "body:write": "Log, correct or remove body measurements",
  "training:read": "Read workouts, exercise performance and training plans",
  "training:sync": "Start Boostcamp imports and read their results",
  "activity:read": "Read step counts and activity sync status",
  "goals:read": "Read goals, milestones and their supporting weight and training records",
  "goals:write": "Create, change or remove goals and milestones using supporting performance data",
  "files:content": "Read the contents of supported files you own, including private files",
  "collections:write": "Create and organize your collections",
  "links:read": "List your short links and their destinations",
  "sharing:write": "Change file and collection sharing and disable short links",
};
const chatgptRedirects = (process.env.MCP_CHATGPT_REDIRECT_URIS || chatgptCallback)
  .split(",").map((value) => value.trim());
for (const value of chatgptRedirects) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.hash)
    throw new Error("MCP_CHATGPT_REDIRECT_URIS must contain exact HTTPS callback URLs.");
}
// Pin the published client identities and callbacks without fetching client-provided URLs.
const clients = new Map([
  [clientId, { name: "ChatGPT", redirects: chatgptRedirects }],
  [chatgptMetadataClientId, { name: "ChatGPT", redirects: [chatgptCallback] }],
  [claudeClientId, { name: "Claude", redirects: ["https://claude.ai/api/mcp/auth_callback"] }],
]);
const acceptedClientIds = [...clients.keys()];
const clientPlaceholders = acceptedClientIds.map(() => "?").join(",");
const validResource = (value: string | undefined, client: string) =>
  value === resource || (value === undefined && client === claudeClientId);
const secret = () => randomBytes(32).toString("base64url");
const escape = (value: string) => value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
const page = (title: string, body: string, head = "") => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex"><title>${title}</title>${head}<style>${standaloneStyle}main{max-width:640px;margin:8vh auto;padding:24px}h1{line-height:1.2}button{margin:12px 8px 12px 0}li{margin:12px 0}small{color:var(--muted);overflow-wrap:anywhere}section{border-top:1px solid var(--line);padding:16px 0}</style></head><body><main>${body}</main></body></html>`;
function html(reply: FastifyReply, title: string, body: string, head = "") {
  return reply.header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'")
    .header("Referrer-Policy", "same-origin").header("X-Content-Type-Options", "nosniff")
    .type("text/html; charset=utf-8").send(page(title, body, head));
}
function params(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new HttpError(400, "Invalid parameters.");
  const result: Record<string, string> = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item !== "string" || item.length > 4096) throw new HttpError(400, "Invalid parameters.");
    result[key] = item;
  }
  return result;
}
function validScopes(value: string): boolean {
  const requested = value.split(" ");
  return requested.length > 0 && requested.every((scope) => scopes.includes(scope as Scope));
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
  for (const [key, value] of Object.entries({ ...values, state: request.state, iss: issuer })) url.searchParams.set(key, value);
  return url.href;
}
function completeConsent(reply: FastifyReply, request: Authorization, values: Record<string, string>) {
  const url = escape(callbackUrl(request, values));
  // Some browsers apply form-action to redirects from a POST. Return a
  // document first so the cross-origin callback is a separate navigation.
  const label = clients.get(request.client_id)!.name;
  return html(reply, `Continue to ${label}`, `<h1>Continue to ${label}</h1><p><a href="${url}" rel="noreferrer">Return to ${label}</a></p>`,
    `<meta http-equiv="refresh" content="0;url=${url}">`);
}
function oauthError(reply: FastifyReply, error: string, description: string, status = 400) {
  return reply.code(status).send({ error, error_description: description });
}
async function browserSession(request: FastifyRequest): Promise<Session | null> {
  if (request.headers["x-api-key"] || request.headers.authorization) return null;
  return sessionFor(request);
}
export function scopeEnabled(userId: string, scope: Scope) {
  const grants = modulesFor(userId);
  if (scope === "places:summary") return grants.places;
  if (scope === "body:media-write") return grants.files && grants.weight;
  if (scope === "training:media-write") return grants.files && grants.boostcamp;
  if (scope.startsWith("nutrition:")) return grants.nutrition;
  if (scope.startsWith("body:")) return grants.weight;
  if (scope.startsWith("training:") || scope.startsWith("activity:")) return grants.boostcamp;
  if (scope.startsWith("goals:")) return grants.weight || grants.boostcamp;
  return scopes.includes(scope) && grants.files;
}
function activeUser(userId: string, scope: string) {
  const user = db.prepare<unknown[], { id: string; name: string; banned: number | null; emailVerified: number }>(
    "SELECT id,name,banned,emailVerified FROM user WHERE id=?",
  ).get(userId);
  return user && !user.banned && user.emailVerified && scope.split(" ").some(value => scopeEnabled(userId, value as Scope)) ? user : null;
}
export interface McpAuthorization { principal: Principal; scopes: string[] }
export function authenticateMcp(request: FastifyRequest, reply: FastifyReply): McpAuthorization | null {
  const token = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(request.headers.authorization || "")?.[1];
  const row = token ? db.prepare<unknown[], { user_id: string; scope: string }>(`
    SELECT g.user_id,g.scope FROM mcp_oauth_tokens t JOIN mcp_oauth_grants g ON g.id=t.grant_id
    WHERE t.hash=? AND t.kind='access' AND t.expires_at>? AND g.expires_at>? AND g.revoked_at IS NULL AND g.client_id IN (${clientPlaceholders})
  `).get(tokenHash(token), Date.now(), Date.now(), ...acceptedClientIds) : undefined;
  if (!row) {
    reply.header("WWW-Authenticate", `Bearer resource_metadata="${issuer}/.well-known/oauth-protected-resource/mcp"`)
      .code(401).send({ error: "invalid_token" });
    return null;
  }
  const user = activeUser(row.user_id, row.scope);
  if (!user) {
    reply.code(403).send({ error: "Access to the connected modules is no longer enabled." });
    return null;
  }
  return { principal: { id: user.id, name: user.name }, scopes: row.scope.split(" ") };
}
function issueTokens(grantId: string, scope: string, expiresAt: number) {
  const access = secret(), refresh = secret(), now = Date.now();
  const accessExpiry = Math.min(now + 60 * 60 * 1000, expiresAt);
  const insert = db.prepare("INSERT INTO mcp_oauth_tokens (hash,grant_id,kind,expires_at) VALUES (?,?,?,?)");
  insert.run(tokenHash(access), grantId, "access", accessExpiry);
  insert.run(tokenHash(refresh), grantId, "refresh", expiresAt);
  return { access_token: access, token_type: "Bearer", expires_in: Math.floor((accessExpiry - now) / 1000), refresh_token: refresh, scope };
}
function cleanup() {
  const now = Date.now();
  db.prepare("DELETE FROM mcp_oauth_consents WHERE expires_at<=?").run(now);
  db.prepare("DELETE FROM mcp_oauth_codes WHERE expires_at<=?").run(now);
  db.prepare("DELETE FROM mcp_oauth_grants WHERE expires_at<=?").run(now);
  db.prepare("DELETE FROM mcp_oauth_tokens WHERE kind='access' AND expires_at<=?").run(now);
}

export async function registerOAuth(app: FastifyInstance) {
  app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, (_request, body, done) => {
    const fields: Record<string, string> = {};
    for (const [key, value] of new URLSearchParams(String(body))) {
      if (Object.hasOwn(fields, key)) return done(new HttpError(400, "Duplicate parameter."));
      Object.defineProperty(fields, key, { value, enumerable: true, configurable: true });
    }
    done(null, fields);
  });
  const metadata = {
    resource, authorization_servers: [issuer], scopes_supported: scopes,
    bearer_methods_supported: ["header"], resource_name: "dacho.me",
  };
  app.get("/.well-known/oauth-protected-resource", async () => metadata);
  app.get("/.well-known/oauth-protected-resource/mcp", async () => metadata);
  app.get("/.well-known/oauth-authorization-server", async () => ({
    issuer, authorization_endpoint: `${issuer}/oauth/authorize`, token_endpoint: `${issuer}/oauth/token`,
    revocation_endpoint: `${issuer}/oauth/revoke`, response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"], token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"], code_challenge_methods_supported: ["S256"],
    authorization_response_iss_parameter_supported: true, client_id_metadata_document_supported: true, scopes_supported: scopes,
  }));
  app.get("/oauth/authorize", async (request, reply) => {
    const query = params(request.query);
    const client = clients.get(query.client_id);
    if (!client || !client.redirects.includes(query.redirect_uri))
      return oauthError(reply, "invalid_request", "Unknown client or redirect URI.");
    const authRequest: Authorization = { client_id: query.client_id, redirect_uri: query.redirect_uri, state: query.state || "", scope: query.scope || libraryScopes.join(" "), challenge: query.code_challenge };
    if (query.response_type !== "code" || query.code_challenge_method !== "S256" || !/^[A-Za-z0-9_-]{43}$/.test(query.code_challenge || "") || !validResource(query.resource, query.client_id))
      return reply.redirect(callbackUrl(authRequest, { error: "invalid_request", error_description: "Authorization code, S256 PKCE, and the MCP resource are required." }));
    if (!validScopes(authRequest.scope)) return reply.redirect(callbackUrl(authRequest, { error: "invalid_scope" }));
    const session = await browserSession(request);
    if (!session) return reply.redirect(`/sign-in?next=${encodeURIComponent(request.url)}`);
    const userId = session.user.id;
    if (!query.scope) {
      const available = optionalScopes.filter(scope => scopeEnabled(userId, scope));
      if (!scopeEnabled(userId, "files:read"))
        authRequest.scope = available.find(scope => scope.endsWith(":read")) ?? "";
      authRequest.optional = available.filter(scope => !authRequest.scope.split(" ").includes(scope));
    }
    if (!activeUser(userId, authRequest.scope || authRequest.optional?.join(" ") || "") ||
        !authRequest.scope.split(" ").filter(Boolean).every(scope => scopeEnabled(userId, scope as Scope)))
      return reply.redirect(callbackUrl(authRequest, { error: "access_denied" }));
    cleanup();
    const consent = secret();
    db.prepare("INSERT INTO mcp_oauth_consents (hash,user_id,request_json,expires_at) VALUES (?,?,?,?)")
      .run(tokenHash(consent), session.user.id, JSON.stringify(authRequest), Date.now() + 10 * 60 * 1000);
    const originalQuery = new URLSearchParams(query).toString();
    const retry = originalQuery.length <= 4096 ? escape(originalQuery) : "";
    const options = (authRequest.optional ?? []).map(scope =>
      `<p><label><input type="checkbox" name="${scope}" value="yes"> ${scopeLabels[scope]}</label></p>`).join("");
    return html(reply, "Connect", `<h1>Connect ${client.name} to dacho.me</h1><p>Signed in as <strong>${escape(session.user.name)}</strong>.</p><p>Allow ${client.name} to:</p><ul>${authRequest.scope.split(" ").filter(Boolean).map((scope) => `<li>${scopeLabels[scope as Scope]}</li>`).join("")}</ul><p>This connection lasts up to 30 days. You can revoke it in your account.</p><form method="post" action="/oauth/authorize"><input type="hidden" name="consent" value="${consent}"><input type="hidden" name="retry" value="${retry}">${options}<button name="decision" value="allow">Allow connection</button><button name="decision" value="deny">Cancel</button></form><p><small>Return address: ${escape(authRequest.redirect_uri)}</small></p>`);
  });
  app.post("/oauth/authorize", async (request, reply) => {
    if (request.headers.origin !== issuer) throw new HttpError(403, "Invalid request origin.");
    const session = await browserSession(request);
    if (!session) throw new HttpError(401, "Sign in to continue.");
    const body = params(request.body);
    // A replacement session may approve only for the same signed-in account.
    const pending = db.prepare<unknown[], { request_json: string }>(
      "DELETE FROM mcp_oauth_consents WHERE hash=? AND user_id=? AND expires_at>? RETURNING request_json",
    ).get(tokenHash(body.consent || ""), session.user.id, Date.now());
    const authRequest: Authorization | undefined = pending && JSON.parse(pending.request_json);
    if (!authRequest || !clients.get(authRequest.client_id)?.redirects.includes(authRequest.redirect_uri)) {
      const retry = body.retry ? `<p><a href="/oauth/authorize?${escape(body.retry)}">Review connection again</a></p>` : "";
      return html(reply.code(400), "Connection expired", `<h1>Connection expired</h1><p>Start the connection again to approve access.</p>${retry}`);
    }
    const granted = authRequest.scope.split(" ").filter(Boolean);
    for (const scope of authRequest.optional ?? (authRequest.optionalNutrition ? nutritionScopes : []))
      if (body[scope] === "yes" && !granted.includes(scope)) granted.push(scope);
    const scope = granted.join(" ");
    if (body.decision !== "allow" || !activeUser(session.user.id, scope) ||
        !granted.every(value => scopeEnabled(session.user.id, value as Scope)))
      return completeConsent(reply, authRequest, { error: "access_denied" });
    const code = secret(), grantId = id(), now = Date.now();
    db.transaction(() => {
      db.prepare("INSERT INTO mcp_oauth_grants (id,user_id,scope,created_at,expires_at,client_id) VALUES (?,?,?,?,?,?)")
        .run(grantId, session.user.id, scope, now, now + 30 * 24 * 60 * 60 * 1000, authRequest.client_id);
      db.prepare("INSERT INTO mcp_oauth_codes (hash,grant_id,redirect_uri,challenge,expires_at) VALUES (?,?,?,?,?)")
        .run(tokenHash(code), grantId, authRequest.redirect_uri, authRequest.challenge, now + 60 * 1000);
    })();
    return completeConsent(reply, authRequest, { code });
  });
  app.post("/oauth/token", async (request, reply) => {
    const body = params(request.body);
    if (!clients.has(body.client_id)) return oauthError(reply, "invalid_client", "Unknown client.");
    if (!validResource(body.resource, body.client_id)) return oauthError(reply, "invalid_target", "The MCP resource is required.");
    cleanup();
    const result = db.transaction(() => {
      const now = Date.now();
      if (body.grant_type === "authorization_code") {
        const code = db.prepare<unknown[], { grant_id: string; redirect_uri: string; challenge: string; scope: string; expires_at: number; user_id: string }>(`
          SELECT c.grant_id,c.redirect_uri,c.challenge,g.scope,g.expires_at,g.user_id FROM mcp_oauth_codes c
          JOIN mcp_oauth_grants g ON g.id=c.grant_id WHERE c.hash=? AND c.expires_at>? AND g.expires_at>? AND g.revoked_at IS NULL AND g.client_id=?
        `).get(tokenHash(body.code || ""), now, now, body.client_id);
        if (!code || code.redirect_uri !== body.redirect_uri || !/^[A-Za-z0-9._~-]{43,128}$/.test(body.code_verifier || "") ||
          !secureEqual(createHash("sha256").update(body.code_verifier).digest("base64url"), code.challenge) || !activeUser(code.user_id, code.scope)) return null;
        db.prepare("DELETE FROM mcp_oauth_codes WHERE hash=?").run(tokenHash(body.code));
        return issueTokens(code.grant_id, code.scope, code.expires_at);
      }
      if (body.grant_type === "refresh_token") {
        const token = db.prepare<unknown[], { grant_id: string; scope: string; expires_at: number; user_id: string; used_at: number | null }>(`
          SELECT t.grant_id,t.used_at,g.scope,g.expires_at,g.user_id FROM mcp_oauth_tokens t
          JOIN mcp_oauth_grants g ON g.id=t.grant_id WHERE t.hash=? AND t.kind='refresh' AND t.expires_at>? AND g.expires_at>? AND g.revoked_at IS NULL AND g.client_id=?
        `).get(tokenHash(body.refresh_token || ""), now, now, body.client_id);
        if (!token) return null;
        if (token.used_at) {
          db.prepare("UPDATE mcp_oauth_grants SET revoked_at=? WHERE id=?").run(now, token.grant_id);
          return null;
        }
        if (!activeUser(token.user_id, token.scope) || (body.scope && body.scope !== token.scope)) return null;
        db.prepare("UPDATE mcp_oauth_tokens SET used_at=? WHERE hash=?").run(now, tokenHash(body.refresh_token));
        return issueTokens(token.grant_id, token.scope, token.expires_at);
      }
      return null;
    })();
    if (!["authorization_code", "refresh_token"].includes(body.grant_type)) return oauthError(reply, "unsupported_grant_type", "Unsupported grant type.");
    return result || oauthError(reply, "invalid_grant", "The grant is invalid, expired, or already used.");
  });
  app.post("/oauth/revoke", async (request, reply) => {
    const body = params(request.body);
    if (!clients.has(body.client_id)) return oauthError(reply, "invalid_client", "Unknown client.");
    db.prepare("UPDATE mcp_oauth_grants SET revoked_at=? WHERE client_id=? AND id IN (SELECT grant_id FROM mcp_oauth_tokens WHERE hash=?)")
      .run(Date.now(), body.client_id, tokenHash(body.token || ""));
    return reply.code(200).send({});
  });
  app.get("/oauth/connections", async (request, reply) => {
    const session = await browserSession(request);
    if (!session) return reply.redirect("/sign-in?next=/oauth/connections");
    cleanup();
    const connections = db.prepare<unknown[], { id: string; client_id: string; scope: string; created_at: number; expires_at: number }>(
      `SELECT id,client_id,scope,created_at,expires_at FROM mcp_oauth_grants WHERE user_id=? AND revoked_at IS NULL AND client_id IN (${clientPlaceholders}) ORDER BY created_at DESC`,
    ).all(session.user.id, ...acceptedClientIds);
    return html(reply, "Connections", `<h1>Connected apps</h1><p><a href="/account">Back to account</a></p>${connections.length ? connections.map((grant) => `<section><h2>${clients.get(grant.client_id)?.name}</h2><p>${grant.scope.split(" ").map((scope) => scopeLabels[scope as Scope]).join("<br>")}</p><small>Connected ${new Date(grant.created_at).toISOString().slice(0, 10)} · expires ${new Date(grant.expires_at).toISOString().slice(0, 10)}</small><form method="post" action="/oauth/connections/revoke"><input type="hidden" name="id" value="${escape(grant.id)}"><button>Revoke connection</button></form></section>`).join("") : "<p>No active connections.</p>"}`);
  });
  app.post("/oauth/connections/revoke", async (request, reply) => {
    if (request.headers.origin !== issuer) throw new HttpError(403, "Invalid request origin.");
    const session = await browserSession(request);
    if (!session) throw new HttpError(401, "Sign in to continue.");
    const body = params(request.body);
    db.prepare("UPDATE mcp_oauth_grants SET revoked_at=? WHERE id=? AND user_id=?")
      .run(Date.now(), body.id || "", session.user.id);
    return reply.redirect("/oauth/connections", 303);
  });
}
