ALTER TABLE training.sessions ADD COLUMN program_context jsonb;
ALTER TABLE training.boostcamp_program_versions ADD COLUMN effective_at timestamptz;
