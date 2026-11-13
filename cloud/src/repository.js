import { neon } from '@neondatabase/serverless';

export function createRepository(databaseUrl = process.env.DATABASE_URL, { testSchema } = {}) {
  if (testSchema && !/^qa_[a-z0-9]+$/.test(testSchema)) throw new Error('Invalid isolated test schema');
  let client;
  const sql = () => {
    if (!databaseUrl) throw new Error('DATABASE_URL is not configured');
    return client ??= neon(databaseUrl);
  };
  // Each HTTP query is bounded independently; Neon handles connection pooling.
  const query = (text, values = []) => testSchema
    ? sql().transaction([sql().query('SELECT set_config(\'search_path\',$1,true)',[testSchema]),sql().query(text,values)],
      { fetchOptions: { signal: AbortSignal.timeout(12_000) } }).then(results=>results[1])
    : sql().query(text, values, { fetchOptions: { signal: AbortSignal.timeout(12_000) } });
  const rowPick = r => ({ id:r.id,nickname:r.nickname,playerIds:r.player_order,revision:r.revision });
  return {
    query,
    transaction(statements) { return sql().transaction([...(testSchema?[sql().query('SELECT set_config(\'search_path\',$1,true)',[testSchema])]:[]),...statements.map(text => sql().query(text))], { fetchOptions: { signal: AbortSignal.timeout(20_000) } }); },
    async state() { return (await query('SELECT version,content_hash,document,updated_at FROM published_state WHERE id=1'))[0]; },
    async publish(expectedVersion, contentHash, document) {
      return (await query('SELECT publish_snapshot($1,$2,$3::jsonb) AS result',[expectedVersion,contentHash,JSON.stringify(document)]))[0].result;
    },
    async predictions(id) { return (await query('SELECT id,nickname,player_order,revision FROM viewer_predictions WHERE tournament_id=$1 ORDER BY id',[id])).map(rowPick); },
    async own(id, tokenHash) { const row=(await query('SELECT id,nickname,player_order,revision FROM viewer_predictions WHERE tournament_id=$1 AND token_hash=$2',[id,tokenHash]))[0]; return row ? rowPick(row) : null; },
    async save(id, predictionId, tokenHash, data, revision = null) {
      return (await query('SELECT save_prediction($1,$2,$3,$4,$5::jsonb,$6) AS result', [id,predictionId,tokenHash,data.nickname.trim(),JSON.stringify(data.playerIds),revision]))[0].result;
    },
    async limit(key, maximum) {
      const rows = await query(`INSERT INTO request_limits(key,bucket,count) VALUES($1,floor(extract(epoch FROM now())/60)::bigint,1)
        ON CONFLICT(key) DO UPDATE SET bucket=EXCLUDED.bucket,updated_at=now(),count=CASE WHEN request_limits.bucket=EXCLUDED.bucket THEN request_limits.count+1 ELSE 1 END RETURNING count`,[key]);
      return rows[0].count <= maximum;
    },
    async cleanupLimits() { await query("DELETE FROM request_limits WHERE updated_at < now()-interval '1 day'"); },
  };
}
