CREATE TABLE occupancy.headcounts (
  user_id text NOT NULL REFERENCES identity."user" (id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  studio_id bigint NOT NULL REFERENCES occupancy.studios (id) ON DELETE CASCADE,
  zone_id text NOT NULL,
  visit_started_at timestamptz NOT NULL,
  observed_at timestamptz NOT NULL,
  people integer NOT NULL CHECK (people BETWEEN 1 AND 10000),
  reported_percentage double precision CHECK (reported_percentage BETWEEN 0 AND 100),
  reported_sampled_at timestamptz,
  display_capacity integer NOT NULL CHECK (display_capacity BETWEEN 1 AND 10000),
  PRIMARY KEY (user_id, request_id),
  CHECK ((reported_percentage IS NULL) = (reported_sampled_at IS NULL))
);
CREATE INDEX occupancy_headcounts_owner_time ON occupancy.headcounts (user_id, observed_at DESC, request_id);
CREATE INDEX occupancy_headcounts_studio_time ON occupancy.headcounts (studio_id, observed_at);
