-- Optional details about the person. They belong to the account, not to one
-- tracker, and stay out of identity."user" so profile queries never return them.
CREATE TABLE identity.personal_details (
  user_id text PRIMARY KEY REFERENCES identity."user" (id) ON DELETE CASCADE,
  birth_date date,
  sex text CHECK (sex IN ('male','female'))
);

-- Which reference values an account compares its nutrients with. The age group
-- follows from the birth date and the account's day, so it is never stored.
CREATE TABLE nutrition.reference_profiles (
  user_id text PRIMARY KEY REFERENCES identity."user" (id) ON DELETE CASCADE,
  source text NOT NULL DEFAULT 'dge' CHECK (source IN ('dge','efsa','nasem'))
);
