CREATE TABLE IF NOT EXISTS published_state (
  id integer PRIMARY KEY CHECK (id=1), version bigint NOT NULL DEFAULT 0,
  content_hash text NOT NULL DEFAULT '', document jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO published_state(id,document) VALUES (1,'{"schemaVersion":1,"players":[],"tournaments":[]}') ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS published_history (
  version bigint PRIMARY KEY, content_hash text NOT NULL, document jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS viewer_predictions (
  id uuid PRIMARY KEY, tournament_id uuid NOT NULL, nickname text NOT NULL CHECK (length(nickname) BETWEEN 1 AND 80),
  token_hash text NOT NULL UNIQUE, player_order jsonb NOT NULL CHECK (jsonb_array_length(player_order)=8),
  revision integer NOT NULL DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS predictions_tournament ON viewer_predictions(tournament_id);
CREATE TABLE IF NOT EXISTS request_limits (
  key text PRIMARY KEY, bucket bigint NOT NULL, count integer NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION publish_snapshot(base_version bigint, new_hash text, new_document jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE current_row published_state; old_t jsonb; new_t jsonb;
BEGIN
  SELECT * INTO current_row FROM published_state WHERE id=1 FOR UPDATE;
  IF current_row.content_hash=new_hash THEN RETURN jsonb_build_object('version',current_row.version,'contentHash',new_hash); END IF;
  IF current_row.version<>base_version THEN RAISE EXCEPTION 'Publication conflict. Reload before publishing.' USING ERRCODE='Z0409'; END IF;
  FOR old_t IN SELECT value FROM jsonb_array_elements(current_row.document->'tournaments') LOOP
    SELECT value INTO new_t FROM jsonb_array_elements(new_document->'tournaments') WHERE value->>'id'=old_t->>'id';
    IF EXISTS (SELECT 1 FROM viewer_predictions WHERE tournament_id=(old_t->>'id')::uuid) THEN
      IF new_t IS NULL OR new_t->>'format'<>old_t->>'format' OR
        (SELECT jsonb_agg(x->>'id' ORDER BY x->>'id') FROM jsonb_array_elements(new_t->'participants') x) <>
        (SELECT jsonb_agg(x->>'id' ORDER BY x->>'id') FROM jsonb_array_elements(old_t->'participants') x) OR
        (old_t->>'startedAt' IS NOT NULL AND new_t->>'startedAt' IS NULL) THEN
        RAISE EXCEPTION 'Existing predictions protect this tournament from removal, reopening or participant changes.' USING ERRCODE='Z0409';
      END IF;
    END IF;
  END LOOP;
  UPDATE published_state SET version=version+1, content_hash=new_hash, document=new_document, updated_at=now() WHERE id=1 RETURNING * INTO current_row;
  INSERT INTO published_history(version,content_hash,document) VALUES(current_row.version,new_hash,new_document);
  RETURN jsonb_build_object('version',current_row.version,'contentHash',new_hash);
END $$;

-- The snapshot lock serializes tournament start/publication and prediction writes.
-- A request cannot insert a vote after the published start won the race.
CREATE OR REPLACE FUNCTION save_prediction(tid uuid, pid uuid, token_digest text, display_name text, picks jsonb, expected_revision integer)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE doc jsonb; t jsonb; row viewer_predictions;
BEGIN
  SELECT document INTO doc FROM published_state WHERE id=1 FOR UPDATE;
  SELECT value INTO t FROM jsonb_array_elements(doc->'tournaments') WHERE value->>'id'=tid::text;
  IF t IS NULL THEN RAISE EXCEPTION 'Tournament not found.' USING ERRCODE='Z0404'; END IF;
  IF t->>'startedAt' IS NOT NULL OR jsonb_array_length(t->'games')>0 OR t->>'status' IN ('in_progress','completed') THEN
    RAISE EXCEPTION 'Predictions are closed.' USING ERRCODE='Z0409';
  END IF;
  IF jsonb_array_length(picks)<>8 OR (SELECT count(DISTINCT value) FROM jsonb_array_elements_text(picks))<>8 OR
    EXISTS (SELECT 1 FROM jsonb_array_elements_text(picks) p WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(t->'participants') x WHERE x->>'id'=p.value)) THEN
    RAISE EXCEPTION 'Invalid participant order.' USING ERRCODE='Z0400';
  END IF;
  IF expected_revision IS NULL THEN
    INSERT INTO viewer_predictions(id,tournament_id,nickname,token_hash,player_order) VALUES(pid,tid,display_name,token_digest,picks) RETURNING * INTO row;
  ELSE
    SELECT * INTO row FROM viewer_predictions WHERE tournament_id=tid AND token_hash=token_digest FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Prediction not found.' USING ERRCODE='Z0404'; END IF;
    IF row.revision<>expected_revision THEN RAISE EXCEPTION 'Refresh the prediction before editing.' USING ERRCODE='Z0409'; END IF;
    UPDATE viewer_predictions SET nickname=display_name,player_order=picks,revision=revision+1,updated_at=now() WHERE id=row.id RETURNING * INTO row;
  END IF;
  RETURN jsonb_build_object('id',row.id,'nickname',row.nickname,'playerIds',row.player_order,'revision',row.revision);
END $$;

-- No public Data API access; only the server's DB credentials may use these tables.
ALTER TABLE published_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE published_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE viewer_predictions ENABLE ROW LEVEL SECURITY;
ALTER TABLE request_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON published_state,published_history,viewer_predictions,request_limits FROM PUBLIC;
REVOKE ALL ON FUNCTION publish_snapshot(bigint,text,jsonb),save_prediction(uuid,uuid,text,text,jsonb,integer) FROM PUBLIC;
