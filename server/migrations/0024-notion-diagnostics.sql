ALTER TABLE core.notion_connections
 ADD COLUMN command_retention_read_days integer CHECK(command_retention_read_days BETWEEN 1 AND 365),
 ADD COLUMN command_retention_write_days integer CHECK(command_retention_write_days BETWEEN 1 AND 365),
 ADD COLUMN command_retention_error_days integer CHECK(command_retention_error_days BETWEEN 1 AND 365),
 ADD COLUMN command_cleanup_next_at timestamptz NOT NULL DEFAULT now(),
 ADD COLUMN command_last_poll_at timestamptz,
 ADD COLUMN command_last_webhook_at timestamptz,
 ADD COLUMN command_rate_limits bigint NOT NULL DEFAULT 0;
CREATE TABLE core.notion_command_attempts (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 user_id text NOT NULL REFERENCES core.notion_connections(user_id) ON DELETE CASCADE,
 source_id text NOT NULL,page_id text NOT NULL,request_id uuid,action text,
 args_hash text NOT NULL,result_hash text,
 trigger text NOT NULL CHECK(trigger IN ('Webhook','Polling','Manual')),
 started_at timestamptz NOT NULL,execution_ms integer NOT NULL CHECK(execution_ms>=0),
 read_only boolean,replay boolean NOT NULL DEFAULT false,
 status text NOT NULL CHECK(status IN ('Success','Partial','Error','Transport error')),
 error_code integer,result_bytes integer,ack_ms integer,acknowledged_at timestamptz,trashed_at timestamptz
);
CREATE INDEX notion_attempt_recent ON core.notion_command_attempts(user_id,started_at DESC);
CREATE INDEX notion_attempt_page ON core.notion_command_attempts(user_id,source_id,page_id,id DESC);
