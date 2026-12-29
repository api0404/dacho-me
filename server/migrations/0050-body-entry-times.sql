-- Manual entries were stored without a time unless one was typed in. Those made on
-- the day they describe get the moment they were entered. Later entries stay as they are.
UPDATE body.weight_entries
SET measured_at = recorded_at, revision = gen_random_uuid()::text
WHERE measured_at IS NULL AND source = 'Manuell'
  AND (recorded_at AT TIME ZONE timezone)::date = day;

UPDATE body.measurement_sessions
SET measured_at = recorded_at, revision = gen_random_uuid()::text
WHERE measured_at IS NULL
  AND (recorded_at AT TIME ZONE timezone)::date = day;
