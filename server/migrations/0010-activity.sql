CREATE SCHEMA activity;

CREATE TABLE activity.settings (
  user_id text PRIMARY KEY REFERENCES identity."user" (id) ON DELETE CASCADE,
  timezone text
);

CREATE TABLE activity.keys (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES identity."user" (id) ON DELETE CASCADE,
  hash text NOT NULL UNIQUE,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_used_at timestamptz,
  revoked_at timestamptz
);

CREATE INDEX activity_keys_user ON activity.keys (user_id);

CREATE TABLE activity.hourly_observations (
  user_id text NOT NULL REFERENCES identity."user" (id) ON DELETE CASCADE,
  day date NOT NULL,
  start_at timestamptz NOT NULL,
  steps integer NOT NULL CHECK (steps >= 0),
  captured_at timestamptz NOT NULL,
  high_water_at timestamptz NOT NULL CHECK (high_water_at >= captured_at),
  PRIMARY KEY (user_id,start_at)
);

CREATE INDEX activity_observation_day ON activity.hourly_observations (user_id,day,start_at);

CREATE TABLE activity.diagnostics (
  user_id text PRIMARY KEY REFERENCES identity."user" (id) ON DELETE CASCADE,
  attempted_at timestamptz NOT NULL,
  successful_at timestamptz,
  last_result jsonb
);
