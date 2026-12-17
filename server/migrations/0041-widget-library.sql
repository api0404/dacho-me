-- Expand account-owned script channels without modifying existing Nutrition history.
ALTER TABLE identity.widget_script_versions DROP CONSTRAINT widget_script_versions_widget_check;
ALTER TABLE identity.widget_script_channels DROP CONSTRAINT widget_script_channels_widget_check;
ALTER TABLE identity.widget_script_versions ADD CONSTRAINT widget_script_versions_widget_check
  CHECK (char_length(widget)<=64 AND widget ~ '^(nutrition|custom-[a-z0-9]+(-[a-z0-9]+)*)$');
ALTER TABLE identity.widget_script_channels ADD CONSTRAINT widget_script_channels_widget_check
  CHECK (char_length(widget)<=64 AND widget ~ '^(nutrition|custom-[a-z0-9]+(-[a-z0-9]+)*)$');
ALTER TABLE identity.widget_script_channels ADD COLUMN display_name text NOT NULL DEFAULT 'Nutrition'
  CHECK (char_length(display_name) BETWEEN 1 AND 80);
