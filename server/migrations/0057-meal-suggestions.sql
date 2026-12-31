-- Foods that may fill up a suggested meal.
ALTER TABLE nutrition.foods ADD COLUMN snack boolean NOT NULL DEFAULT false;

ALTER TABLE nutrition.meals ADD COLUMN effort text NOT NULL DEFAULT 'normal'
  CHECK (effort IN ('quick','normal','elaborate'));

-- The meal an entry was logged with. Only for grouping and for how often a
-- meal is eaten; the entry stays complete without it.
ALTER TABLE nutrition.entries ADD COLUMN meal_id text;
ALTER TABLE nutrition.entries ADD CONSTRAINT entries_meal_fkey
  FOREIGN KEY (user_id,meal_id) REFERENCES nutrition.meals (user_id,id) ON DELETE SET NULL (meal_id);
CREATE INDEX nutrition_entries_meal ON nutrition.entries (user_id,meal_id) WHERE meal_id IS NOT NULL;
