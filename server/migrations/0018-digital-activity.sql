ALTER TABLE identity.user_modules ADD COLUMN digital_activity boolean NOT NULL DEFAULT false;
ALTER TABLE identity.invites ADD COLUMN digital_activity boolean NOT NULL DEFAULT false;
CREATE SCHEMA digital_activity;
CREATE TABLE digital_activity.settings (
  user_id text PRIMARY KEY REFERENCES identity."user"(id) ON DELETE CASCADE,
  timezone text NOT NULL DEFAULT 'Europe/Vienna',
  retention_days integer NOT NULL DEFAULT 365 CHECK (retention_days BETWEEN 7 AND 365)
);
CREATE TABLE digital_activity.devices (
  user_id text NOT NULL REFERENCES identity."user"(id) ON DELETE CASCADE,
  id uuid NOT NULL UNIQUE,
  label text NOT NULL,
  token_hash text NOT NULL UNIQUE,
  browser_enabled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  last_contact_at timestamptz,
  last_success_at timestamptz,
  PRIMARY KEY(user_id,id)
);
CREATE TABLE digital_activity.partitions (
  user_id text NOT NULL,
  device_id uuid NOT NULL,
  stream text NOT NULL CHECK (stream IN ('window','afk','browser')),
  hour_start timestamptz NOT NULL,
  revision bigint NOT NULL CHECK (revision > 0),
  payload_hash text NOT NULL,
  observed_through timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(user_id,device_id,stream,hour_start),
  FOREIGN KEY(user_id,device_id) REFERENCES digital_activity.devices(user_id,id) ON DELETE CASCADE,
  CHECK (observed_through >= hour_start AND observed_through <= hour_start + interval '1 hour')
);
CREATE TABLE digital_activity.intervals (
  user_id text NOT NULL,
  device_id uuid NOT NULL,
  stream text NOT NULL,
  hour_start timestamptz NOT NULL,
  ordinal integer NOT NULL,
  start_at timestamptz NOT NULL,
  end_at timestamptz NOT NULL,
  app text,
  domain text,
  afk text,
  PRIMARY KEY(user_id,device_id,stream,hour_start,ordinal),
  FOREIGN KEY(user_id,device_id,stream,hour_start) REFERENCES digital_activity.partitions(user_id,device_id,stream,hour_start) ON DELETE CASCADE,
  CHECK(start_at >= hour_start AND end_at <= hour_start + interval '1 hour' AND start_at < end_at),
  CHECK ((stream='window' AND app IS NOT NULL AND domain IS NULL AND afk IS NULL)
    OR (stream='afk' AND app IS NULL AND domain IS NULL AND afk IN ('afk','not-afk'))
    OR (stream='browser' AND app IS NOT NULL AND domain IS NOT NULL AND afk IS NULL))
);
CREATE INDEX digital_intervals_range ON digital_activity.intervals(user_id,hour_start,device_id);
CREATE TABLE digital_activity.deleted_ranges (
  user_id text NOT NULL REFERENCES identity."user"(id) ON DELETE CASCADE,
  from_hour timestamptz NOT NULL,
  to_hour timestamptz NOT NULL,
  CHECK (from_hour < to_hour),
  PRIMARY KEY(user_id,from_hour,to_hour)
);
