-- Separate a paired device identity from its exact, independently revocable widget grants.
CREATE TABLE identity.widget_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL REFERENCES identity."user"(id) ON DELETE CASCADE,
  label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 80),
  pair_digest text UNIQUE CHECK (char_length(pair_digest)=64),
  pair_expires_at timestamptz NOT NULL DEFAULT (now()+interval '10 minutes'),
  token_digest text UNIQUE CHECK (char_length(token_digest)=64),
  created_at timestamptz NOT NULL DEFAULT now(),
  paired_at timestamptz,
  expires_at timestamptz,
  revoked_at timestamptz,
  CHECK ((paired_at IS NULL AND token_digest IS NULL AND expires_at IS NULL) OR
         (paired_at IS NOT NULL AND token_digest IS NOT NULL AND expires_at IS NOT NULL AND pair_digest IS NULL))
);
CREATE INDEX widget_devices_user_idx ON identity.widget_devices(user_id,created_at DESC);
CREATE TABLE identity.widget_device_grants (
  device_id uuid NOT NULL REFERENCES identity.widget_devices(id) ON DELETE CASCADE,
  widget text NOT NULL CHECK (char_length(widget)<=64 AND widget ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  approved_bindings jsonb NOT NULL,
  development_enabled boolean NOT NULL DEFAULT false,
  PRIMARY KEY(device_id,widget)
);
