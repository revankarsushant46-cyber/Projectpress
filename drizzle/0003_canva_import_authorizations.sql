-- User-scoped Canva REST grant, encrypted by the Worker. No OAuth tokens are
-- stored in browser cookies after this migration. A disconnected tombstone
-- prevents replay of pre-migration access cookies.
CREATE TABLE IF NOT EXISTS canva_import_authorizations (
  user_id TEXT PRIMARY KEY NOT NULL,
  ciphertext TEXT NOT NULL,
  revision TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('active','reconnect','disconnected')),
  refresh_lease TEXT,
  refresh_started_at INTEGER
);
