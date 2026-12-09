CREATE SCHEMA core;

CREATE TABLE core.mcp_oauth_grants (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES identity."user" (id) ON DELETE CASCADE,
  scope text NOT NULL,
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  client_id text
);

CREATE TABLE core.mcp_oauth_codes (
  hash text PRIMARY KEY,
  grant_id text NOT NULL REFERENCES core.mcp_oauth_grants (id) ON DELETE CASCADE,
  redirect_uri text NOT NULL,
  challenge text NOT NULL,
  expires_at timestamptz NOT NULL
);

CREATE TABLE core.mcp_oauth_tokens (
  hash text PRIMARY KEY,
  grant_id text NOT NULL REFERENCES core.mcp_oauth_grants (id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('access', 'refresh')),
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);

CREATE TABLE core.mcp_oauth_consents (
  hash text PRIMARY KEY,
  user_id text NOT NULL REFERENCES identity."user" (id) ON DELETE CASCADE,
  request_json text NOT NULL,
  expires_at timestamptz NOT NULL
);

CREATE INDEX mcp_oauth_grants_user ON core.mcp_oauth_grants (user_id);
CREATE INDEX mcp_oauth_grants_expires ON core.mcp_oauth_grants (expires_at);
CREATE INDEX mcp_oauth_codes_grant ON core.mcp_oauth_codes (grant_id);
CREATE INDEX mcp_oauth_codes_expires ON core.mcp_oauth_codes (expires_at);
CREATE INDEX mcp_oauth_tokens_grant ON core.mcp_oauth_tokens (grant_id);
CREATE INDEX mcp_oauth_tokens_expires ON core.mcp_oauth_tokens (expires_at) WHERE kind = 'access';
CREATE INDEX mcp_oauth_consents_expires ON core.mcp_oauth_consents (expires_at);
