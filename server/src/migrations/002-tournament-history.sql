ALTER TABLE tournaments ADD COLUMN reset_final_best_of INTEGER
  CHECK (reset_final_best_of IN (1, 3, 5));
ALTER TABLE tournaments ADD COLUMN source_url TEXT;
ALTER TABLE tournaments ADD COLUMN source_key TEXT;
ALTER TABLE tournaments ADD COLUMN event_date TEXT;
CREATE UNIQUE INDEX tournaments_source ON tournaments(source_url, source_key);

CREATE TABLE players_new (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  nickname TEXT NOT NULL,
  riot_id TEXT UNIQUE COLLATE NOCASE,
  camera_url TEXT,
  streamkit_url TEXT,
  streamkit_css TEXT
) STRICT;
INSERT INTO players_new SELECT * FROM players;
DROP TABLE players;
ALTER TABLE players_new RENAME TO players;

CREATE TABLE games_new (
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
  confirmed_by TEXT REFERENCES users(id),
  source_match_code TEXT,
  CHECK (confirmed_by IS NOT NULL OR source_match_code IS NOT NULL),
  PRIMARY KEY (tournament_id, match_id, number),
  UNIQUE (tournament_id, request_id),
  FOREIGN KEY (tournament_id, player_a) REFERENCES participants(tournament_id, player_id),
  FOREIGN KEY (tournament_id, player_b) REFERENCES participants(tournament_id, player_id)
) STRICT;
INSERT INTO games_new (
  tournament_id, match_id, number, request_id, player_a, player_b, champion_a, champion_b,
  winner_id, reason, duration_seconds, confirmed_by
) SELECT * FROM games;
DROP TABLE games;
ALTER TABLE games_new RENAME TO games;
