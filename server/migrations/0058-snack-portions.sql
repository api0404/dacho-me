-- The smallest and largest portion a snack is suggested in, in the unit of the
-- food. Both or neither; without them the default portion applies.
ALTER TABLE nutrition.foods ADD COLUMN snack_minimum double precision;
ALTER TABLE nutrition.foods ADD COLUMN snack_maximum double precision;
ALTER TABLE nutrition.foods ADD CONSTRAINT foods_snack_portion_check CHECK (
  (snack_minimum IS NULL) = (snack_maximum IS NULL)
  AND (snack_minimum IS NULL OR (snack_minimum>0 AND snack_minimum<=snack_maximum AND snack_maximum<=100000))
);
