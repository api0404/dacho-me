-- A browser installation identifies its own account-scoped dashboard.
CREATE TABLE identity.workspace_devices (
  user_id text NOT NULL REFERENCES identity."user"(id) ON DELETE CASCADE,
  device_id uuid NOT NULL,
  label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 80),
  kind text NOT NULL CHECK (kind IN ('desktop','mobile')),
  layout jsonb NOT NULL CHECK (jsonb_typeof(layout)='array' AND jsonb_array_length(layout)<=80),
  revision uuid NOT NULL DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id,device_id)
);
