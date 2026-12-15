-- User-defined links from Places zones to physical activity. Existing sessions remain editable.
CREATE TABLE physical_activity.place_rules (
  user_id text NOT NULL REFERENCES identity."user"(id) ON DELETE CASCADE,
  zone_id text NOT NULL REFERENCES places.zones(id) ON DELETE CASCADE,
  sport text NOT NULL,
  minimum_minutes integer NOT NULL CHECK(minimum_minutes BETWEEN 5 AND 720),
  maximum_minutes integer NOT NULL CHECK(maximum_minutes BETWEEN minimum_minutes AND 1440),
  enabled boolean NOT NULL DEFAULT true,
  active_from timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(user_id,zone_id)
);
CREATE TABLE physical_activity.place_decisions (
  user_id text NOT NULL REFERENCES identity."user"(id) ON DELETE CASCADE,
  zone_id text NOT NULL,
  started_at timestamptz NOT NULL,
  completed_at timestamptz NOT NULL CHECK(completed_at > started_at),
  sport text NOT NULL,
  decision text NOT NULL CHECK(decision IN ('confirmed','dismissed')),
  session_id uuid,
  PRIMARY KEY(user_id,zone_id,started_at),
  CHECK((decision='confirmed')=(session_id IS NOT NULL))
);
CREATE INDEX physical_activity_place_decisions_end ON physical_activity.place_decisions(user_id,completed_at);
CREATE INDEX physical_activity_place_session ON physical_activity.place_decisions(user_id,session_id) WHERE session_id IS NOT NULL;
