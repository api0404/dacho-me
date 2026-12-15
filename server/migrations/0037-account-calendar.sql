-- Central account calendar; historical tracker dates and source timezones stay intact.
ALTER TABLE identity."user" ADD COLUMN calendar_timezone text NOT NULL DEFAULT 'Europe/Vienna';

-- Prefer the existing explicit Places calendar, then Digital Activity, then
-- the immutable Apple Health import calendar.
UPDATE identity."user" u SET calendar_timezone = COALESCE(
  (SELECT s.timezone FROM places.settings s WHERE s.user_id=u.id AND EXISTS (SELECT 1 FROM pg_timezone_names z WHERE z.name=s.timezone)),
  (SELECT s.timezone FROM digital_activity.settings s WHERE s.user_id=u.id AND EXISTS (SELECT 1 FROM pg_timezone_names z WHERE z.name=s.timezone)),
  (SELECT s.timezone FROM activity.settings s WHERE s.user_id=u.id AND EXISTS (SELECT 1 FROM pg_timezone_names z WHERE z.name=s.timezone)),
  'Europe/Vienna'
);

-- Retain old settings columns for rollback compatibility. Body timestamps retain
-- their original wall-clock zone; subsequent writes record the account zone.
ALTER TABLE body.weight_entries ADD COLUMN timezone text NOT NULL DEFAULT 'Europe/Vienna';
ALTER TABLE body.measurement_sessions ADD COLUMN timezone text NOT NULL DEFAULT 'Europe/Vienna';
