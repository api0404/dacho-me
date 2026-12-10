import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { browser, host, origin } from "./accounts.mjs";

export const resource = origin + "/mcp";
export const clientId = "dacho-chatgpt";
export const redirect = "https://chatgpt.com/connector_platform_oauth_redirect";
export const claudeClient = "https://claude.ai/oauth/mcp-oauth-client-metadata";

export function oauth(app) {
  function form(url, params, headers = { host }) {
    return app.inject({ method: "POST", url, headers: { ...headers, "content-type": "application/x-www-form-urlencoded" },
      payload: new URLSearchParams(params).toString() });
  }
  function authorize(query, headers = browser) {
    return app.inject({ method: "GET", url: "/oauth/authorize?" + new URLSearchParams(query), headers });
  }
  function authorization(scope) {
    const verifier = randomBytes(32).toString("base64url");
    const query = { client_id: clientId, redirect_uri: redirect, resource, response_type: "code",
      code_challenge_method: "S256", code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      scope, state: "disposable-fixture" };
    return { query, verifier };
  }
  async function consent(query, headers) {
    const response = await authorize(query, headers);
    assert.equal(response.statusCode, 200, response.body);
    const token = /name="consent" value="([^"]+)"/.exec(response.body)?.[1];
    assert.ok(token);
    return token;
  }
  async function approve(token, headers) {
    const response = await form("/oauth/authorize", { consent: token, decision: "allow" }, headers);
    assert.equal(response.statusCode, 200, response.body);
    const code = /[?&](?:amp;)?code=([A-Za-z0-9_-]+)/.exec(response.body)?.[1];
    assert.ok(code);
    assert.match(response.body, /state=disposable-fixture/);
    return code;
  }
  function exchange(code, verifier) {
    return { client_id: clientId, redirect_uri: redirect, resource, grant_type: "authorization_code", code, code_verifier: verifier };
  }
  async function connect(headers, scope) {
    const { query, verifier } = authorization(scope);
    const code = await approve(await consent(query, headers), headers);
    const token = await form("/oauth/token", exchange(code, verifier));
    assert.equal(token.statusCode, 200, token.body);
    return token.json();
  }
  return { form, authorize, authorization, consent, approve, exchange, connect };
}

export function rpc(app, token, method, params = {}, headers = { host }) {
  return app.inject({ method: "POST", url: "/mcp",
    headers: { ...headers, ...(token && { authorization: "Bearer " + token }), accept: "application/json, text/event-stream" },
    payload: { jsonrpc: "2.0", id: 1, method, params },
  });
}

export async function sdkClient(app, token) {
  const client = new Client({ name: "dacho-postgres-fixture", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(resource), {
    requestInit: { headers: { authorization: "Bearer " + token } },
    fetch: async (url, init) => {
      const request = new Request(url, init);
      const response = await app.inject({
        method: request.method, url: new URL(request.url).pathname,
        headers: { host, ...Object.fromEntries(request.headers) },
        ...(request.body && { payload: Buffer.from(await request.arrayBuffer()) }),
      });
      return new Response(response.statusCode === 204 ? null : response.rawPayload,
        { status: response.statusCode, headers: response.headers });
    },
  });
  await client.connect(transport);
  return client;
}
