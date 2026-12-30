-- Which public reference foods stand for a personal food. One header per food:
-- a verified header without components states that the food adds no nutrients.
CREATE TABLE nutrition.food_mappings (
  user_id text NOT NULL,
  food_id text NOT NULL,
  unit text NOT NULL CHECK (unit IN ('g','ml')),
  status text NOT NULL CHECK (status IN ('estimated','verified')),
  revision text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id,food_id),
  FOREIGN KEY (user_id,food_id) REFERENCES nutrition.foods (user_id,id) ON DELETE CASCADE
);

-- grams of the reference food per 100 g or 100 ml of the personal food.
-- bls_code has no foreign key: the BLS import empties and refills bls_foods.
CREATE TABLE nutrition.food_components (
  user_id text NOT NULL,
  food_id text NOT NULL,
  bls_code text NOT NULL,
  grams double precision NOT NULL CHECK (grams > 0 AND grams <= 1000),
  PRIMARY KEY (user_id,food_id,bls_code),
  FOREIGN KEY (user_id,food_id) REFERENCES nutrition.food_mappings (user_id,food_id) ON DELETE CASCADE
);
