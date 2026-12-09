CREATE SCHEMA nutrition;

CREATE TABLE nutrition.foods (
  user_id text NOT NULL REFERENCES identity."user" (id) ON DELETE CASCADE,
  id text NOT NULL,
  name text NOT NULL,
  brand text NOT NULL DEFAULT '',
  category text NOT NULL DEFAULT '',
  unit text CHECK (unit IN ('g','ml')),
  kcal double precision, protein double precision, carbs double precision, fat double precision,
  source text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  favorite boolean NOT NULL DEFAULT false,
  typical double precision,
  mentions double precision NOT NULL DEFAULT 0,
  amount_per_piece double precision,
  revision text NOT NULL,
  PRIMARY KEY (user_id,id)
);

CREATE TABLE nutrition.days (
  user_id text NOT NULL REFERENCES identity."user" (id) ON DELETE CASCADE,
  day date NOT NULL,
  completeness text NOT NULL DEFAULT 'Vollständig',
  confidence text NOT NULL DEFAULT '',
  PRIMARY KEY (user_id,day)
);

CREATE TABLE nutrition.entries (
  user_id text NOT NULL,
  id text NOT NULL,
  food_id text,
  day date NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  name text NOT NULL,
  quantity double precision,
  unit text NOT NULL DEFAULT '',
  kcal double precision, protein double precision, carbs double precision, fat double precision,
  quantity_status text NOT NULL DEFAULT '',
  source text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  logged_value double precision,
  logged_unit text,
  logged_multiplier double precision,
  logged_estimated boolean,
  booking_id text,
  revision text NOT NULL,
  PRIMARY KEY (user_id,id),
  FOREIGN KEY (user_id,food_id) REFERENCES nutrition.foods (user_id,id),
  FOREIGN KEY (user_id,day) REFERENCES nutrition.days (user_id,day) ON DELETE CASCADE
);

CREATE INDEX nutrition_entries_day ON nutrition.entries (user_id,day,created_at,id);
CREATE INDEX nutrition_entries_food ON nutrition.entries (user_id,food_id);
CREATE INDEX nutrition_entries_booking ON nutrition.entries (user_id,booking_id) WHERE booking_id IS NOT NULL;

CREATE TABLE nutrition.reported_days (
  user_id text NOT NULL,
  day date NOT NULL,
  id text NOT NULL,
  name text NOT NULL DEFAULT '',
  kcal double precision, protein double precision, carbs double precision, fat double precision,
  min_kcal double precision, max_kcal double precision, weight_kg double precision,
  completeness text NOT NULL DEFAULT '',
  confidence text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  source text NOT NULL DEFAULT '',
  PRIMARY KEY (user_id,id),
  FOREIGN KEY (user_id,day) REFERENCES nutrition.days (user_id,day) ON DELETE CASCADE
);

CREATE TABLE nutrition.targets (
  user_id text PRIMARY KEY REFERENCES identity."user" (id) ON DELETE CASCADE,
  kcal double precision NOT NULL,
  protein double precision NOT NULL,
  fat double precision NOT NULL,
  CHECK (kcal > 0 AND protein >= 0 AND fat >= 0 AND kcal >= 4 * protein + 9 * fat)
);

CREATE TABLE nutrition.target_history (
  user_id text NOT NULL REFERENCES identity."user" (id) ON DELETE CASCADE,
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  effective_day date NOT NULL,
  kcal double precision NOT NULL,
  protein double precision NOT NULL,
  carbs double precision NOT NULL,
  fat double precision NOT NULL,
  PRIMARY KEY (user_id,changed_at)
);
