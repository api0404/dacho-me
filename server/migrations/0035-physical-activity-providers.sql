CREATE SCHEMA integrations;
CREATE SCHEMA physical_activity;
CREATE SCHEMA skiline;

-- One canonical provider connection. A NULL user is an explicitly system-scoped provider.
CREATE TABLE integrations.connections (
  user_id text REFERENCES identity."user"(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK(provider ~ '^[a-z][a-z0-9_-]*$'),
  id text GENERATED ALWAYS AS (CASE WHEN user_id IS NULL THEN provider ELSE provider||':'||user_id END) STORED PRIMARY KEY,
  scope text GENERATED ALWAYS AS (CASE WHEN user_id IS NULL THEN 'system' ELSE 'personal' END) STORED,
  external_account_id text,
  credential_secret text,
  session_secret text,
  state text NOT NULL DEFAULT 'disconnected',
  configuration jsonb NOT NULL DEFAULT '{}',
  provider_state jsonb NOT NULL DEFAULT '{}',
  interval_minutes integer CHECK(interval_minutes IS NULL OR interval_minutes>=1),
  next_run timestamptz,
  last_attempt timestamptz,
  last_success timestamptz,
  last_error text,
  summary jsonb,
  retry_at timestamptz,
  running_id text,
  lease_until timestamptz,
  UNIQUE(user_id,provider)
);
CREATE INDEX integrations_due ON integrations.connections(provider,next_run) WHERE credential_secret IS NOT NULL;
CREATE TABLE integrations.sync_runs (
  user_id text REFERENCES identity."user"(id) ON DELETE CASCADE,
  provider text NOT NULL,
  connection_id text GENERATED ALWAYS AS (CASE WHEN user_id IS NULL THEN provider ELSE provider||':'||user_id END) STORED,
  id text NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  trigger text CHECK(trigger IN ('manual','scheduled')),
  request_id text,
  state text NOT NULL DEFAULT 'running',
  error text,
  result jsonb,
  PRIMARY KEY(connection_id,id),
  UNIQUE(connection_id,request_id),
  FOREIGN KEY(connection_id) REFERENCES integrations.connections(id) ON DELETE CASCADE
);
CREATE INDEX integrations_runs_user ON integrations.sync_runs(user_id,provider,started_at DESC);

-- Stop writers before applying. Abort rather than move an active lease.
LOCK TABLE training.sync_connections, training.sync_runs, occupancy.connections, occupancy.studios IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS(SELECT 1 FROM training.sync_connections WHERE lease_until>now()) THEN
    RAISE EXCEPTION 'Finish Boostcamp runs before provider migration';
  END IF;
  IF EXISTS(SELECT 1 FROM occupancy.connections WHERE id<>'mysports') THEN
    RAISE EXCEPTION 'Unexpected occupancy provider identity';
  END IF;
END $$;
INSERT INTO integrations.connections(user_id,provider,credential_secret,state,configuration,provider_state,interval_minutes,next_run,last_attempt,last_success,last_error,summary)
SELECT user_id,'boostcamp',refresh_secret,CASE WHEN refresh_secret IS NULL THEN 'disconnected' ELSE 'connected' END,
       jsonb_build_object('cutoff',cutoff::text),jsonb_build_object('latestWorkoutFinishedAt',latest_workout_finished_at),
       interval_minutes,next_run,last_attempt,last_success,last_error,summary
FROM training.sync_connections;
INSERT INTO integrations.connections(user_id,provider,configuration,interval_minutes)
SELECT DISTINCT user_id,'boostcamp',jsonb_build_object('cutoff',CURRENT_DATE::text),20 FROM training.sync_runs
ON CONFLICT(user_id,provider) DO NOTHING;
INSERT INTO integrations.sync_runs(user_id,provider,id,started_at,finished_at,trigger,request_id,state,error,result)
SELECT user_id,'boostcamp',id,started_at,finished_at,trigger,request_id,
       CASE WHEN finished_at IS NULL THEN 'interrupted' WHEN error IS NULL THEN 'success' ELSE 'failed' END,error,result
FROM training.sync_runs;
INSERT INTO integrations.connections(provider,credential_secret,session_secret,state,last_success,retry_at)
SELECT id,credential_secret,session_secret,state,last_success,retry_at FROM occupancy.connections;
DO $$
BEGIN
  IF EXISTS(SELECT 1 FROM training.sync_connections t LEFT JOIN integrations.connections c
       ON c.user_id=t.user_id AND c.provider='boostcamp'
       WHERE c.id IS NULL OR c.credential_secret IS DISTINCT FROM t.refresh_secret
          OR c.configuration->>'cutoff' IS DISTINCT FROM t.cutoff::text
          OR c.interval_minutes IS DISTINCT FROM t.interval_minutes
          OR c.summary IS DISTINCT FROM t.summary
          OR c.next_run IS DISTINCT FROM t.next_run
          OR c.last_attempt IS DISTINCT FROM t.last_attempt
          OR c.last_success IS DISTINCT FROM t.last_success
          OR c.last_error IS DISTINCT FROM t.last_error
          OR (c.provider_state->>'latestWorkoutFinishedAt')::timestamptz IS DISTINCT FROM t.latest_workout_finished_at)
     OR (SELECT count(*) FROM training.sync_runs)<>(SELECT count(*) FROM integrations.sync_runs WHERE provider='boostcamp')
     OR EXISTS(SELECT 1 FROM occupancy.connections o LEFT JOIN integrations.connections c ON c.id=o.id
       WHERE c.id IS NULL OR c.credential_secret IS DISTINCT FROM o.credential_secret
          OR c.session_secret IS DISTINCT FROM o.session_secret OR c.state IS DISTINCT FROM o.state
          OR c.last_success IS DISTINCT FROM o.last_success OR c.retry_at IS DISTINCT FROM o.retry_at) THEN
    RAISE EXCEPTION 'Provider migration parity check failed';
  END IF;
END $$;
ALTER TABLE occupancy.studios DROP CONSTRAINT studios_connection_id_fkey;
ALTER TABLE occupancy.studios ADD CONSTRAINT studios_connection_id_fkey FOREIGN KEY(connection_id) REFERENCES integrations.connections(id);
DROP TABLE training.sync_runs;
DROP TABLE training.sync_connections;
DROP TABLE occupancy.connections;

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
