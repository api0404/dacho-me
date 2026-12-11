-- Keep only the identities needed for an explicit, one-time remote cleanup.
CREATE TABLE core.notion_retired_databases (
  user_id text NOT NULL REFERENCES core.notion_connections(user_id) ON DELETE CASCADE,
  kind text NOT NULL,
  namespace uuid NOT NULL UNIQUE,
  database_id text UNIQUE,
  source_id text UNIQUE,
  PRIMARY KEY(user_id,kind)
);
INSERT INTO core.notion_retired_databases(user_id,kind,namespace,database_id,source_id)
SELECT user_id,kind,namespace,database_id,source_id FROM core.notion_projections;
-- Keep both tables through this release's rollback window. The new
-- application has no projection runtime. Drop the tables in a later migration
-- once the previous release is no longer a rollback target.
