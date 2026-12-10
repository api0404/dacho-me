ALTER TABLE core.notion_connections
  ADD COLUMN command_webhook_pending boolean NOT NULL DEFAULT false;
