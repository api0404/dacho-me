-- One guide per account, written by the owner for connected assistants.
CREATE TABLE core.assistant_guides (
  user_id text PRIMARY KEY REFERENCES identity."user" (id) ON DELETE CASCADE,
  content text NOT NULL CHECK (char_length(content) <= 8000),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
