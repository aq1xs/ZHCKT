CREATE TABLE cloud_users (
  key_id TEXT PRIMARY KEY, user_id TEXT NOT NULL UNIQUE REFERENCES users(id)
) STRICT;
CREATE TABLE cloud_sessions (
  token_hash TEXT PRIMARY KEY REFERENCES sessions(token_hash) ON DELETE CASCADE,
  key_id TEXT NOT NULL, session_id TEXT NOT NULL
) STRICT;
