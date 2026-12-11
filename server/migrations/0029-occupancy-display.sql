CREATE TABLE occupancy.display_preferences (
  user_id text PRIMARY KEY REFERENCES identity."user" (id) ON DELETE CASCADE,
  unit text NOT NULL DEFAULT 'people' CHECK (unit IN ('people', 'percent')),
  capacity integer NOT NULL DEFAULT 25 CHECK (capacity BETWEEN 1 AND 10000)
);
