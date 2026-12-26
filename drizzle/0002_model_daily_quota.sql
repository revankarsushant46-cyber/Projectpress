CREATE TABLE IF NOT EXISTS model_daily_quota (
  day TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('builtin','byok')),
  user_id TEXT NOT NULL,
  used INTEGER NOT NULL CHECK (used > 0),
  PRIMARY KEY(day,mode,user_id)
);
