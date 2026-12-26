-- Display choices for the temporary school calendar. Removed with its schema.
CREATE TABLE school.preferences (
  user_id text PRIMARY KEY REFERENCES identity."user"(id) ON DELETE CASCADE,
  -- {"subject": {"AM": "Maths"}, "teacher": {"ABC": "Ms Example"}}
  aliases jsonb NOT NULL DEFAULT '{}',
  separate_exams boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);
