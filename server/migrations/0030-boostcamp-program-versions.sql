CREATE TABLE training.boostcamp_program_versions (
  user_id text NOT NULL REFERENCES identity."user" (id) ON DELETE CASCADE,
  major integer NOT NULL CHECK (major > 0),
  minor integer NOT NULL CHECK (minor >= 0),
  program_id text NOT NULL,
  enrollment_id text NOT NULL,
  content_hash text NOT NULL,
  snapshot jsonb NOT NULL,
  observed_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  checked_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  current_week integer NOT NULL,
  next_day integer NOT NULL,
  PRIMARY KEY (user_id, major, minor)
);
