import { readFileSync } from 'node:fs';
import { fail } from './schema.js';

export const championCatalog = JSON.parse(readFileSync(new URL('./data/champions.json', import.meta.url), 'utf8'));
// Names are accepted at the boundary; only the stable Data Dragon ID is stored.
const aliasKey = value => String(value).normalize('NFKC').trim().toLowerCase().replace(/[\s.'’_&-]/gu, '');
const aliases = new Map();
for (const champion of championCatalog.champions) {
  for (const alias of [champion.id, champion.key, champion.name, champion.nameRu]) {
    const key = aliasKey(alias);
    if (aliases.has(key) && aliases.get(key) !== champion.id) throw new Error('Ambiguous champion alias: ' + alias);
    aliases.set(key, champion.id);
  }
}

export function championId(value) {
  const id = typeof value === 'string' && aliases.get(aliasKey(value));
  if (!id) fail(400, 'Unknown champion. Choose a champion from the catalog.');
  return id;
}

export function migrateChampionIds(db) {
  const migration = '005-canonical-champion-ids';
  if (db.prepare('SELECT 1 FROM schema_migrations WHERE name = ?').get(migration)) return;
  const updateGame = db.prepare('UPDATE games SET champion_a=?, champion_b=? WHERE tournament_id=? AND match_id=? AND number=?');
  for (const game of db.prepare('SELECT tournament_id, match_id, number, champion_a, champion_b FROM games').all()) {
    try {
      updateGame.run(championId(game.champion_a), championId(game.champion_b), game.tournament_id, game.match_id, game.number);
    } catch (cause) {
      throw new Error(`Unknown historical champion in ${game.tournament_id}/${game.match_id}/${game.number}; migration rolled back.`, { cause });
    }
  }
  const updateProposal = db.prepare('UPDATE game_proposals SET payload=? WHERE id=?');
  for (const row of db.prepare('SELECT id, payload FROM game_proposals').all()) {
    const payload = JSON.parse(row.payload);
    payload.championA = championId(payload.championA);
    payload.championB = championId(payload.championB);
    updateProposal.run(JSON.stringify(payload), row.id);
  }
  // Correction snapshots are an immutable record of what was entered at that time.
  db.prepare('INSERT INTO schema_migrations VALUES (?)').run(migration);
}
