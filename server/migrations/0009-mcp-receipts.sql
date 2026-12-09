CREATE TABLE core.write_receipts (
  user_id text NOT NULL REFERENCES identity."user" (id) ON DELETE CASCADE,
  operation text NOT NULL,
  request_id text NOT NULL,
  fingerprint text NOT NULL,
  result jsonb,
  PRIMARY KEY (user_id, operation, request_id)
);
