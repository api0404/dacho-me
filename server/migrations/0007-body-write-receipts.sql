CREATE TABLE body.write_receipts (
  user_id text NOT NULL REFERENCES identity."user" (id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('weight', 'measurement')),
  booking_id uuid NOT NULL,
  fingerprint text NOT NULL,
  response jsonb,
  PRIMARY KEY (user_id, kind, booking_id)
);
