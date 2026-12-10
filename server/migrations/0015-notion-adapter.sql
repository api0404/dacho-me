CREATE TABLE core.notion_connections (
  user_id text PRIMARY KEY REFERENCES identity."user"(id) ON DELETE CASCADE,
  token_sealed text NOT NULL,
  parent_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE core.notion_projections (
  user_id text NOT NULL REFERENCES core.notion_connections(user_id) ON DELETE CASCADE,
  kind text NOT NULL,
  namespace uuid NOT NULL UNIQUE,
  start_day date NOT NULL,
  end_day date NOT NULL,
  source_id text UNIQUE,
  database_id text UNIQUE,
  provision_pending boolean NOT NULL DEFAULT false,
  last_success timestamptz,
  last_error text,
  PRIMARY KEY (user_id,kind),
  CHECK (end_day >= start_day)
);

CREATE TABLE core.notion_objects (
  user_id text NOT NULL,
  kind text NOT NULL,
  record_key text NOT NULL,
  page_id text UNIQUE,
  PRIMARY KEY (user_id,kind,record_key),
  FOREIGN KEY (user_id,kind) REFERENCES core.notion_projections(user_id,kind) ON DELETE CASCADE
);
