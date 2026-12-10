CREATE TABLE digital_activity.pairing_requests (
  code_hash text PRIMARY KEY,
  token_hash text NOT NULL UNIQUE,
  browser_enabled boolean NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '10 minutes')
);
CREATE INDEX ON digital_activity.pairing_requests (expires_at);
