CREATE SCHEMA integrations;
CREATE SCHEMA physical_activity;
CREATE SCHEMA skiline;

-- Personal connections only in this slice. Shared occupancy retains its existing ACL.
CREATE TABLE integrations.connections (
  user_id text NOT NULL REFERENCES identity."user"(id) ON DELETE CASCADE,
  provider text NOT NULL,
  external_account_id text NOT NULL,
  credential_secret text,
  state text NOT NULL DEFAULT 'disconnected',
  last_attempt timestamptz,
  last_success timestamptz,
  retry_at timestamptz,
  running_id uuid,
  lease_until timestamptz,
  PRIMARY KEY (user_id, provider)
);
CREATE TABLE integrations.sync_runs (
  user_id text NOT NULL,
  provider text NOT NULL,
  id uuid NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  state text NOT NULL DEFAULT 'running',
  result jsonb,
  PRIMARY KEY (user_id,provider,id),
  FOREIGN KEY (user_id,provider) REFERENCES integrations.connections(user_id,provider) ON DELETE CASCADE
);

CREATE TABLE physical_activity.sessions (
  user_id text NOT NULL REFERENCES identity."user"(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  sport text NOT NULL,
  day date NOT NULL,
  timezone text,
  started_at timestamptz,
  completed_at timestamptz,
  duration_seconds integer CHECK(duration_seconds IS NULL OR duration_seconds BETWEEN 1 AND 86400),
  duration_kind text NOT NULL CHECK(duration_kind IN ('elapsed','manual','provider','unknown')),
  title text NOT NULL DEFAULT '',
  location text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  rpe integer CHECK(rpe BETWEEN 0 AND 10),
  origin text NOT NULL CHECK(origin IN ('manual','skiline')),
  revision integer NOT NULL DEFAULT 1,
  PRIMARY KEY(user_id,id),
  CHECK(started_at IS NULL OR completed_at IS NULL OR completed_at > started_at)
);
CREATE INDEX physical_activity_day ON physical_activity.sessions(user_id,day DESC,id);

CREATE TABLE skiline.passes (
  user_id text NOT NULL REFERENCES identity."user"(id) ON DELETE CASCADE,
  account_id text NOT NULL,
  pass_id text NOT NULL,
  payload jsonb NOT NULL,
  PRIMARY KEY(user_id,account_id,pass_id)
);
CREATE TABLE skiline.days (
  user_id text NOT NULL REFERENCES identity."user"(id) ON DELETE CASCADE,
  account_id text NOT NULL,
  day_id text NOT NULL,
  season integer NOT NULL,
  local_day date NOT NULL,
  resort_id text,
  session_id uuid NOT NULL,
  summary jsonb NOT NULL,
  graph jsonb,
  graph_fingerprint text,
  graph_updated_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(user_id,account_id,day_id),
  FOREIGN KEY(user_id,session_id) REFERENCES physical_activity.sessions(user_id,id) ON DELETE CASCADE
);
CREATE INDEX skiline_group ON skiline.days(user_id,account_id,local_day,resort_id);
CREATE INDEX skiline_session ON skiline.days(user_id,session_id);
