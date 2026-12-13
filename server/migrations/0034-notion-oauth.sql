-- OAuth authorizations coexist with existing manually provisioned connections.
ALTER TABLE core.notion_connections
  ADD COLUMN oauth_refresh_sealed text,
  ADD COLUMN oauth_workspace_id text,
  ADD COLUMN oauth_bot_id text,
  ADD CONSTRAINT notion_oauth_credentials_complete CHECK (
    (oauth_refresh_sealed IS NULL AND oauth_workspace_id IS NULL AND oauth_bot_id IS NULL)
    OR (oauth_refresh_sealed IS NOT NULL AND oauth_workspace_id IS NOT NULL AND oauth_bot_id IS NOT NULL)
  );
CREATE UNIQUE INDEX notion_oauth_bot_unique ON core.notion_connections (oauth_bot_id)
  WHERE oauth_bot_id IS NOT NULL;
CREATE INDEX notion_oauth_workspace_inbox ON core.notion_connections (oauth_workspace_id, command_source_id)
  WHERE oauth_workspace_id IS NOT NULL;

CREATE TABLE core.notion_oauth_attempts (
  user_id text PRIMARY KEY REFERENCES identity."user"(id) ON DELETE CASCADE,
  state_hash text NOT NULL UNIQUE,
  session_hash text NOT NULL,
  connection_fingerprint text,
  enable_commands boolean NOT NULL DEFAULT false,
  expires_at timestamptz NOT NULL
);
