-- Phone signals and confirmed nights for sleep times without a wearable.
CREATE TABLE activity.sleep_signals (
  user_id text NOT NULL REFERENCES identity."user" (id) ON DELETE CASCADE,
  at timestamptz NOT NULL,
  kind text NOT NULL CHECK (kind IN ('closed','opened','alarm')),
  PRIMARY KEY (user_id,at,kind)
);

-- The newest signal at any hour, so setup can be checked during the day.
CREATE TABLE activity.sleep_status (
  user_id text PRIMARY KEY REFERENCES identity."user" (id) ON DELETE CASCADE,
  last_signal_at timestamptz NOT NULL,
  last_signal_kind text NOT NULL CHECK (last_signal_kind IN ('closed','opened','alarm'))
);

-- One night per wake-up date.
CREATE TABLE activity.sleep_nights (
  user_id text NOT NULL REFERENCES identity."user" (id) ON DELETE CASCADE,
  day date NOT NULL,
  bedtime timestamptz NOT NULL,
  wake timestamptz NOT NULL CHECK (wake > bedtime),
  quality smallint CHECK (quality BETWEEN 1 AND 5),
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id,day)
);
