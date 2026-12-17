-- Replace the Nutrition-specific data authorization with exact per-widget binding grants.
ALTER TABLE identity.widget_tokens DROP CONSTRAINT widget_tokens_scope_check;
ALTER TABLE identity.widget_tokens RENAME COLUMN scope TO widget;
UPDATE identity.widget_tokens SET widget='nutrition' WHERE widget='widgets:nutrition';
ALTER TABLE identity.widget_tokens ADD CONSTRAINT widget_tokens_widget_check CHECK (char_length(widget)<=64 AND widget ~ '^[a-z0-9]+(-[a-z0-9]+)*$');
ALTER TABLE identity.widget_tokens ADD COLUMN approved_bindings jsonb NOT NULL DEFAULT '[{"key":"nutrition","source":"get_nutrition","args":{"includeEntries":false,"includeFrequent":false,"includeFoodTotals":false},"select":{"day":"/days/0"}}]'::jsonb;
ALTER TABLE identity.widget_tokens ALTER COLUMN approved_bindings DROP DEFAULT;
ALTER TABLE identity.widget_script_channels DROP CONSTRAINT widget_script_channels_widget_check;
ALTER TABLE identity.widget_script_versions DROP CONSTRAINT widget_script_versions_widget_check;
ALTER TABLE identity.widget_script_channels ADD CONSTRAINT widget_script_channels_widget_check CHECK (char_length(widget)<=64 AND widget ~ '^[a-z0-9]+(-[a-z0-9]+)*$');
ALTER TABLE identity.widget_script_versions ADD CONSTRAINT widget_script_versions_widget_check CHECK (char_length(widget)<=64 AND widget ~ '^[a-z0-9]+(-[a-z0-9]+)*$');
ALTER TABLE identity.widget_script_channels ADD COLUMN configuration jsonb, ADD COLUMN deleted boolean NOT NULL DEFAULT false;
ALTER TABLE identity.widget_script_versions ADD COLUMN gateway boolean NOT NULL DEFAULT false;
-- Historical code remains inspectable, but cannot run against the removed endpoint.
UPDATE identity.widget_script_channels SET draft_id=NULL,development_id=NULL,revision=gen_random_uuid();
ALTER TABLE identity.widget_script_versions ALTER COLUMN gateway SET DEFAULT true;
CREATE TABLE identity.widget_stylesheets (
  user_id text PRIMARY KEY REFERENCES identity."user"(id) ON DELETE CASCADE,
  source text NOT NULL CHECK(char_length(source) BETWEEN 1 AND 16000),
  revision uuid NOT NULL DEFAULT gen_random_uuid()
);
