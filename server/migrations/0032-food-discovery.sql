-- Public reference data is separate from all account-owned food profiles.
CREATE TABLE nutrition.bls_foods (
  code text PRIMARY KEY,
  name text NOT NULL,
  english_name text NOT NULL,
  search_text text NOT NULL,
  release text NOT NULL,
  kcal double precision,
  protein double precision,
  carbs double precision,
  fat double precision,
  nutrients jsonb NOT NULL
);

CREATE TABLE nutrition.food_imports (
  user_id text NOT NULL,
  provider text NOT NULL CHECK (provider IN ('bls','off')),
  external_id text NOT NULL,
  food_id text NOT NULL,
  imported_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reference_snapshot jsonb NOT NULL,
  PRIMARY KEY (user_id,provider,external_id),
  FOREIGN KEY (user_id,food_id) REFERENCES nutrition.foods (user_id,id) ON DELETE CASCADE
);

CREATE INDEX nutrition_food_imports_food ON nutrition.food_imports (user_id,food_id);
