CREATE SCHEMA training;

CREATE TABLE training.plan_slots (
  user_id text NOT NULL REFERENCES identity."user" (id) ON DELETE CASCADE,
  id text NOT NULL,
  name text NOT NULL,
  alias text NOT NULL DEFAULT '',
  split text NOT NULL,
  weekday text NOT NULL DEFAULT '',
  position double precision,
  sets double precision,
  reps_min double precision,
  reps_max double precision,
  rir_min double precision,
  rir_max double precision,
  muscle text NOT NULL DEFAULT '',
  per_side boolean NOT NULL DEFAULT false,
  technique boolean NOT NULL DEFAULT false,
  note text NOT NULL DEFAULT '',
  version text NOT NULL DEFAULT '',
  active boolean NOT NULL DEFAULT true,
  PRIMARY KEY (user_id,id)
);

CREATE TABLE training.sessions (
  user_id text NOT NULL REFERENCES identity."user" (id) ON DELETE CASCADE,
  id text NOT NULL,
  provider_anchor text NOT NULL DEFAULT '',
  day date,
  started_at timestamptz,
  completed_at timestamptz,
  duration_seconds integer CHECK (duration_seconds > 0),
  split text NOT NULL DEFAULT '',
  title text NOT NULL DEFAULT '',
  program text NOT NULL DEFAULT '',
  PRIMARY KEY (user_id,id)
);

CREATE INDEX training_sessions_day ON training.sessions (user_id,day DESC);

CREATE TABLE training.exercise_variants (
  user_id text NOT NULL REFERENCES identity."user" (id) ON DELETE CASCADE,
  series text NOT NULL,
  provider_id text NOT NULL DEFAULT '',
  name text NOT NULL,
  aliases text[] NOT NULL,
  mode text NOT NULL CHECK (mode IN ('barbell','dumbbell','equipment','bodyweight','weighted','assisted','logged')),
  per_side boolean NOT NULL DEFAULT false,
  PRIMARY KEY (user_id,series)
);

CREATE TABLE training.sets (
  user_id text NOT NULL,
  id text NOT NULL,
  source_page_id text NOT NULL,
  session_id text NOT NULL,
  series text NOT NULL,
  provider_set_id text NOT NULL DEFAULT '',
  signature jsonb,
  exercise_position integer,
  set_position double precision,
  load double precision,
  reps double precision,
  rir double precision,
  set_type text CHECK (set_type IN ('working','warmup')),
  note text NOT NULL DEFAULT '',
  PRIMARY KEY (user_id,id),
  FOREIGN KEY (user_id,session_id) REFERENCES training.sessions (user_id,id) ON DELETE CASCADE,
  FOREIGN KEY (user_id,series) REFERENCES training.exercise_variants (user_id,series) ON DELETE CASCADE
);

CREATE INDEX training_sets_session ON training.sets (user_id,session_id,series);
