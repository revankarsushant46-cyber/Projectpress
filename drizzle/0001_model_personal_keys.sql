CREATE TABLE IF NOT EXISTS model_personal_keys (
  user_id TEXT PRIMARY KEY NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('gemini','openai','anthropic')),
  model TEXT NOT NULL,
  ciphertext TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
