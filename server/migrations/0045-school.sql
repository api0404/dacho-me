-- Temporary, self-contained school integration. Nothing outside this schema
-- depends on it; docs/school-integration.md describes how to remove it.
CREATE SCHEMA school;

CREATE TABLE school.sources (
  user_id text NOT NULL REFERENCES identity."user"(id) ON DELETE CASCADE,
  source text NOT NULL CHECK (source IN ('webuntis','moodle')),
  connection_id uuid NOT NULL,
  secret text NOT NULL,
  last_success timestamptz,
  last_error text,
  -- NULL pauses automatic checks until the source is reconnected.
  next_run timestamptz,
  PRIMARY KEY (user_id, source)
);

CREATE TABLE school.items (
  user_id text NOT NULL,
  source text NOT NULL,
  kind text NOT NULL,
  id text NOT NULL,
  title text NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  -- Set for all-day items such as homework.
  day date,
  location text NOT NULL DEFAULT '',
  detail text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, source, kind, id),
  FOREIGN KEY (user_id, source) REFERENCES school.sources(user_id, source) ON DELETE CASCADE
);

CREATE TABLE school.feeds (
  user_id text PRIMARY KEY REFERENCES identity."user"(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  token_secret text NOT NULL
);
