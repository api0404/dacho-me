CREATE TABLE training.sync_connections (
  user_id text PRIMARY KEY REFERENCES identity."user" (id) ON DELETE CASCADE,
  refresh_secret text,
  cutoff date NOT NULL DEFAULT CURRENT_DATE,
  interval_minutes integer NOT NULL DEFAULT 20 CHECK (interval_minutes >= 20),
  next_run timestamptz,
  last_attempt timestamptz,
  last_success timestamptz,
  latest_workout_finished_at timestamptz,
  last_error text,
  summary jsonb,
  lease_until timestamptz,
  running_id text
);

CREATE INDEX boostcamp_due ON training.sync_connections (next_run) WHERE refresh_secret IS NOT NULL;

CREATE TABLE training.sync_runs (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES identity."user" (id) ON DELETE CASCADE,
  started_at timestamptz NOT NULL,
  finished_at timestamptz,
  trigger text CHECK (trigger IN ('manual','scheduled')),
  request_id text,
  result jsonb,
  error text,
  UNIQUE (user_id,request_id)
);

CREATE INDEX boostcamp_runs_user ON training.sync_runs (user_id,started_at DESC);
