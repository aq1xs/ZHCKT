CREATE TABLE studio_workspace (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  revision INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL CHECK (json_valid(state))
) STRICT;
