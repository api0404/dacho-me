-- Development scripts are account-owned and never replace the bundled stable widget.
ALTER TABLE identity.widget_tokens ADD COLUMN development_enabled boolean NOT NULL DEFAULT false;
CREATE TABLE identity.widget_script_versions (
  user_id text NOT NULL REFERENCES identity."user"(id) ON DELETE CASCADE,
  widget text NOT NULL CHECK (widget IN ('nutrition')),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  source text NOT NULL CHECK (char_length(source) BETWEEN 1 AND 32000),
  digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$'),
  label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 120),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id,widget,id)
);
CREATE INDEX widget_script_history ON identity.widget_script_versions(user_id,widget,created_at DESC);
CREATE TABLE identity.widget_script_channels (
  user_id text NOT NULL REFERENCES identity."user"(id) ON DELETE CASCADE,
  widget text NOT NULL CHECK (widget IN ('nutrition')),
  revision uuid NOT NULL DEFAULT gen_random_uuid(),
  draft_id uuid,
  development_id uuid,
  PRIMARY KEY (user_id,widget),
  FOREIGN KEY (user_id,widget,draft_id) REFERENCES identity.widget_script_versions(user_id,widget,id),
  FOREIGN KEY (user_id,widget,development_id) REFERENCES identity.widget_script_versions(user_id,widget,id)
);
