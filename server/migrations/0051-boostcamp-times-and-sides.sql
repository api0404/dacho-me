-- Boostcamp's "finished" time is the start of the workout. Older imports kept it as
-- the end, partly with a start rounded down to the minute. The end is the start plus
-- the recorded duration and stays unknown without one.
UPDATE training.sessions
SET started_at = completed_at,
    completed_at = completed_at + make_interval(secs => duration_seconds)
WHERE completed_at IS NOT NULL
  AND (started_at IS NULL
    OR started_at BETWEEN completed_at - interval '1 minute' AND completed_at);

-- An exercise note that said "Per side" split the seated row, which works both arms
-- together, into two exercises. Move those sets, goals and recordings to the one series.
INSERT INTO training.exercise_variants (user_id, series, provider_id, name, aliases, mode, per_side)
SELECT v.user_id, regexp_replace(v.series, 'true\]$', 'false]'), v.provider_id, v.name, v.aliases, v.mode, false
FROM training.exercise_variants v
WHERE v.name = 'Seated Row (Machine)' AND v.per_side
  AND NOT EXISTS (
    SELECT 1 FROM training.exercise_variants b
    WHERE (b.user_id, b.provider_id, b.mode) = (v.user_id, v.provider_id, v.mode) AND NOT b.per_side);

UPDATE training.sets s
SET series = b.series,
    note = btrim(regexp_replace(s.note, '\mper (side|leg)\M[.,;:]?[ \t]*', '', 'gi'), E' \t\n')
FROM training.exercise_variants v
JOIN training.exercise_variants b
  ON (b.user_id, b.provider_id, b.mode) = (v.user_id, v.provider_id, v.mode) AND NOT b.per_side
WHERE v.name = 'Seated Row (Machine)' AND v.per_side
  AND (s.user_id, s.series) = (v.user_id, v.series);

UPDATE goals.goals g
SET exercise = b.series, revision = gen_random_uuid()::text
FROM training.exercise_variants v
JOIN training.exercise_variants b
  ON (b.user_id, b.provider_id, b.mode) = (v.user_id, v.provider_id, v.mode) AND NOT b.per_side
WHERE v.name = 'Seated Row (Machine)' AND v.per_side
  AND (g.user_id, g.exercise) = (v.user_id, v.series);

UPDATE library.fitness_media f
SET exercise_id = regexp_replace(f.exercise_id, 'true\]$', 'false]')
FROM training.exercise_variants v
WHERE v.name = 'Seated Row (Machine)' AND v.per_side
  AND f.user_id = v.user_id
  AND f.exercise_id = 'source:["' || v.provider_id || '","' || v.mode || '",true]';

DELETE FROM training.exercise_variants
WHERE name = 'Seated Row (Machine)' AND per_side;
