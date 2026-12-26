-- Allow up to 1000 ordered category rules per account (previously 100).
ALTER TABLE digital_activity.category_rules DROP CONSTRAINT category_rules_priority_check;
ALTER TABLE digital_activity.category_rules ADD CONSTRAINT category_rules_priority_check
  CHECK(priority BETWEEN 0 AND 999);
