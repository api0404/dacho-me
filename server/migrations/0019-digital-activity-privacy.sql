ALTER TABLE digital_activity.settings ADD COLUMN purged_before timestamptz;
ALTER TABLE digital_activity.devices ADD COLUMN agent_version text;
ALTER TABLE digital_activity.devices ADD COLUMN source_version text;
CREATE TABLE digital_activity.category_rules (
  user_id text NOT NULL REFERENCES identity."user"(id) ON DELETE CASCADE,
  priority integer NOT NULL CHECK(priority BETWEEN 0 AND 99),
  kind text NOT NULL CHECK(kind IN ('app','domain','domain_suffix')),
  pattern text NOT NULL,
  category text NOT NULL,
  PRIMARY KEY(user_id,priority)
);
