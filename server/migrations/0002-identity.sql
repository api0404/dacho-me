ALTER TABLE "user"
  ADD COLUMN banned boolean,
  ADD COLUMN "banReason" text,
  ADD COLUMN "banExpires" timestamptz;

CREATE TABLE invites (
  id text PRIMARY KEY,
  token_hash text NOT NULL UNIQUE,
  created_by_user_id text NOT NULL REFERENCES "user" (id),
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  max_uses integer NOT NULL CHECK (max_uses > 0),
  use_count integer NOT NULL DEFAULT 0,
  revoked_at timestamptz,
  files boolean NOT NULL DEFAULT true,
  atlas boolean NOT NULL DEFAULT true,
  boostcamp boolean NOT NULL DEFAULT true,
  nutrition boolean NOT NULL DEFAULT true,
  weight boolean NOT NULL DEFAULT false,
  places boolean NOT NULL DEFAULT false
);

CREATE TABLE user_modules (
  user_id text PRIMARY KEY REFERENCES "user" (id) ON DELETE CASCADE,
  files boolean NOT NULL,
  atlas boolean NOT NULL,
  boostcamp boolean NOT NULL DEFAULT true,
  nutrition boolean NOT NULL DEFAULT true,
  weight boolean NOT NULL DEFAULT false,
  places boolean NOT NULL DEFAULT false
);

CREATE TABLE user_profiles (
  user_id text PRIMARY KEY REFERENCES "user" (id) ON DELETE CASCADE,
  instagram text NOT NULL DEFAULT '',
  github text NOT NULL DEFAULT '',
  website text NOT NULL DEFAULT '',
  bio text NOT NULL DEFAULT '',
  slug text
);

CREATE UNIQUE INDEX user_profiles_slug ON user_profiles (lower(slug)) WHERE slug IS NOT NULL;
