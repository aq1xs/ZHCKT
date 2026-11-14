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
  IF current_row.document->>'featuredTournamentId' IS NOT NULL AND new_document->>'featuredTournamentId' IS NULL THEN
    RAISE EXCEPTION 'A featured tournament must remain selected. Update the publishing application.' USING ERRCODE='Z0409';
  END IF;
  FOR old_t IN SELECT value FROM jsonb_array_elements(current_row.document->'tournaments') LOOP
    SELECT value INTO new_t FROM jsonb_array_elements(new_document->'tournaments') WHERE value->>'id'=old_t->>'id';
    IF new_t IS NULL THEN
      RAISE EXCEPTION 'Published tournaments must be retained in the archive.' USING ERRCODE='Z0409';
    END IF;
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

CREATE TABLE IF NOT EXISTS access_keys (
  id uuid PRIMARY KEY, token_hash text NOT NULL UNIQUE, prefix text NOT NULL,
  label text NOT NULL CHECK(length(label) BETWEEN 1 AND 80), role text NOT NULL CHECK(role IN ('admin','operator')),
  max_devices integer NOT NULL DEFAULT 1 CHECK(max_devices BETWEEN 1 AND 20),
  created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz, revoked_at timestamptz
);
CREATE TABLE IF NOT EXISTS access_devices (
  key_id uuid NOT NULL REFERENCES access_keys(id), device_id uuid NOT NULL, name text NOT NULL,
  session_id text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), last_seen timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(key_id,device_id)
);
CREATE TABLE IF NOT EXISTS access_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, actor_id uuid, key_id uuid NOT NULL REFERENCES access_keys(id),
  action text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE OR REPLACE FUNCTION access_activate(digest text, did uuid, device_name text, sid text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE k access_keys;
BEGIN
  SELECT * INTO k FROM access_keys WHERE token_hash=digest FOR UPDATE;
  IF NOT FOUND OR k.revoked_at IS NOT NULL OR k.expires_at<=now() THEN
    RAISE EXCEPTION 'Access key is invalid, expired or revoked.' USING ERRCODE='Z0401';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM access_devices WHERE key_id=k.id AND device_id=did) AND
    (SELECT count(*) FROM access_devices WHERE key_id=k.id)>=k.max_devices THEN
    RAISE EXCEPTION 'Device limit reached. Ask an administrator to reset the devices.' USING ERRCODE='Z0403';
  END IF;
  INSERT INTO access_devices(key_id,device_id,name,session_id) VALUES(k.id,did,device_name,sid)
    ON CONFLICT(key_id,device_id) DO UPDATE SET name=EXCLUDED.name,session_id=EXCLUDED.session_id,last_seen=now();
  INSERT INTO access_audit(actor_id,key_id,action) VALUES(k.id,k.id,'login');
  RETURN jsonb_build_object('id',k.id,'label',k.label,'role',k.role,'expires_at',k.expires_at);
END $$;

CREATE OR REPLACE FUNCTION access_bootstrap(kid uuid, digest text, key_prefix text, display_name text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(1928346171);
  IF EXISTS(SELECT 1 FROM access_keys WHERE role='admin' AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>now())) THEN
    RAISE EXCEPTION 'An active administrator already exists. Use the administrator interface.' USING ERRCODE='Z0409';
  END IF;
  INSERT INTO access_keys(id,token_hash,prefix,label,role) VALUES(kid,digest,key_prefix,display_name,'admin');
  INSERT INTO access_audit(actor_id,key_id,action) VALUES(kid,kid,'bootstrap');
END $$;

CREATE OR REPLACE FUNCTION access_manage(actor uuid, did uuid, sid text, operation text, data jsonb) RETURNS void LANGUAGE plpgsql AS $$
DECLARE target access_keys;
BEGIN
  -- Serializes administrator creation/revocation, including the last-admin check.
  PERFORM pg_advisory_xact_lock(1928346171);
  IF NOT EXISTS(SELECT 1 FROM access_keys k JOIN access_devices d ON d.key_id=k.id WHERE
    k.id=actor AND k.role='admin' AND k.revoked_at IS NULL AND (k.expires_at IS NULL OR k.expires_at>now())
    AND d.device_id=did AND d.session_id=sid) THEN
    RAISE EXCEPTION 'Administrator access required.' USING ERRCODE='Z0403';
  END IF;
  IF operation='create' THEN
    INSERT INTO access_keys(id,token_hash,prefix,label,role,max_devices,expires_at)
      VALUES((data->>'id')::uuid,data->>'hash',data->>'prefix',data->>'label',data->>'role',
      (data->>'maxDevices')::integer,(data->>'expiresAt')::timestamptz);
  ELSE
    SELECT * INTO target FROM access_keys WHERE id=(data->>'id')::uuid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Access key not found.' USING ERRCODE='Z0404'; END IF;
    IF operation='revoke' THEN
      IF target.role='admin' AND target.revoked_at IS NULL AND (target.expires_at IS NULL OR target.expires_at>now()) AND NOT EXISTS(
        SELECT 1 FROM access_keys WHERE id<>target.id AND role='admin' AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>now())) THEN
        RAISE EXCEPTION 'Cannot revoke the last active administrator.' USING ERRCODE='Z0409';
      END IF;
      UPDATE access_keys SET revoked_at=coalesce(revoked_at,now()) WHERE id=target.id;
    ELSIF operation='reset-devices' THEN
      DELETE FROM access_devices WHERE key_id=target.id;
    ELSE RAISE EXCEPTION 'Invalid operation.' USING ERRCODE='Z0400';
    END IF;
  END IF;
  INSERT INTO access_audit(actor_id,key_id,action) VALUES(actor,(data->>'id')::uuid,operation);
END $$;
ALTER TABLE access_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE access_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE access_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON access_keys,access_devices,access_audit FROM PUBLIC;
REVOKE ALL ON FUNCTION access_activate(text,uuid,text,text),access_bootstrap(uuid,text,text,text),access_manage(uuid,uuid,text,text,jsonb) FROM PUBLIC;
