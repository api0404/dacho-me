ALTER TABLE core.notion_command_attempts ADD COLUMN server_version text, ADD COLUMN cleanup_checked_at timestamptz;
CREATE TABLE core.notion_native_attempts (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 user_id text NOT NULL REFERENCES core.notion_connections(user_id) ON DELETE CASCADE,
 action text NOT NULL, started_at timestamptz NOT NULL, execution_ms integer NOT NULL CHECK(execution_ms>=0),
 status text NOT NULL CHECK(status IN ('Success','Partial','Error')),
 server_version text
);
CREATE INDEX notion_native_recent ON core.notion_native_attempts(user_id,started_at DESC);
