-- NULL scopes identify pre-migration connections only; the application binds
-- new inboxes and all saved policies to their canonical data source.
ALTER TABLE core.notion_connections
  ADD COLUMN command_scopes text[],
  ADD COLUMN command_permission_source_id text,
  ADD COLUMN command_permission_revision text;
