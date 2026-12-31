-- Own nutrient values of a personal food. They take precedence over the values
-- calculated from its reference components. One header per food carries the
-- basis and the revision, so a food needs no component mapping to have values.
CREATE TABLE nutrition.food_nutrient_sets (
  user_id text NOT NULL,
  food_id text NOT NULL,
  unit text NOT NULL CHECK (unit IN ('g','ml')),
  revision text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id,food_id),
  FOREIGN KEY (user_id,food_id) REFERENCES nutrition.foods (user_id,id) ON DELETE CASCADE
);

-- value is per 100 g or 100 ml of the food itself, in the unit that the BLS
-- uses for the code. Null states that the amount is unknown; 0 is a real value.
CREATE TABLE nutrition.food_nutrients (
  user_id text NOT NULL,
  food_id text NOT NULL,
  code text NOT NULL,
  value double precision CHECK (value >= 0 AND value < 'Infinity'),
  source text NOT NULL CHECK (source <> ''),
  status text NOT NULL CHECK (status IN ('estimated','verified')),
  PRIMARY KEY (user_id,food_id,code),
  FOREIGN KEY (user_id,food_id) REFERENCES nutrition.food_nutrient_sets (user_id,food_id) ON DELETE CASCADE
);
