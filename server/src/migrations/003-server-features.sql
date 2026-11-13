CREATE TABLE predictions (
  id TEXT PRIMARY KEY,
  tournament_id TEXT NOT NULL REFERENCES tournaments(id),
  nickname TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  player_order TEXT NOT NULL CHECK (json_valid(player_order) AND json_array_length(player_order) = 8),
  revision INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX predictions_tournament ON predictions(tournament_id);

CREATE TABLE game_corrections (
  id INTEGER PRIMARY KEY,
  tournament_id TEXT NOT NULL REFERENCES tournaments(id),
  match_id TEXT NOT NULL,
  game_number INTEGER NOT NULL,
  actor_id TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  explanation TEXT NOT NULL,
  before_json TEXT NOT NULL CHECK (json_valid(before_json)),
  after_json TEXT NOT NULL CHECK (json_valid(after_json))
) STRICT;
CREATE INDEX corrections_tournament ON game_corrections(tournament_id, id);

CREATE TABLE game_proposals (
  tournament_id TEXT NOT NULL REFERENCES tournaments(id),
  match_id TEXT NOT NULL,
  id TEXT NOT NULL UNIQUE,
  game_number INTEGER NOT NULL CHECK (game_number BETWEEN 1 AND 5),
  player_a TEXT NOT NULL,
  player_b TEXT NOT NULL,
  payload TEXT NOT NULL CHECK (json_valid(payload)),
  submitted_by TEXT NOT NULL REFERENCES users(id),
  PRIMARY KEY (tournament_id, match_id),
  FOREIGN KEY (tournament_id, player_a) REFERENCES participants(tournament_id, player_id),
  FOREIGN KEY (tournament_id, player_b) REFERENCES participants(tournament_id, player_id)
) STRICT;

CREATE TABLE broadcast_state (
  tournament_id TEXT PRIMARY KEY REFERENCES tournaments(id),
  revision INTEGER NOT NULL,
  match_id TEXT,
  statistics_player_id TEXT REFERENCES players(id),
  camera_one TEXT CHECK (camera_one IS NULL OR json_valid(camera_one)),
  camera_two TEXT CHECK (camera_two IS NULL OR json_valid(camera_two))
) STRICT;

CREATE INDEX games_by_player_a ON games(player_a);
CREATE INDEX games_by_player_b ON games(player_b);
CREATE INDEX organizers_by_user ON tournament_organizers(user_id);
