CREATE TABLE users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner', 'organizer'))
) STRICT;

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
) STRICT;

CREATE TABLE players (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  nickname TEXT NOT NULL,
  riot_id TEXT NOT NULL UNIQUE COLLATE NOCASE,
  camera_url TEXT,
  streamkit_url TEXT,
  streamkit_css TEXT
) STRICT;

CREATE TABLE tournaments (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  format TEXT NOT NULL CHECK (format IN ('single', 'double')),
  best_of INTEGER NOT NULL CHECK (best_of IN (1, 3, 5)),
  round_formats TEXT NOT NULL,
  final_best_of INTEGER CHECK (final_best_of IN (1, 3, 5)),
  grand_final_reset INTEGER NOT NULL CHECK (grand_final_reset IN (0, 1)),
  draw_mode TEXT CHECK (draw_mode IN ('quick', 'wheel')),
  started_at TEXT,
  created_at TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0
) STRICT;

CREATE TABLE tournament_organizers (
  tournament_id TEXT NOT NULL REFERENCES tournaments(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  PRIMARY KEY (tournament_id, user_id)
) STRICT;

CREATE TABLE participants (
  tournament_id TEXT NOT NULL REFERENCES tournaments(id),
  player_id TEXT NOT NULL REFERENCES players(id),
  slot INTEGER CHECK (slot BETWEEN 1 AND 8),
  PRIMARY KEY (tournament_id, player_id),
  UNIQUE (tournament_id, slot)
) STRICT;

CREATE TABLE games (
  tournament_id TEXT NOT NULL,
  match_id TEXT NOT NULL,
  number INTEGER NOT NULL CHECK (number BETWEEN 1 AND 5),
  request_id TEXT NOT NULL,
  player_a TEXT NOT NULL,
  player_b TEXT NOT NULL,
  champion_a TEXT NOT NULL,
  champion_b TEXT NOT NULL,
  winner_id TEXT NOT NULL CHECK (winner_id IN (player_a, player_b)),
  reason TEXT NOT NULL CHECK (reason IN ('first_blood', '100_cs', 'first_tower')),
  duration_seconds INTEGER CHECK (duration_seconds >= 0),
  confirmed_by TEXT NOT NULL REFERENCES users(id),
  PRIMARY KEY (tournament_id, match_id, number),
  UNIQUE (tournament_id, request_id),
  FOREIGN KEY (tournament_id, player_a) REFERENCES participants(tournament_id, player_id),
  FOREIGN KEY (tournament_id, player_b) REFERENCES participants(tournament_id, player_id)
) STRICT;
