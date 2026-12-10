ALTER TABLE core.notion_projections ADD COLUMN automatic boolean NOT NULL DEFAULT false,
  ADD COLUMN next_sync_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN failures integer NOT NULL DEFAULT 0;
CREATE INDEX notion_projection_due ON core.notion_projections(next_sync_at) WHERE automatic AND source_id IS NOT NULL;
ALTER TABLE core.notion_connections ADD COLUMN command_source_id text UNIQUE,
  ADD COLUMN command_database_id text UNIQUE,
  ADD COLUMN command_pending boolean NOT NULL DEFAULT false,
  ADD COLUMN command_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN command_next_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN command_error text,
  ADD COLUMN command_namespace uuid UNIQUE;
ALTER TABLE core.notion_projections ADD COLUMN rolling_days integer CHECK (rolling_days BETWEEN 1 AND 366),
  ADD COLUMN cleanup_pending boolean NOT NULL DEFAULT false;
