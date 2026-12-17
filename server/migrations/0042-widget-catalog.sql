ALTER TABLE identity.widget_tokens DROP CONSTRAINT widget_tokens_scope_check;
ALTER TABLE identity.widget_tokens ADD CONSTRAINT widget_tokens_scope_check CHECK (scope IN ('widgets:nutrition','widgets:gym-occupancy','widgets:next-workout','widgets:body-weight'));
ALTER TABLE identity.widget_script_channels DROP CONSTRAINT widget_script_channels_widget_check;
ALTER TABLE identity.widget_script_channels ADD CONSTRAINT widget_script_channels_widget_check CHECK (widget IN ('nutrition','gym-occupancy','next-workout','body-weight') OR widget ~ '^custom-[a-z0-9][a-z0-9-]{0,62}$');
ALTER TABLE identity.widget_script_versions DROP CONSTRAINT widget_script_versions_widget_check;
ALTER TABLE identity.widget_script_versions ADD CONSTRAINT widget_script_versions_widget_check CHECK (widget IN ('nutrition','gym-occupancy','next-workout','body-weight') OR widget ~ '^custom-[a-z0-9][a-z0-9-]{0,62}$');
