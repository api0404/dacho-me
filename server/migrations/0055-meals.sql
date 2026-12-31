-- A meal is a reusable combination of personal foods. Its foods are read live,
-- so it holds no nutrition values, and logging it creates normal entries.
CREATE TABLE nutrition.meals (
  user_id text NOT NULL REFERENCES identity."user" (id) ON DELETE CASCADE,
  id text NOT NULL,
  name text NOT NULL,
  notes text NOT NULL DEFAULT '',
  revision text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id,id)
);

-- unit is the unit of the food when the meal was saved. quantity, minimum,
-- maximum and step are in it. follows is the position of a flexible item.
CREATE TABLE nutrition.meal_items (
  user_id text NOT NULL,
  meal_id text NOT NULL,
  position integer NOT NULL CHECK (position >= 0),
  food_id text NOT NULL,
  unit text NOT NULL CHECK (unit IN ('g','ml')),
  quantity double precision NOT NULL CHECK (quantity > 0 AND quantity <= 100000),
  mode text NOT NULL CHECK (mode IN ('fixed','flexible','follows')),
  minimum double precision,
  maximum double precision,
  step double precision,
  follows integer,
  PRIMARY KEY (user_id,meal_id,position),
  FOREIGN KEY (user_id,meal_id) REFERENCES nutrition.meals (user_id,id) ON DELETE CASCADE,
  -- Deferred, because deleting an account removes the foods before the meals.
  FOREIGN KEY (user_id,food_id) REFERENCES nutrition.foods (user_id,id) DEFERRABLE INITIALLY DEFERRED,
  CHECK (CASE mode
    WHEN 'flexible' THEN minimum IS NOT NULL AND maximum IS NOT NULL AND step IS NOT NULL
      AND minimum >= 0 AND maximum > minimum AND step > 0 AND follows IS NULL
    WHEN 'follows' THEN follows IS NOT NULL AND follows <> position
      AND minimum IS NULL AND maximum IS NULL AND step IS NULL
    ELSE minimum IS NULL AND maximum IS NULL AND step IS NULL AND follows IS NULL
  END)
);

CREATE INDEX nutrition_meal_items_food ON nutrition.meal_items (user_id,food_id);
