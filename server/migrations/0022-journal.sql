ALTER TABLE identity.user_modules ADD COLUMN journal boolean NOT NULL DEFAULT false;
ALTER TABLE identity.invites ADD COLUMN journal boolean NOT NULL DEFAULT false;

CREATE SCHEMA journal;

CREATE TABLE journal.entries (
  user_id text NOT NULL REFERENCES identity."user"(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  title text NOT NULL DEFAULT '',
  body text NOT NULL DEFAULT '',
  effective_day date NOT NULL,
  effective_at timestamptz,
  timezone text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  revision uuid NOT NULL,
  PRIMARY KEY (user_id,id)
);
CREATE INDEX journal_entries_day ON journal.entries(user_id,effective_day DESC,created_at DESC,id);
CREATE TABLE journal.references (
  user_id text NOT NULL,
  entry_id uuid NOT NULL,
  kind text NOT NULL CHECK(kind IN ('workout','nutrition_day','calendar_day','calendar_week')),
  target text NOT NULL,
  timezone text NOT NULL,
  PRIMARY KEY (user_id,entry_id,kind,target,timezone),
  FOREIGN KEY (user_id,entry_id) REFERENCES journal.entries(user_id,id) ON DELETE CASCADE
);
CREATE INDEX journal_reference_target ON journal.references(user_id,kind,target,entry_id);

-- Each definition is an immutable semantic version. Changing a scale creates
-- another definition; archiving hides it from new inputs, not history.
CREATE TABLE journal.metrics (
  user_id text NOT NULL REFERENCES identity."user"(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  name text NOT NULL,
  meaning text NOT NULL DEFAULT '',
  unit text NOT NULL DEFAULT '',
  minimum double precision NOT NULL,
  maximum double precision NOT NULL,
  step double precision NOT NULL,
  low_anchor text NOT NULL DEFAULT '',
  high_anchor text NOT NULL DEFAULT '',
  archived boolean NOT NULL DEFAULT false,
  revision uuid NOT NULL,
  PRIMARY KEY(user_id,id),
  CHECK (minimum < maximum AND step > 0 AND step <= maximum-minimum)
);
CREATE TABLE journal.values (
  user_id text NOT NULL,
  entry_id uuid NOT NULL,
  metric_id uuid NOT NULL,
  value double precision NOT NULL,
  provenance text NOT NULL DEFAULT 'user_reported' CHECK(provenance='user_reported'),
  PRIMARY KEY(user_id,entry_id,metric_id),
  FOREIGN KEY(user_id,entry_id) REFERENCES journal.entries(user_id,id) ON DELETE CASCADE,
  FOREIGN KEY(user_id,metric_id) REFERENCES journal.metrics(user_id,id) ON DELETE CASCADE
);
CREATE INDEX journal_values_metric ON journal.values(user_id,metric_id,entry_id);
CREATE TABLE journal.defaults (
  user_id text NOT NULL,
  kind text NOT NULL CHECK(kind IN ('workout','nutrition_day','calendar_day','calendar_week','standalone')),
  metric_id uuid NOT NULL,
  mode text NOT NULL CHECK(mode IN ('automatic','suggested')),
  PRIMARY KEY(user_id,kind,metric_id),
  FOREIGN KEY(user_id,metric_id) REFERENCES journal.metrics(user_id,id) ON DELETE CASCADE
);
CREATE TABLE journal.rules (
  user_id text NOT NULL REFERENCES identity."user"(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  label text NOT NULL,
  prompt text NOT NULL DEFAULT '',
  trigger text NOT NULL CHECK(trigger IN ('daily','weekly','workout','nutrition_complete')),
  timezone text NOT NULL,
  local_time text NOT NULL,
  weekdays integer[] NOT NULL,
  metric_ids uuid[] NOT NULL DEFAULT '{}',
  enabled boolean NOT NULL DEFAULT true,
  active_since timestamptz NOT NULL DEFAULT now(),
  revision uuid NOT NULL,
  PRIMARY KEY(user_id,id)
);
CREATE TABLE journal.occurrences (
  user_id text NOT NULL,
  id uuid NOT NULL,
  rule_id uuid NOT NULL,
  trigger_key text NOT NULL,
  kind text NOT NULL CHECK(kind IN ('workout','nutrition_day','calendar_day','calendar_week')),
  target text NOT NULL,
  timezone text NOT NULL,
  subject_day date NOT NULL,
  scheduled_at timestamptz NOT NULL,
  label text NOT NULL,
  prompt text NOT NULL,
  metric_ids uuid[] NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','completed','dismissed')),
  entry_id uuid,
  resolved_at timestamptz,
  PRIMARY KEY(user_id,id),
  UNIQUE(user_id,rule_id,trigger_key),
  FOREIGN KEY(user_id,rule_id) REFERENCES journal.rules(user_id,id) ON DELETE CASCADE,
  FOREIGN KEY(user_id,entry_id) REFERENCES journal.entries(user_id,id) ON DELETE SET NULL (entry_id)
);
CREATE INDEX journal_occurrences_pending ON journal.occurrences(user_id,scheduled_at DESC) WHERE status='pending';
-- First explicit nutrition completion is durable, including reopen/recomplete.
CREATE TABLE journal.domain_events (
  user_id text NOT NULL REFERENCES identity."user"(id) ON DELETE CASCADE,
  trigger text NOT NULL CHECK(trigger IN ('workout','nutrition_complete')),
  target text NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(user_id,trigger,target)
);
