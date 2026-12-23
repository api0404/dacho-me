-- Keep user-confirmed intervals distinct from provider graph estimates.
ALTER TABLE physical_activity.sessions ADD COLUMN interval_source text
  CHECK(interval_source IN ('skiline_graph','manual'));
ALTER TABLE physical_activity.sessions ADD CONSTRAINT ski_interval_source
  CHECK(interval_source IS NULL OR (origin='skiline' AND started_at IS NOT NULL AND completed_at IS NOT NULL));

CREATE FUNCTION skiline.graph_interval(graph jsonb, local_day date, zone text)
RETURNS TABLE(started_at timestamptz, completed_at timestamptz)
LANGUAGE plpgsql STABLE AS $$
DECLARE
  point jsonb;
  clock text;
  first_clock text;
  last_clock text;
  tick double precision;
  previous double precision := -1;
  seconds integer;
  start_local timestamp;
  end_local timestamp;
BEGIN
  IF zone IS NULL OR NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name=zone)
     OR jsonb_typeof(graph->'graphData') IS DISTINCT FROM 'array' THEN
    RETURN;
  END IF;
  -- Clock labels are minute-resolution model evidence, not actual GPS start/end.
  FOR point IN SELECT value FROM jsonb_array_elements(graph->'graphData') LOOP
    IF jsonb_typeof(point->'x') IS DISTINCT FROM 'number' THEN RETURN; END IF;
    tick := (point->>'x')::double precision;
    IF tick < previous OR tick < 0 OR tick >= 8640 THEN RETURN; END IF;
    previous := tick;
    clock := point->>'time';
    IF clock IS NOT NULL THEN
      IF clock !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN RETURN; END IF;
      seconds := extract(epoch FROM clock::time)::integer;
      IF abs(seconds - tick * 10) > 60 THEN RETURN; END IF;
      first_clock := coalesce(first_clock,clock);
      last_clock := clock;
    END IF;
  END LOOP;
  IF first_clock IS NULL OR last_clock <= first_clock THEN RETURN; END IF;
  start_local := local_day + first_clock::time;
  end_local := local_day + last_clock::time;
  started_at := start_local AT TIME ZONE zone;
  completed_at := end_local AT TIME ZONE zone;
  IF completed_at <= started_at OR completed_at - started_at > interval '24 hours'
     OR (started_at AT TIME ZONE zone) <> start_local
     OR (completed_at AT TIME ZONE zone) <> end_local THEN RETURN; END IF;
  RETURN NEXT;
END;
$$;

CREATE FUNCTION skiline.refresh_interval(owner_id text, activity_id uuid)
RETURNS void LANGUAGE sql AS $$
  UPDATE physical_activity.sessions s SET
    started_at = bounds.started_at,
    completed_at = bounds.completed_at,
    timezone = bounds.zone,
    interval_source = CASE WHEN bounds.started_at IS NOT NULL THEN 'skiline_graph' END
  FROM (
    SELECT i.started_at,i.completed_at,z.name AS zone
    FROM physical_activity.sessions a
    LEFT JOIN LATERAL (
      SELECT d.graph,d.summary FROM skiline.days d
      WHERE d.user_id=a.user_id AND d.session_id=a.id ORDER BY d.day_id LIMIT 1
    ) representative ON true
    LEFT JOIN pg_timezone_names z ON z.name=coalesce(representative.graph#>>'{skiingDay,resortTimeZoneId}',representative.summary#>>'{resort,timeZoneId}')
    LEFT JOIN LATERAL skiline.graph_interval(representative.graph,a.day,z.name) i ON true
    WHERE a.user_id=owner_id AND a.id=activity_id
  ) bounds
  WHERE s.user_id=owner_id AND s.id=activity_id AND s.origin='skiline'
    AND s.interval_source IS DISTINCT FROM 'manual';
$$;

-- Backfill existing canonical sessions without a provider re-fetch.
SELECT skiline.refresh_interval(user_id,id)
FROM physical_activity.sessions WHERE origin='skiline';
