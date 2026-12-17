CREATE TABLE identity.widget_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL REFERENCES identity."user"(id) ON DELETE CASCADE,
  label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 80),
  digest text NOT NULL UNIQUE CHECK (char_length(digest)=64),
  scope text NOT NULL CHECK (scope IN ('widgets:nutrition')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '90 days'),
  revoked_at timestamptz
);
CREATE INDEX widget_tokens_user_idx ON identity.widget_tokens(user_id, created_at DESC);
